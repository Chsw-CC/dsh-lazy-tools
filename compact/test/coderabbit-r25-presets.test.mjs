import fs from "node:fs";
import { hasExternalAnchorReference } from "../src/rooms/yaml-block-scalar.mjs";
import os from "node:os";
import path from "node:path";
import { buildOverrideRows, scanForeignPresetSourcesDetailed } from "../src/rooms/foreign-presets.mjs";
import { parseEngineBlock, patchEngineBlockConfigRaw, replaceEngineBlockRaw, rewriteEngineNamesDetailed } from "../src/rooms/preset-format.mjs";
import { extractForeignRows, healHomePatch, otherProfilesDefiningPresetUnderHome, planHomePatch, presetRowsNeedingHomeLayer, splitTopLevelBlocks, swapCompactionMemberWithReport } from "../src/rooms/user-patch.mjs";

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

tests["R25 先写 name 的引擎成员可新增及更新 config，仅改动成员直接字段"] = (t) => {
  const prefix = "- id: preset-x\n  config:\n    plugins:\n";
  const member = [
    "      # keep",
    "      -   name: 'dsh-gokifu-compact/engine'",
    "          id: gokifu-compact",
    "          metadata:",
    "            config:",
    "              maxTokens: 99",
  ].join("\n");
  const suffix = "\n      - id: keep-me\n";
  const read = (raw) => parseEngineBlock((prefix + raw + suffix).replaceAll("\n", "\r\n"));
  const added = patchEngineBlockConfigRaw(read(member), { maxTokens: 4096 });
  t.eq(added.ok, true);
  t.ok(added.raw?.startsWith(member + "\n          config:\n            maxTokens: 4096"));
  const updated = patchEngineBlockConfigRaw(read(added.raw), { maxTokens: 8192 });
  t.eq(updated.ok, true);
  t.eq(read(updated.raw).config.maxTokens, 8192);
  t.ok(updated.raw.startsWith(member));
  t.eq(patchEngineBlockConfigRaw(read(member + "\n          config: &cfg"), { maxTokens: 1 }).ok, false);
  t.eq(patchEngineBlockConfigRaw(read(member + '\n          "bad\\q": 1'), { maxTokens: 1 }).ok, false);
  const next = read(member + "\n      -\n          id: neighbour\n          config:\n            maxTokens: 1");
  t.eq(next.raw, member);
  t.eq(patchEngineBlockConfigRaw(next, { maxTokens: 4096 }), added);
  const configFirst = read("      - config: {}\n        id: gokifu-compact");
  t.eq(patchEngineBlockConfigRaw(configFirst, { maxTokens: 1 }).ok, false);
};

tests["R25 新增 config 后块标量的尾部空白及物理行尾逐字保留"] = (t) => {
  const prefix = "- id: preset-x\n  config:\n    plugins:\n      - name: 'dsh-gokifu-compact/engine'\n        id: gokifu-compact\n";
  for (const [header, tail, sibling = ""] of [
    ["|+", "\n\n\n", "      - id: next\n"], [">+", "\n\n\n"], ["|", ""], ["!!str &n |2+", "\n              \n\n"],
  ]) {
    for (const eol of ["\n", "\r\n"]) {
      const note = `        metadata:\n          note: ${header}\n            text${tail}`.replaceAll("\n", eol);
      const source = prefix.replaceAll("\n", eol) + note + sibling.replaceAll("\n", eol);
      const parsed = parseEngineBlock(source);
      const patch = patchEngineBlockConfigRaw(parsed, { maxTokens: 4096 });
      t.eq(patch.ok, true, header);
      if (!patch.ok) continue;
      const next = replaceEngineBlockRaw(source, parsed, patch.raw);
      t.includes(next, note, header);
      if (!sibling) t.ok(next.endsWith(note), header);
      t.eq(next.replace(/        config:\r?\n          maxTokens: 4096[^\r\n]*\r?\n/, ""), source, header);
      t.eq(parseEngineBlock(next).config.maxTokens, 4096);
    }
  }
  const mixed = prefix + "        metadata:\r\n          note: |+\n            value\r\n\n";
  const parsed = parseEngineBlock(mixed);
  const added = patchEngineBlockConfigRaw(parsed, { maxTokens: 1024 });
  t.ok(replaceEngineBlockRaw(mixed, parsed, added.raw).endsWith(mixed.slice(prefix.length)));
  t.eq(parsed.rawMeta.reparse(added.raw.trimEnd()), null);
  parsed.raw = parsed.raw.trimEnd();
  t.eq(patchEngineBlockConfigRaw(parsed, { maxTokens: 1024 }).ok, false);
};

