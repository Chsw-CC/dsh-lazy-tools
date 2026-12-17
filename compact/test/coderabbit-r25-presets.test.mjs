import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildOverrideRows, scanForeignPresetSourcesDetailed } from "../src/rooms/foreign-presets.mjs";
import { rewriteEngineNamesDetailed } from "../src/rooms/preset-format.mjs";
import { healHomePatch, otherProfilesDefiningPresetUnderHome, planHomePatch } from "../src/rooms/user-patch.mjs";

export const tests = {};

const native = [
  "- id: preset-x",
  "  config:",
  "    plugins:",
  "      - id: compaction-basic",
  "        name: '@deepseek-ai/dsh-compaction-basic'",
  "",
].join("\n");

function withHome(run) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "gokifu-r25-presets-"));
  const writeProfile = (name, text) => {
    const dir = path.join(home, "profiles", name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "cordis.patch.yml"), text);
  };
  try {
    writeProfile("a", native);
    run(home, writeProfile, path.join(home, "cordis.patch.yml"));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

tests["R25 目录别名和普通 profile 均纳入冲突检查，失效别名中止规划"] = (t) => {
  withHome((home, writeProfile, patch) => {
    const target = path.join(home, "linked-profile");
    fs.mkdirSync(target);
    fs.writeFileSync(path.join(target, "cordis.patch.yml"), "- name: demo\n  id: preset-x\n");
    const alias = path.join(home, "profiles", "b");
    fs.symlinkSync(target, alias, process.platform === "win32" ? "junction" : "dir");
    writeProfile("c", native);
    t.eq(otherProfilesDefiningPresetUnderHome(home, "a", "preset-x"), ["b", "c"]);
    writeProfile("c", "[]\n");
    t.eq(healHomePatch({ home, profile: "a" }).reason, "self-conflict");
    t.eq(fs.existsSync(patch), false);
    fs.renameSync(target, `${target}-moved`);
    try {
      fs.writeFileSync(patch, "# keep\n[]\n");
      t.eq(healHomePatch({ home, profile: "a" }).reason, "foreign-plan-failed");
      t.eq(fs.readFileSync(patch, "utf8"), "# keep\n[]\n");
      const owned = planHomePatch(native, "", { profile: "b" }).next;
      fs.writeFileSync(patch, owned);
      t.eq(healHomePatch({ home, profile: "c" }).reason, "foreign-plan-failed");
      t.eq(fs.readFileSync(patch, "utf8"), owned, "失效别名不能直接判为孤儿归属");
    } finally {
      // 不让递归清理跟随或遗漏失效的目录联接。
      if (process.platform === "win32") fs.rmdirSync(alias);
      else fs.unlinkSync(alias);
    }
  });
};

tests["R25 其它 profile 退出不改归属方的唯一登记，第三方同名时仅过滤冲突行"] = (t) => {
  withHome((home, writeProfile, patch) => {
    writeProfile("a", native + native.replace("preset-x", "preset-y"));
    writeProfile("b", "[]\n");
    t.eq(healHomePatch({ home, profile: "a" }).wrote, true);
    const before = fs.readFileSync(patch, "utf8");
    t.eq(healHomePatch({ home, profile: "b" }).reason, "nothing-to-do");
    t.eq(fs.readFileSync(patch, "utf8"), before);
    writeProfile("c", "- id: preset-x\n  config: {}\n");
    t.eq(healHomePatch({ home, profile: "b" }).ids, ["preset-y"]);
    const after = fs.readFileSync(patch, "utf8");
    t.includes(after, "profile=a");
    t.notIncludes(after, "preset-x");
    t.includes(after, "preset-y");
  });
};

tests["R25 两种空计划均报告拒绝 ID，无冲突时仍为无操作"] = (t) => {
  withHome((home, writeProfile, patch) => {
    writeProfile("b", "[]\n");
    t.eq(healHomePatch({ home, profile: "b" }).reason, "nothing-to-do");
    t.eq(healHomePatch({ home, profile: "a" }).wrote, true);
    writeProfile("b", native.replace("  config:", "  disabled: false\n  config:"));
    const removed = healHomePatch({ home, profile: "b" });
    t.eq(removed.wrote, true);
    t.eq(removed.selfRequestSkipped, true);
    t.eq(removed.selfRequestRejectedIds, ["preset-x"]);
    t.eq(fs.readFileSync(patch, "utf8"), "[]\n");
    const rejected = healHomePatch({ home, profile: "b" });
    t.eq(rejected.reason, "self-conflict");
    t.eq(rejected.selfRequestRejectedIds, ["preset-x"]);
  });
};

tests["R25 部分更新保留 insert 子项的序列前缀和普通字段缩进"] = (t) => {
  withHome((home) => {
    const pkg = path.join(home, "node_modules", "demo");
    fs.mkdirSync(pkg, { recursive: true });
    fs.writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ dsh: { bundle: { patch: "patch.yml" } } }));
    fs.writeFileSync(path.join(pkg, "patch.yml"), [
      "- insert:",
      "    -   name: demo",
      "        id: preset-x",
      "        disabled: true",
      "        config:",
      "          plugins:",
      "            - id: compaction-basic",
      "              name: '@deepseek-ai/dsh-compaction-basic'",
      "- name: 'demo' # updated",
      "  id: preset-x",
      "  disabled: false",
    ].join("\n"));
    const scan = scanForeignPresetSourcesDetailed(home, { activeBundles: ["demo"] });
    t.eq(scan.complete, true);
    const { rows } = buildOverrideRows(scan.sources);
    t.eq(rows.length, 1);
    const plan = planHomePatch("", "", { foreignRows: rows });
    t.includes(plan.next, "\n-   name: 'demo' # updated\n    id: preset-x\n    disabled: false\n");
    t.includes(plan.next, "dsh-gokifu-compact/engine");
  });
};

tests["R25 仅迁移完整解码后与旧包名严格相同的 YAML 多行标量"] = (t) => {
  const block = (value) => `- id: gokifu-compact\n  name: &eng ${value} # keep\n  config: {}\n`;
  for (const value of ['"\\\n    dsh-gokifu-compact"', '"dsh-\\\n    go\\x6bifu-\\\n    compact"']) {
    const result = rewriteEngineNamesDetailed(block(value).replaceAll("\n", "\r\n"));
    t.eq(result.text, block("'dsh-gokifu-compact/engine'"));
  }
  for (const value of ['"other-\\\n    dsh-gokifu-compact"', '"dsh-\n    gokifu-compact"', '"dsh-\\\n\n    gokifu-compact"', '"dsh-\\\\\n    gokifu-compact"', "'dsh-\\\n    gokifu-compact'"]) {
    const result = rewriteEngineNamesDetailed(block(value));
    t.eq(result.ok, true);
    t.eq(result.changed, false, value);
  }
};