tests["R25 独占短横的根条目在首位和后续位置均阻止跨 profile 自愈"] = (t) => {
  withHome((home, writeProfile, patch) => {
    writeProfile("b", "- id: preset-other\n-\n  id: preset-x\n");
    writeProfile("c", "- # root\r\n\r\n  # comment\r\n    name: demo\r\n    id: &p 'preset-x'\r\n");
    writeProfile("d", "-\n  metadata:\n    id: preset-x\n    note: |+\n      -\n      id: preset-x\n  id: preset-other\n");
    t.eq(otherProfilesDefiningPresetUnderHome(home, "a", "preset-x"), ["b", "c"]);
    t.eq(healHomePatch({ home, profile: "a" }).reason, "self-conflict");
    t.eq(fs.existsSync(patch), false);
  });
};

tests["R25 独占短横预设可自愈、保留归属并排除同 ID 第三方行"] = (t) => {
  const root = native.replace("- id:", "-\n  id:");
  const mixed = `---\n- id: preset-other\n${root}- id: keep-me\n`;
  t.eq(splitTopLevelBlocks(mixed).blocks.map((block) => block.start), [1, 2, 8]);
  const plan = planHomePatch(mixed, "", { profile: "a" });
  t.eq(plan.ids, ["preset-x"]);
  t.includes(plan.next, "-\n  id: preset-x");
  t.includes(plan.next, "- id: gokifu-compact");
  t.notIncludes(plan.next, "keep-me");
  t.eq(planHomePatch("", plan.next, { profile: "b" }).next, plan.next);
  const foreignRows = [{ id: "preset-x", text: "-\n  id: preset-x\n  name: default" }];
  t.eq(planHomePatch("-\n  id: preset-x\n", "", { foreignRows }).ids, []);
  t.eq(extractForeignRows(planHomePatch("", "", { foreignRows }).next), foreignRows);
};

tests["R25 预设 ID 带锚点、标签或两者时仍拒绝跨 profile 覆盖"] = (t) => {
  withHome((home, writeProfile, patch) => {
    for (const row of ["- id: &p preset-x", "- id: !!str 'preset-x'", '- id: &p !!str "preset-\\x78" # keep', "- name: demo\n  'id': !<tag:yaml.org,2002:str> &p preset-x"]) {
      writeProfile("b", row + "\n");
      t.eq(otherProfilesDefiningPresetUnderHome(home, "a", "preset-x"), ["b"], row);
      t.eq(healHomePatch({ home, profile: "a" }).reason, "self-conflict", row);
      t.eq(fs.existsSync(patch), false);
    }
    writeProfile("b", "- id: &p keep-me\n");
    t.eq(healHomePatch({ home, profile: "a" }).wrote, true);
  });
};

tests["R25 带属性的 ID 无法确定时本地与跨 profile 规划均保留旧登记"] = (t) => {
  withHome((home, writeProfile, patch) => {
    const original = planHomePatch(native, "", { profile: "a" }).next;
    fs.writeFileSync(patch, original);
    for (const value of ["&p # next line\n    preset-x", "!!str &p |-\n    preset-x", "&p 'preset-x", '!!str "pre\\qset-x"', "&p *other"]) {
      const text = `- id: ${value}\n`;
      const plan = planHomePatch(text, original, { profile: "a" });
      t.ok(plan.layoutError, value);
      t.eq(plan.next, original);
      const uncertainHome = original.replace("preset-x", value);
      const retained = planHomePatch("", uncertainHome, { profile: "a" });
      t.ok(retained.layoutError, value);
      t.eq(retained.next, uncertainHome);
      writeProfile("b", text);
      t.eq(healHomePatch({ home, profile: "a" }).reason, "foreign-plan-failed", value);
      t.eq(fs.readFileSync(patch, "utf8"), original);
    }
  });
};

tests["R25 带锚点的预设仅替换 plugins 内的压缩成员，保留示例和 ID 原文"] = (t) => {
  const example = native.slice(native.indexOf("      - id:"));
  const row = native.replace("preset-x", "&p preset-x").replace("  config:", `  metadata:\n    examples:\n${example}  config:`);
  const plan = planHomePatch(row, "");
  t.eq(plan.ids, ["preset-x"]);
  t.includes(plan.next, "- id: &p preset-x");
  t.includes(plan.next, `    examples:\n${example}`);
  t.includes(plan.next, "    plugins:\n      - id: gokifu-compact");
};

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

tests["块标量迁移保留截尾、显式缩进和正文空白语义"] = (t) => {
  const old = "dsh-gokifu-compact";
  const start = "- id: gokifu-compact\n  name: &eng ";
  const suffix = "\n  config: {}\n";
  const scalar = (header, body = `    ${old}`) => `${start}${header} # keep\n${body}${suffix}`;
  for (const header of ["|", ">", "|+", ">+2", "|2", "|0-", "|--"]) {
    t.eq(rewriteEngineNamesDetailed(scalar(header)).changed, false, header);
  }
  for (const body of [`     ${old}`, `   ${old}`, `    ${old} `, `    ${old}\t`, `\n    ${old}`, `    ${old}\n     `, `    ${old}\n    # data`]) {
    t.eq(rewriteEngineNamesDetailed(scalar("|2-", body)).changed, false, JSON.stringify(body));
  }
  for (const header of ["|-", ">-", "|2-", ">-2"]) {
    t.eq(rewriteEngineNamesDetailed(scalar(header).replaceAll("\n", "\r\n")).text, `${start}'${old}/engine' # keep${suffix}`, header);
  }
  const separated = (header) => `${start}# anchor\n    ${header}\n    ${old}${suffix}`;
  t.eq(rewriteEngineNamesDetailed(separated("|")).changed, false);
  t.eq(rewriteEngineNamesDetailed(separated("|-")).text, `${start}'${old}/engine' # anchor${suffix}`);
  t.eq(rewriteEngineNamesDetailed(separated("|- # keep")).text, `${start}'${old}/engine' # anchor # keep${suffix}`);
  t.eq(rewriteEngineNamesDetailed(separated("| # keep")).changed, false);
  t.eq(rewriteEngineNamesDetailed(`${start}|\n    ${old}`).text, `${start}'${old}/engine'`);
  t.eq(rewriteEngineNamesDetailed(`${start}|-\n    ${old}\n`).text, `${start}'${old}/engine'\n`);
};

tests["自愈同时替换两个子组的原生成员，保留锚点、标签、转义键和注释"] = (t) => {
  const group = (id, fields) => `      - id: ${id}\n        group: true\n        config:\n          - ${fields}\n`;
  const plain = "id: compaction-basic\n            name: '@deepseek-ai/dsh-compaction-basic'";
  const base = native.slice(0, native.indexOf("      - id:")) + group("a", plain);
  const name = "\n            name: !!str &engine '@deepseek-ai/dsh-compaction-basic' # name";
  for (const [key, value] of [["id", "compaction-basic"], ['"\\x69d"', '"compaction-\\u0062asic"']]) {
    const fields = `${key}: &basic ${value} # id${name}`;
    const rows = presetRowsNeedingHomeLayer(base + group("b", fields));
    t.eq(rows.length, 1);
    t.eq(rows[0].text, (base + group("b", `${key}: &basic gokifu-compact # id${name}`))
      .replace("id: compaction-basic", "id: gokifu-compact").replaceAll("@deepseek-ai/dsh-compaction-basic", "dsh-gokifu-compact/engine"));
  }
  const prior = planHomePatch(base, "").next;
  t.eq(hasExternalAnchorReference("description: first\n  ? *missing"), false);
  t.eq(hasExternalAnchorReference("description: first\n\n  ? *missing"), false);
  t.eq(hasExternalAnchorReference("description: first\n\n? *missing\n: value"), true);
  t.eq(hasExternalAnchorReference("description: first\n  more\n  ? *missing\nmetadata:\n  ? *pkg\n  : name"), true);
  for (const alias of ["*basic", "*engine", "{ originalPackage: *engine }", "\n    ? *engine\n    : package", "{ ? *basic : id }"]) {
    const text = base + group("b", `id: &basic compaction-basic${name}`) + `  metadata: ${alias}\n`;
    const plan = planHomePatch(text, prior);
    t.eq(plan.selfHealFailures.map(item => item.id), ["preset-x"], alias);
    t.eq(plan.next, prior);
  }
  for (const fields of ["id: &basic compaction-basic", "id: &basic compaction-basic\n            name: other", `id: &basic |-\n              compaction-basic${name}`]) {
    const plan = planHomePatch(base + group("b", fields), prior);
    t.eq(plan.selfHealFailures.map((item) => item.id), ["preset-x"]);
    t.eq(plan.next, prior);
  }
  const fragment = swapCompactionMemberWithReport(["- id: compaction-basic", "  name: '@deepseek-ai/dsh-compaction-basic'", "- id: &basic compaction-basic"]);
  t.eq(fragment.failed, true);
  t.eq(fragment.lines, null);
};

tests["流式预设只检查直接 id，无法解析则保留已有登记"] = (t) => {
  withHome((home, writeProfile, patch) => {
    for (const row of ['- {id: preset-x, name: "cordis:group", config: {plugins: []}}',
      "- {a: it's, id: preset-x, b: c's}", "- {a: words 'here, id: preset-x, b: c's}",
      `- {a: &value 'quoted, id: preset-z', id: preset-x}`,
      '- {metadata: {id: preset-z}, # comment\n  "id": "preset-x"}', '-\n  {"id":"preset-x"}']) {
      writeProfile("b", row + "\n");
      t.eq(otherProfilesDefiningPresetUnderHome(home, "a", "preset-x"), ["b"], row);
      t.eq(healHomePatch({ home, profile: "a" }).reason, "self-conflict");
      t.eq(fs.existsSync(patch), false);
    }
    writeProfile("b", '- {metadata: {id: preset-x}, id: other}\n');
    t.eq(otherProfilesDefiningPresetUnderHome(home, "a", "preset-x"), []);
    for (const row of ['- {id: *unknown}', '- {id: preset-x', '- {id: other, id: preset-x}']) {
      writeProfile("b", row + "\n");
      t.eq(healHomePatch({ home, profile: "a" }).reason, "foreign-plan-failed", row);
    }
  });
};

tests["转义 id 键参与跨 profile 冲突检查，无法解码时保留共享文件"] = (t) => {
  withHome((home, writeProfile, patch) => {
    for (const row of ['- "\\u0069d": preset-x', '- name: demo\n  "i\\x64": &p preset-x', '-\n  "\\U00000069d": preset-x']) {
      writeProfile("b", row + "\n");
      t.eq(otherProfilesDefiningPresetUnderHome(home, "a", "preset-x"), ["b"], row);
      t.eq(healHomePatch({ home, profile: "a" }).reason, "self-conflict");
      t.eq(fs.existsSync(patch), false);
    }
    const original = "- id: untouched\n";
    fs.writeFileSync(patch, original);
    for (const key of ['"\\qd"', '"\\U00110000d"', '"\\u0069d']) {
      const text = `- ${key}: preset-x\n`;
      writeProfile("b", text);
      t.ok(planHomePatch(text, original).layoutError, key);
      t.eq(healHomePatch({ home, profile: "a" }).reason, "foreign-plan-failed");
      t.eq(fs.readFileSync(patch, "utf8"), original);
    }
    writeProfile("b", '- "\\u0069dx": preset-x\n  id: other\n');
    t.eq(otherProfilesDefiningPresetUnderHome(home, "a", "preset-x"), []);
  });
};
