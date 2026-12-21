/**
 * user-patch.mjs —— 「用户层 patch 遮蔽引擎」的自动登记（2026-11-02，1.17.1）
 *
 * 背景：profile 的用户层 `cordis.patch.yml` 最后应用。GUI 的 preset 编辑器会把整份
 * `preset-standard`（含 compaction-basic）写进用户层，把插件 bundle 层的引擎覆盖盖回去。
 * 宿主还有一层**机器级 patch** `$DSH_HOME/cordis.patch.yml`，它比 profile 层**更晚**应用
 * （`composeEntries([bundle 层, profile 层, home 层])`），是唯一能压过用户层的合法层。
 *
 * 但宿主的 patch 语义是「按 id 整值替换、只匹配顶层/组内条目」：
 *   · 不能重命名 `compaction-basic`（patch 的 `name` 是**校验**不是赋值）；
 *   · 不能匹配 preset 内部的嵌套 id（`preset-*` 不是 group，其 `config.plugins` 不建索引）；
 *   · 能做的只有「整行替换 `preset-standard`」。
 * 所以这里走**整行复制 + 只换 compaction 成员**：把用户层里那条 preset 行原样抄到 home 层，
 * 仅把 `compaction-basic` 换成 `gokifu-compact/engine` —— persona / 工具开关 / 其它成员一律不动。
 *
 * 生效时机：home 层在启动装配时读取，所以本模块由插件在**进程退出时**写入（`process.on('exit')`，
 * 同步小文件，不会触发热重载）。下一次启动即接管；用户不需要跑任何命令。
 *
 * 纯函数 + 一个写盘函数，便于单测。
 */

import nodeFs from "node:fs";
import nodePath from "node:path";
import { isSafeProfileName } from "./profile-io.mjs";
import { createBlockScalarTracker, decodeDoubleQuotedBody, findCompactionPluginMembers, hasExternalAnchorReference, isBlockScalarHeader, parseYamlMappingKey } from "./yaml-block-scalar.mjs";

/**
 * 是不是测试运行时（`node test/run.mjs …` / `*.test.mjs`）。
 * 退出钩子必须在这里闭嘴：测试会 import 真实插件模块，跑完进程退出时若照常写盘，
 * 就会写到真实 `$DSH_HOME`（2026-11-02 实测发生过一次）。真实宿主的 argv[1] 是宿主入口，
 * 不会命中这些模式。
 */
export function isTestRuntime(argv1 = process.argv[1] ?? "") {
  const file = String(argv1).split(String.fromCharCode(92)).join("/");
  return file.includes("/test/") || file.endsWith("/test/run.mjs") || file.endsWith(".test.mjs");
}

/** home 层里我们托管的那一段的起始标记（每次重写这一段，其它内容原样保留）。 */
export const MANAGED_MARKER = "# gokifu-compact: 自动登记（下次启动生效；勿手改这一段）";

/**
 * 托管段里的**子标记**：第三方 preset 的覆盖行（配置 `foreignPresets` 指定）。
 * 与「自动登记」同属一个托管段（`stripManagedSection` 从这里整段重算），
 * 但分开标记，doctor 与用户都能一眼看出这批行是「主动接管别人的 preset」而不是「自愈」。
 */
export const FOREIGN_MARKER = "# gokifu-compact: 第三方 preset 覆盖（配置 foreignPresets 指定；勿手改这一段）";
/** 外来覆盖子段归属的 profile：共享 DSH_HOME 下其它 profile 退出时不得清掉/改写别人的授权。 */
export const FOREIGN_OWNER_PREFIX = "# gokifu-compact: 第三方覆盖归属 profile=";
/** 自愈登记子段归属的 profile：共享 DSH_HOME 下其它 profile 退出时不得清掉/改写别人的自愈行。 */
export const SELF_OWNER_PREFIX = "# gokifu-compact: 自愈登记归属 profile=";

function ownerLineOf(homeText, prefix) {
  const line = String(homeText ?? "")
    .split(/\r?\n/)
    .find((l) => l.startsWith(prefix));
  return line === undefined ? null : line.slice(prefix.length).trim() || null;
}

function foreignOwnerOf(homeText) {
  return ownerLineOf(homeText, FOREIGN_OWNER_PREFIX);
}

function selfOwnerOf(homeText) {
  return ownerLineOf(homeText, SELF_OWNER_PREFIX);
}

/** 解码单行字段，同时记住标量边界。锚点与标签各允许一个，顺序任意。 */
function parseRowScalar(rest) {
  let raw = rest.replace(/^[ \t]+/, "");
  const properties = new Set();
  let anchor;
  let stringTag = true;
  while (raw.startsWith("&") || raw.startsWith("!")) {
    const token = /^(?:&[^\s,\[\]{}]+|!<[^<>\s]+>|![^<>\s,\[\]{}]*)[ \t]+/.exec(raw);
    if (!token || properties.has(raw[0])) return null;
    if (raw[0] === "&") anchor = token[0].trim().slice(1);
    if (raw[0] === "!") stringTag = ["!", "!!str", "!<tag:yaml.org,2002:str>"].includes(token[0].trim());
    properties.add(raw[0]);
    raw = raw.slice(token[0].length);
  }
  if (raw === "" || /^[#*|>\[{]/.test(raw)) return null;
  let token;
  if (/^["']/.test(raw)) {
    token = /^(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*')/.exec(raw)?.[0];
  } else {
    let end = raw.search(/[ \t]#/);
    if (end === -1) end = raw.length;
    while (end > 0 && /[ \t]/.test(raw[end - 1])) end -= 1;
    token = raw.slice(0, end);
  }
  if (!token) return null;
  const suffix = raw.slice(token.length);
  if (!/^(?:[ \t]+(?:#.*)?)?$/.test(suffix)) return null;
  const value = token[0] === '"' ? decodeDoubleQuotedBody(token.slice(1, -1))
    : token[0] === "'" ? token.slice(1, -1).replace(/''/g, "'") : token;
  if (typeof value !== "string") return null;
  return { value, stringTag, anchor, rawLength: raw.length, suffix };
}

function parsePresetRowId(rest) {
  const scalar = parseRowScalar(rest);
  if (!scalar) return { id: null, presetLike: true };
  if (/^preset-[A-Za-z0-9._-]+$/.test(scalar.value)) return { id: scalar.value, presetLike: false };
  return { id: null, presetLike: scalar.value.startsWith("preset-") };
}

// 流式条目只读，不做逐行替换。只在最外层逗号处分字段，遇到不确定的布局停止规划。
function inspectFlowId(text) {
  const unknown = { flow: true, foundKey: true, id: null, presetLike: true };
  const ends = ["}"];
  let quote = "", field = "", result;
  let nodeStart = true, afterQuote = false;
  for (let i = 1; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      field += c;
      if ((quote === '"' && c === "\\") || (quote === "'" && c === "'" && text[i + 1] === "'")) field += text[++i];
      else if (quote === c) { quote = ""; afterQuote = true; }
      continue;
    }
    if (c === "#" && /\s/.test(text[i - 1])) {
      i = text.indexOf("\n", i);
      if (i < 0) return unknown;
      field += " ";
      continue;
    }
    if (ends.length === 1 && (c === "," || c === "}")) {
      if (field.trim() || c === ",") {
        const pair = parseYamlMappingKey(field.trim());
        if (!pair || pair.invalidKey || pair.key === "<<") return unknown;
        if (pair.key === "id") {
          if (result || /\n/.test(pair.rest.trim())) return unknown;
          result = { flow: true, foundKey: true, ...parsePresetRowId(pair.rest.trim()) };
        }
      }
      field = "";
      nodeStart = true;
      afterQuote = false;
      if (c === "}") {
        if (!text.slice(i + 1).split("\n").every(line => /^\s*(?:#.*)?$/.test(line))) return unknown;
        return result ?? { flow: true, foundKey: false, id: null, presetLike: false };
      }
      continue;
    }
    if (nodeStart && (c === "&" || c === "!")) {
      const prop = /^(?:&[^\s,\[\]{}]+|!<[^<>\s]+>|![^<>\s,\[\]{}]*)\s+/.exec(text.slice(i));
      if (!prop) return unknown;
      field += prop[0];
      i += prop[0].length - 1;
      continue;
    }
    if (nodeStart && (c === '"' || c === "'")) quote = c;
    if (!/\s/.test(c)) {
      nodeStart = c === "[" || c === "{" || c === "," || (c === ":" && (afterQuote || /\s/.test(text[i + 1]))) ||
        (nodeStart && c === "?" && /\s/.test(text[i + 1]));
      afterQuote = false;
    }
    if (c === "[" || c === "{") ends.push(c === "[" ? "]" : "}");
    if ((c === "]" || c === "}") && ends.pop() !== c) return unknown;
    field += c;
  }
  return unknown;
}

/** 扫描条目的直接映射字段 id（允许 id 不在首行）；返回 {foundKey, id}。 */
function inspectPresetBlockId(blockLines) {
  const first = String(blockLines[0] ?? "");
  const prefix = /^([ \t]*)-(?:[ \t]+|$)/.exec(first);
  if (prefix === null) return { foundKey: false, id: null };
  // 独占短横后的首个非注释子行决定直接字段列，不能从嵌套 metadata 中取 id。
  const standalone = /^(?:#.*)?$/.test(first.slice(prefix[0].length));
  let keyIndent = standalone ? null : prefix[0].length;
  for (let i = standalone ? 1 : 0; i < blockLines.length; i += 1) {
    let content;
    if (i === 0) {
      content = first.slice(keyIndent);
    } else {
      const raw = String(blockLines[i] ?? "");
      if (raw.trim() === "" || raw.trim().startsWith("#")) continue;
      const lead = (/^[ \t]*/.exec(raw) ?? [""])[0].length;
      if (lead <= prefix[1].length) break;
      keyIndent ??= lead;
      if (lead !== keyIndent) continue;
      content = raw.slice(lead);
    }
    const body = content.replace(/^(?:[!&]\S+[ \t]+)*/, "");
    if (body.startsWith("{")) return inspectFlowId([body, ...blockLines.slice(i + 1)].join("\n"));
    const entry = parseYamlMappingKey(content);
    if (entry?.invalidKey) {
      return { foundKey: true, id: null, presetLike: true };
    }
    if (entry?.key !== "id") continue;
    return { foundKey: true, index: i, keyIndent, ...parsePresetRowId(entry.rest) };
  }
  return { foundKey: false, id: null, presetLike: false };
}

function parsePresetBlockId(blockLines) {
  return inspectPresetBlockId(blockLines).id;
}

function leadingLength(line) {
  return (/^[ \t]*/.exec(String(line ?? "")) ?? [""])[0].length;
}

/** 顶层宿主 `- insert:` 操作的直接子序列项（保留原始缩进文本）；普通 config 里的嵌套 insert 不算。 */
function topLevelInsertChildBlocks(blockLines) {
  const lines = Array.isArray(blockLines) ? blockLines : [];
  if (lines.length === 0) return [];
  const tracker = createBlockScalarTracker();
  const kinds = lines.map((line) => tracker.skipLineKind(String(line ?? "")));
  const significant = (i) => !kinds[i].skip && String(lines[i] ?? "").trim() !== "";
  const first = String(lines[0] ?? "");
  const dash = /^([ \t]*)-([ \t]+|$)/.exec(first);
  if (dash === null || dash[1].length !== 0) return [];
  const INSERT_KEY_RE = /^(?:insert|'insert'|"insert")[ \t]*:[ \t]*(?:#.*)?$/;
  let insertKeyIndent = null;
  let searchFrom = 1;
  const firstRest = first.slice(dash[0].length);
  if (INSERT_KEY_RE.test(firstRest.trim())) {
    insertKeyIndent = dash[0].length;
  } else if (/^(?:#.*)?$/.test(firstRest.trim())) {
    // 独占短横：`-\\n  insert:\\n    - id: ...`
    let mapIndent = null;
    for (let i = 1; i < lines.length; i += 1) {
      if (!significant(i)) continue;
      const lead = leadingLength(lines[i]);
      if (lead === 0) break;
      if (mapIndent === null) mapIndent = lead;
      if (lead < mapIndent) break;
      if (lead === mapIndent && INSERT_KEY_RE.test(lines[i].slice(lead).trim())) {
        insertKeyIndent = mapIndent;
        searchFrom = i + 1;
        break;
      }
    }
  }
  if (insertKeyIndent === null) return [];
  const isSeqItem = (content) => content === "-" || /^-[ \t]/.test(content);
  const children = [];
  let childIndent = null;
  for (let i = searchFrom; i < lines.length; i += 1) {
    if (!significant(i)) continue;
    const lead = leadingLength(lines[i]);
    const content = lines[i].slice(lead);
    if (lead <= insertKeyIndent) break;
    if (!isSeqItem(content)) {
      if (childIndent === null || lead <= childIndent) break;
      continue;
    }
    if (childIndent === null) childIndent = lead;
    if (lead < childIndent) break;
    if (lead !== childIndent) continue;
    let end = lines.length;
    for (let j = i + 1; j < lines.length; j += 1) {
      if (!significant(j)) continue;
      const nextLead = leadingLength(lines[j]);
      if (nextLead < childIndent) { end = j; break; }
      if (nextLead === childIndent) { end = j; break; }
    }
    children.push({ lines: lines.slice(i, end), indent: childIndent });
    i = end - 1;
  }
  return children;
}

/**
 * 按宿主补丁顺序枚举用户层里所有 preset 定义：顶层序列条目，以及顶层宿主 `- insert:`
 * 的直接子项。普通 config/plugins 里的嵌套示例不算。
 */
function collectTopLevelPresetDefinitions(text) {
  const entries = [];
  let unresolved = false;
  for (const block of splitTopLevelBlocks(text).blocks) {
    const inspected = inspectPresetBlockId(block.lines);
    if (inspected.id !== null) {
      entries.push({ id: inspected.id, lines: block.lines, inserted: false, indent: 0, keyIndent: inspected.keyIndent });
      continue;
    }
    if (inspected.presetLike) unresolved = true;
    for (const child of topLevelInsertChildBlocks(block.lines)) {
      const childInfo = inspectPresetBlockId(child.lines);
      if (childInfo.id !== null) {
        entries.push({ id: childInfo.id, lines: child.lines, inserted: true, indent: child.indent, keyIndent: childInfo.keyIndent });
      } else if (childInfo.presetLike) unresolved = true;
    }
  }
  return { entries, unresolved };
}

/** 顶层条目直接映射字段的范围（相对 keyIndent 列；块标量正文与嵌套内容不算直接字段）。 */
function directFieldSpans(lines, keyIndent) {
  const src = Array.isArray(lines) ? lines.map((line) => String(line ?? "")) : [];
  const tracker = createBlockScalarTracker();
  const kinds = src.map((line) => tracker.skipLineKind(line));
  const fields = [];
  let invalid = false;
  for (let i = 0; i < src.length; i += 1) {
    const raw = src[i];
    if (raw.trim() === "" || raw.trim().startsWith("#")) continue;
    const kind = kinds[i];
    let content = "";
    if (i === 0) {
      const dash = /^([ \t]*)-([ \t]+|$)/.exec(raw);
      if (dash === null) { invalid = true; continue; }
      if (dash[2] === "" || /^(?:#.*)?$/.test(raw.slice(dash[0].length).trim())) continue;
      content = raw.slice(dash[0].length);
    } else {
      if (kind.blockScalar && !kind.propertyLine) continue;
      const lead = leadingLength(raw);
      if (lead !== keyIndent) continue;
      content = raw.slice(lead);
    }
    const entry = parseYamlMappingKey(content);
    if (entry?.invalidKey || entry === null || typeof entry.key !== "string") { invalid = true; continue; }
    fields.push({ key: entry.key, rest: entry.rest, start: i, end: src.length });
  }
  // `|+`/`>+` 块标量的尾部空行属于字符串内容，不能在字段边界处当分隔空行裁掉。
  const keepProtected = protectedKeepScalarLines(src);
  for (let i = 0; i < fields.length; i += 1) {
    let end = i + 1 < fields.length ? fields[i + 1].start : src.length;
    while (end > fields[i].start + 1) {
      const last = src[end - 1];
      if (last.trim() === "") { if (!keepProtected[end - 1]) end -= 1; else break; continue; }
      if (last.trim().startsWith("#") && leadingLength(last) <= keyIndent) { end -= 1; continue; }
      break;
    }
    fields[i].end = end;
  }
  return { fields, invalid };
}

function dedentBlockLines(lines, indent) {
  if (!(indent > 0)) return lines.map((line) => String(line ?? ""));
  return lines.map((line) => {
    const raw = String(line ?? "");
    // 块标量正文里比内容缩进更深的纯空白行是字符串的一部分：保留超过公共缩进的空格。
    return raw.slice(Math.min(leadingLength(raw), indent));
  });
}

/** 把后置同 ID 部分更新的直接字段并入最终条目；只动更新里出现的字段。 */
function mergePartialPresetUpdate(baseLines, baseKeyIndent, updateLines, updateKeyIndent) {
  const update = directFieldSpans(updateLines, updateKeyIndent);
  if (update.invalid) return { ok: false };
  let lines = [...baseLines];
  for (const field of update.fields) {
    if (field.key === "id") continue;
    const adjusted = [];
    for (let k = field.start; k < field.end; k += 1) {
      const raw = updateLines[k];
      if (k === field.start) {
        adjusted.push(" ".repeat(baseKeyIndent) + raw.slice(Math.min(updateKeyIndent, raw.length)));
      } else {
        const lead = leadingLength(raw);
        // 纯空白行也按同一规则重缩进（空白行 lead===raw.length ⇒ 保留超出公共缩进的空格）；
        // 不能把它抹成 ""，否则块标量正文中的缩进空格会丢失。
        adjusted.push(" ".repeat(baseKeyIndent + Math.max(0, lead - updateKeyIndent)) + raw.slice(lead));
      }
    }
    const base = directFieldSpans(lines, baseKeyIndent);
    if (base.invalid) return { ok: false };
    const target = base.fields.find((item) => item.key === field.key);
    if (target !== undefined) {
      if (target.start === 0 && adjusted.length > 0) {
        adjusted[0] = lines[0].slice(0, baseKeyIndent) + adjusted[0].slice(baseKeyIndent);
      }
      lines.splice(target.start, target.end - target.start, ...adjusted);
    } else {
      const keepProtected = protectedKeepScalarLines(lines);
      let insertAt = lines.length;
      while (insertAt > 0 && lines[insertAt - 1].trim() === "" && !keepProtected[insertAt - 1]) insertAt -= 1;
      lines.splice(insertAt, 0, ...adjusted);
    }
  }
  return { ok: true, lines };
}

/** 只在第零列的序列指示符切块，允许独占短横，排除文档头及缩进的嵌套序列。 */
export function splitTopLevelBlocks(text) {
  const LF = String.fromCharCode(10);
  const CR = String.fromCharCode(13);
  const lines = String(text ?? "")
    .split(LF)
    .map((line) => (line.endsWith(CR) ? line.slice(0, -1) : line));
  const blocks = [];
  let current = null;
  lines.forEach((line, index) => {
    if (/^-(?:[ \t]|$)/.test(line)) {
      current = { start: index, end: index, lines: [line] };
      blocks.push(current);
    } else if (current !== null) {
      current.lines.push(line);
      current.end = index;
    }
  });
  return { lines, blocks };
}

/**
 * 用户层 patch 里哪些 preset 行需要复制到 home 层（按文本判定，不解析 YAML —— 里面可能有 `!!js`）。
 * @returns {Array<{id:string, text:string, swapped:boolean}>}
 */
export function presetRowsNeedingHomeLayer(profilePatchText) {
  const LF = String.fromCharCode(10);
  const { entries, unresolved } = collectTopLevelPresetDefinitions(profilePatchText);
  // 宿主按顺序应用同 ID 定义：后置带 config 的覆盖/重新 insert 整块替换配置，
  // 仅 name/disabled 等部分更新保留原 config 并合并直接字段。先归并出每个 ID 的最终条目，
  // 再决定它是否仍含原生压缩，避免把被后置覆盖的旧候选写进更晚生效的 home 层。
  const states = new Map();
  for (const entry of entries) {
    let lines = entry.lines.map((line) => String(line ?? ""));
    let keyIndent = entry.keyIndent ?? 2;
    if (entry.inserted && entry.indent > 0) {
      lines = dedentBlockLines(lines, entry.indent);
      keyIndent = Math.max(0, keyIndent - entry.indent);
    }
    const info = directFieldSpans(lines, keyIndent);
    const hasConfig = !info.invalid && info.fields.some((field) => field.key === "config");
    const fullReplace = entry.inserted || hasConfig;
    const existing = states.get(entry.id);
    if (existing === undefined) {
      states.set(entry.id, { id: entry.id, lines, keyIndent, mergeFailed: false });
      continue;
    }
    if (fullReplace) {
      states.set(entry.id, { id: entry.id, lines, keyIndent, mergeFailed: false });
      continue;
    }
    if (existing.mergeFailed) continue;
    const merged = mergePartialPresetUpdate(existing.lines, existing.keyIndent, lines, keyIndent);
    if (!merged.ok) {
      existing.mergeFailed = true;
      continue;
    }
    existing.lines = merged.lines;
  }
  const out = [];
  const failures = [];
  for (const state of states.values()) {
    const id = state.id;
    if (state.mergeFailed) {
      failures.push({ id, reason: "同 ID 后置部分更新无法安全合并" });
      continue;
    }
    const blockText = state.lines.join(LF);
    if (hasExternalAnchorReference(blockText)) continue; // 复制到 home 层会丢失块外锚点定义，整条跳过自愈
    const report = swapCompactionMemberWithReport(state.lines);
    if (report.failed) {
      failures.push({ id, reason: report.unreplaced.join("；") || "自愈转换失败" });
      continue;
    }
    if (report.lines === null) continue; // 确认没有 compaction-basic 成员，无需自愈
    out.push({ id, text: report.lines.join(LF), swapped: true });
  }
  // 数组保持旧调用方契约；失败详情挂在不可枚举属性上，供 planHomePatch 保留已有登记。
  Object.defineProperty(out, "failures", { value: failures, enumerable: false });
  if (unresolved) Object.defineProperty(out, "unresolvedPreset", { value: true, enumerable: false });
  return out;
}

/** 在顶层文本中定位真实段头行（只认块标量正文之外的整行标记）。 */
function findTopLevelMarkerOffset(text, markers) {
  const src = String(text ?? "");
  const lines = src.split("\n");
  const tracker = createBlockScalarTracker();
  let offset = 0;
  for (const rawLine of lines) {
    const clean = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    const kind = tracker.skipLineKind(clean);
    if (!kind.blockScalar && markers.has(clean)) return offset;
    offset += rawLine.length + 1;
  }
  return -1;
}

const MANAGED_SECTION_MARKERS = new Set([MANAGED_MARKER, FOREIGN_MARKER]);

/** 在一条 preset 块内把 compaction-basic 换成 gokifu-compact/engine（找不到返回 null）。
 *  结构化 preset 只认 config.plugins 下的真实成员；metadata.examples 等嵌套示例不改。 */
export function swapCompactionMember(lines) {
  return swapCompactionMemberWithReport(lines).lines;
}

function memberField(line, key) {
  const indent = /^[ \t]*(?:-[ \t]+)?/.exec(line)[0].length;
  const entry = parseYamlMappingKey(line.slice(indent));
  if (entry?.key !== key) return null;
  const scalar = parseRowScalar(entry.rest);
  if (!scalar?.stringTag) return { indent, value: null };
  return {
    indent,
    value: scalar.value,
    anchor: scalar.anchor,
    replace: (value) => line.slice(0, -scalar.rawLength) + value + scalar.suffix,
  };
}

/** 同 swapCompactionMember，同时报告无法安全替换的原生压缩成员（结构化 preset 任一失败即拒绝整条）。 */
export function swapCompactionMemberWithReport(lines) {
  const next = [...lines];
  // 成员扫描器只认简单的根 ID。仅在扫描副本里展开已解码的 ID，避免退回片段模式误换示例。
  const root = inspectPresetBlockId(lines);
  if (root.flow) return { lines: null, unreplaced: ["流式映射不支持逐行替换"], failed: true };
  if (root.id !== null) next[root.index] = `${lines[root.index].slice(0, root.keyIndent)}id: ${root.id}`;
  const found = findCompactionPluginMembers(next);
  if (root.id !== null) next[root.index] = lines[root.index];
  if (found.uncertain === true) {
    return { lines: null, unreplaced: ["结构化 preset 成员定位不确定，拒绝自愈替换"], failed: true };
  }
  const unreplaced = [];
  const edits = [];
  const referenced = new Set();
  const external = hasExternalAnchorReference(lines.join("\n"), referenced);
  const inspectPair = (idIndex, nameIndex) => {
    const id = memberField(lines[idIndex], "id");
    if (!id && !found.structured) return;
    if (id?.value == null) {
      unreplaced.push(`第 ${idIndex + 1} 行无法可靠解析成员 ID`);
      return;
    }
    if (id.value !== "compaction-basic") return;
    const name = nameIndex === null ? null : memberField(lines[nameIndex], "name");
    if (name?.value !== "@deepseek-ai/dsh-compaction-basic" || name.indent !== id.indent) {
      unreplaced.push(`第 ${idIndex + 1} 行 compaction-basic 无法安全成对替换`);
      return;
    }
    if ([id, name].some(field => field.anchor && (external || referenced.has(field.anchor)))) {
      unreplaced.push(`第 ${idIndex + 1} 行的成员锚点可能被其它字段引用`);
      return;
    }
    edits.push([idIndex, id.replace("gokifu-compact")], [nameIndex, name.replace("'dsh-gokifu-compact/engine'")]);
  };
  if (found.structured) {
    for (const member of found.members) inspectPair(member.idIndex, member.nameIndex);
  } else {
    // 片段模式只接受相邻的 id/name 对，块标量正文里的示例不参与替换。
    const tracker = createBlockScalarTracker();
    const body = lines.map((line) => {
      const kind = tracker.skipLineKind(line);
      return kind.blockScalar && !kind.propertyLine;
    });
    for (let i = 0; i < lines.length; i += 1) {
      if (!body[i]) inspectPair(i, i + 1 < lines.length && !body[i + 1] ? i + 1 : null);
    }
  }
  if (unreplaced.length > 0) return { lines: null, unreplaced, failed: true };
  for (const [index, replacement] of edits) next[index] = replacement;
  return { lines: edits.length > 0 ? next : null, unreplaced: [], failed: false };
}

/** 去掉 home 层里我们托管的那一段（标记行之后、到文件末尾；我们总是把它放在最后）。 */
export function stripManagedSection(homeText) {
  const text = String(homeText ?? "");
  const at = findTopLevelMarkerOffset(text, MANAGED_SECTION_MARKERS);
  if (at < 0) return text;
  const prefix = text.slice(0, at);
  // 除标记必然占用的最后一根换行外，保留非托管文本的原始尾部空白（尤其是 |+ 块标量正文后的空行）。
  let nl = 0;
  if (prefix.endsWith("\r\n")) nl = 2;
  else if (prefix.endsWith("\n")) nl = 1;
  if (nl === 0) return prefix;
  const body = prefix.slice(0, -nl);
  const lines = body.split(/\r?\n/);
  const protectedLines = protectedKeepScalarLines(lines);
  if (protectedLines.length > 0 && protectedLines[protectedLines.length - 1]) return prefix;
  return body;
}

/** 仅在必要时补分隔换行；已有换行结尾时保留原始尾部空白，不额外堆空行。 */
function appendManagedBody(base, body, LF) {
  if (base === "") return `${body}${LF}`;
  if (base.endsWith("\n")) return `${base}${body}${LF}`;
  return `${base}${LF}${body}${LF}`;
}

/** 识别行尾 keep-chomp 块标量（`|+` / `>+` 等）覆盖的尾部行；这些行属于标量正文，不能当分隔符裁掉。 */
function protectedKeepScalarLines(lines) {
  const protectedLine = new Array(lines.length).fill(false);
  const tracker = createBlockScalarTracker();
  let activeKeep = false;
  const headerKeeps = (content) => {
    const m = /(?:^|[\s:])([|>][+\-0-9]*)\s*(?:#.*)?$/.exec(content.trim());
    return m !== null && m[1].includes("+");
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trim = line.trim();
    const lead = line.length - line.trimStart().length;
    const content = line.slice(lead);
    const kind = tracker.skipLineKind(line);
    const isPropertyHeader = kind.blockScalar && kind.propertyLine === true && isBlockScalarHeader(content);
    if (activeKeep) {
      if (trim === "") {
        protectedLine[i] = true;
        continue;
      }
      if (kind.blockScalar) {
        if (isPropertyHeader) {
          activeKeep = headerKeeps(content);
        } else {
          protectedLine[i] = true;
        }
        continue;
      }
      activeKeep = false;
    }
    if (isPropertyHeader) activeKeep = headerKeeps(content);
  }
  return protectedLine;
}

/** 从 home 层现有文本里读出外来覆盖子段（doctor 漂移检查要用同一份写入计划，不能漏掉这些行）。 */
function rowsInSection(text, marker, stopMarker = null) {
  const src = String(text ?? "");
  const at = findTopLevelMarkerOffset(src, new Set([marker]));
  if (at < 0) return [];
  let body = src.slice(at + marker.length).replace(/^\r?\n/, "").replace(/\r\n/g, "\n");
  if (stopMarker !== null) {
    const stop = findTopLevelMarkerOffset(body, new Set([stopMarker]));
    if (stop >= 0) body = body.slice(0, stop);
  }
  // 段尾结构换行由写入端统一补回；去掉它才能正确数出 |+ 标量自己的尾部空行。
  if (body.endsWith("\n")) body = body.slice(0, -1);
  const rows = [];
  for (const block of splitTopLevelBlocks(body).blocks) {
    const { id, presetLike } = inspectPresetBlockId(block.lines);
    if (presetLike) Object.defineProperty(rows, "unresolvedPreset", { value: true, enumerable: false });
    if (id === null) continue;
    // 自愈行原样复制自用户层，保留末尾空行与注释，避免其它 profile 退出时改写归属方的登记。
    if (marker === MANAGED_MARKER) {
      rows.push({ id, text: block.lines.join("\n") });
      continue;
    }
    const protectedLine = protectedKeepScalarLines(block.lines);
    let end = block.lines.length;
    while (end > 0 && !protectedLine[end - 1] && (block.lines[end - 1].trim() === "" || block.lines[end - 1].startsWith("#"))) end -= 1;
    const lines = block.lines.slice(0, end);
    if (lines.length > 0) rows.push({ id, text: lines.join(String.fromCharCode(10)) });
  }
  return rows;
}

export function extractForeignRows(homeText) {
  return rowsInSection(homeText, FOREIGN_MARKER);
}

function extractSelfRows(homeText) {
  return rowsInSection(homeText, MANAGED_MARKER, FOREIGN_MARKER);
}

// stat 跟随目录符号链接和 Windows junction。目标无法确认时让规划失败，避免漏掉同名定义或误删归属段。
function isProfileDirectory(entry, profileDir) {
  return entry.isDirectory() || (entry.isSymbolicLink() && nodeFs.statSync(profileDir).isDirectory());
}

/** 列出共享 DSH_HOME 下其它 profile 也定义了该 preset ID 的 profile 名（用于阻止机器级自愈跨 profile 覆盖）。 */
export function otherProfilesDefiningPresetUnderHome(home, currentProfile, id) {
  if (typeof home !== "string" || home === "" || typeof id !== "string" || id === "" || !isSafeProfileName(currentProfile)) return [];
  const dir = nodePath.join(home, "profiles");
  let entries;
  try {
    entries = nodeFs.readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
  const names = [];
  for (const entry of entries) {
    if (!isSafeProfileName(entry.name) || entry.name === currentProfile) continue;
    const profileDir = nodePath.join(dir, entry.name);
    if (!isProfileDirectory(entry, profileDir)) continue;
    let text = "";
    try {
      text = nodeFs.readFileSync(nodePath.join(profileDir, "cordis.patch.yml"), "utf8");
    } catch (error) {
      if (error?.code === "ENOENT") continue;
      throw error;
    }
    const definitions = collectTopLevelPresetDefinitions(text);
    if (definitions.unresolved) throw new Error(`profile ${entry.name} 的 patch 含无法可靠解析的预设 ID`);
    const defines = definitions.entries.some((definition) => definition.id === id);
    if (defines) names.push(entry.name);
  }
  return names.sort();
}

/** 区分已移除的归属 profile 与目标无法确认的目录别名。 */
export function profileExistsUnderHome(home, name) {
  if (
    typeof home !== "string" ||
    home === "" ||
    !isSafeProfileName(name)
  ) {
    return false;
  }
  const profilePath = nodePath.join(home, "profiles", name);
  try {
    // Windows 上部分 Node 22 环境的 lstat 会跟随 junction，目标失效时也返回不存在。
    // 父目录仍有登记时必须核实目标，不能按已移除的 profile 清理。
    const target = nodeFs.statSync(profilePath, { throwIfNoEntry: false });
    if (target) return target.isDirectory();
    const entries = nodeFs.readdirSync(nodePath.dirname(profilePath));
    if (entries.some((item) => item === name || (process.platform === "win32" && item.toLowerCase() === name.toLowerCase()))) {
      throw new Error("目录项存在但无法访问其目标");
    }
    return false;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw new Error(`无法确认 profile ${name} 是否存在：${String(error?.message ?? error)}`);
  }
}

/**
 * 计算 home 层应有的内容。
 * @param {string} profilePatchText 用户层 patch 原文
 * @param {string} homePatchText 现有 home 层 patch 原文（可空）
 * @param {{foreignRows?: Array<{id:string,text:string}>}} [extra] 可选：第三方 preset 覆盖行
 * @returns {{needed:boolean, next:string, ids:string[]}}
 */
export function planHomePatch(profilePatchText, homePatchText, extra = {}) {
  const rows = presetRowsNeedingHomeLayer(profilePatchText);
  const existingForeignRows = extractForeignRows(homePatchText);
  const existingSelfRows = extractSelfRows(homePatchText);
  if (rows.unresolvedPreset || existingForeignRows.unresolvedPreset || existingSelfRows.unresolvedPreset) {
    // 存在无法可靠解析 ID 的条目：无法证明不会与已有托管行/新覆盖同 ID 冲突，
    // 不生成新计划、保留原机器级 patch（含已有托管段）。
    return {
      needed: false,
      next: homePatchText ?? "",
      ids: [],
      layoutError: `${rows.unresolvedPreset ? "用户层" : "机器级托管段"} patch 含无法可靠解析 ID 的条目，拒绝重写机器级覆盖并保留原有托管行`,
      selfHealFailures: Array.isArray(rows.failures) ? rows.failures : [],
    };
  }
  const profile = typeof extra?.profile === "string" && extra.profile.trim() !== "" ? extra.profile.trim() : "desktop";
  // 用户层已定义的 preset ID：第三方默认块不得再落一条同 ID 行覆盖用户配置
  // （宿主按 id 整值替换，后一条会把用户块里的 persona / 工具配置整段顶掉）。
  const userIds = new Set(collectTopLevelPresetDefinitions(profilePatchText).entries.map((definition) => definition.id));
  const requestedForeignBase = (Array.isArray(extra?.foreignRows) ? extra.foreignRows : []).filter((row) => !userIds.has(row.id));
  const existingOwner = foreignOwnerOf(homePatchText);
  // 归属 profile 被移除/改名后，记录里的名字只是孤儿标记：其它 profile 正常退出时可回收旧覆盖段；
  // 未提供 profileExists 检查（纯函数/旧调用）时默认保守保留。
  const ownerStillExists =
    existingOwner === null ||
    typeof extra?.profileExists !== "function" ||
    extra.profileExists(existingOwner) !== false;
  const ownedByOtherProfile =
    existingForeignRows.length > 0 && existingOwner !== null && existingOwner !== profile && ownerStillExists;
  const keepExistingForeign = ownedByOtherProfile || (extra?.preserveForeign === true && existingForeignRows.length > 0);
  // 自愈登记同样按归属 profile 保护：其它 profile 正常退出（空计划）不能剥掉当前归属的登记行；
  // 归属 profile 被移除/改名后，允许其它 profile 回收旧段。无归属标记的旧托管段按旧行为归当前调用者。
  const selfHealFailures = Array.isArray(rows.failures) ? rows.failures : [];
  const failedSelfIds = new Set(selfHealFailures.map((failure) => failure.id));
  const existingSelfOwner = selfOwnerOf(homePatchText);
  const selfOwnerStillExists =
    existingSelfOwner === null ||
    typeof extra?.profileExists !== "function" ||
    extra.profileExists(existingSelfOwner) !== false;
  const ownedSelfByOtherProfile =
    existingSelfRows.length > 0 && existingSelfOwner !== null && existingSelfOwner !== profile && selfOwnerStillExists;
  // 自愈转换失败（结构化定位不确定/成员无法安全替换）时，不能把已有登记当成“源条目已删除”
  // 清理掉：保留该 ID 的旧登记，只有确认源条目删除或无需转换才允许移除。
  const preservedFailedSelfRows = ownedSelfByOtherProfile
    ? []
    : existingSelfRows.filter((row) => failedSelfIds.has(row.id) && !rows.some((nextRow) => nextRow.id === row.id));
  const selfRows = ownedSelfByOtherProfile ? existingSelfRows : [...rows, ...preservedFailedSelfRows];
  // 探测结果排除了当前 profile。保留他人登记时需补查当前用户层，并排除登记归属方自身。
  const rowOwner = ownedSelfByOtherProfile ? existingSelfOwner : profile;
  const profileDefiner = typeof extra?.otherProfilesWithPreset === "function" ? extra.otherProfilesWithPreset : () => [];
  const idsToCheck = new Set(selfRows.map((row) => row.id));
  const selfProfileConflictIds = [...idsToCheck].filter((id) => {
    if (ownedSelfByOtherProfile && userIds.has(id)) return true;
    const others = profileDefiner(id);
    return Array.isArray(others) && others.some((name) => name !== rowOwner);
  });
  const selfProfileConflictSet = new Set(selfProfileConflictIds);
  // 所有被保留的外来行（其它 profile 的归属段，或清单读取失败/本 profile 保留旧授权）若与当前
  // 用户层自定义同 ID，绝不能写出“用户计划行 + 保留行”这种后行整值覆盖前行的冲突计划；
  // 保留归属段原样不删，只跳过冲突 ID 的自愈行（无关 ID 仍正常登记），并暴露冲突原因与同 ID 集合。
  const conflictingIds = keepExistingForeign
    ? existingForeignRows.filter((row) => userIds.has(row.id)).map((row) => row.id)
    : [];
  const conflictingIdSet = new Set(conflictingIds);
  const selfRowsFiltered = selfProfileConflictSet.size > 0 ? selfRows.filter((row) => !selfProfileConflictSet.has(row.id)) : selfRows;
  const effectiveRows = conflictingIdSet.size > 0 ? selfRowsFiltered.filter((row) => !conflictingIdSet.has(row.id)) : selfRowsFiltered;
  // 归属标签必须跟实际保留的自愈行一致：全部被同 ID 冲突过滤掉的 profile 不能凭空留下空归属段。
  const selfOwner = effectiveRows.length > 0 ? rowOwner : null;
  // 最终保留的自愈行（含其它 profile 的自定义行）优先：本次新第三方请求若同 ID，拒绝该请求，
  // 不生成“自愈行 + 后写默认行”的同 ID 覆盖；不冲突的第三方 ID 仍正常登记。
  const effectiveSelfIds = new Set(effectiveRows.map((row) => row.id));
  // 托管段目前保持单一归属：其它 profile 已登记时，本 profile 不冲突的新自愈请求无法写入，
  // 必须明确记入拒绝列表，退出钩子据此报告而不是当成 nothing-to-do。
  const selfRequestRejectedIds = [...new Set(rows
    .filter((row) => ownedSelfByOtherProfile || selfProfileConflictSet.has(row.id))
    .map((row) => row.id))];
  const selfRequestConflict = selfRequestRejectedIds.length > 0;
  const requestedForeignRows = keepExistingForeign
    ? requestedForeignBase
    : requestedForeignBase.filter((row) => !effectiveSelfIds.has(row.id));
  const foreignRows = keepExistingForeign ? existingForeignRows : requestedForeignRows;
  // 无论保留他人归属还是过滤自愈冲突，只要本次请求的 ID/内容没有进入最终外来行，都记录为拒绝。
  const foreignRequestRejectedIds = requestedForeignBase
    .filter((row) => {
      const present = foreignRows.some((finalRow) => finalRow.id === row.id && finalRow.text === row.text);
      return !present;
    })
    .map((row) => row.id);
  const foreignOwner = foreignRows.length > 0 ? (keepExistingForeign ? existingOwner ?? profile : profile) : null;
  const foreignConflict =
    ownedByOtherProfile && requestedForeignBase.length > 0
      ? existingOwner
      : conflictingIds.length > 0
        ? existingOwner ?? profile
        : null;
  const foreignRequestConflict = foreignRequestRejectedIds.length > 0;
  const finishPlan = (next, ids) => {
    const plan = { needed: next !== (homePatchText ?? ""), next, ids, foreignConflict, foreignRequestConflict, selfRequestConflict, selfHealFailures };
    if (conflictingIds.length > 0) plan.conflictingIds = conflictingIds;
    if (foreignRequestRejectedIds.length > 0) plan.foreignRequestRejectedIds = foreignRequestRejectedIds;
    if (selfRequestRejectedIds.length > 0) plan.selfRequestRejectedIds = selfRequestRejectedIds;
    if (selfProfileConflictIds.length > 0) plan.selfProfileConflictIds = selfProfileConflictIds;
    return plan;
  };
  const base = stripManagedSection(homePatchText);
  if (effectiveRows.length === 0 && foreignRows.length === 0) {
    // 两批都空：**只有曾经写过托管段时才重写**（把段清掉），别碰无关的文件。
    // 这条同时管「用户层遮蔽恢复了」和「`foreignPresets` 被关掉」两种情况 ——
    // 关了还生效，比一开始没开更糟。
    const hadSection = findTopLevelMarkerOffset(homePatchText, MANAGED_SECTION_MARKERS) >= 0;
    if (!hadSection) return finishPlan(homePatchText ?? "", []);
    // 清掉最后一段托管覆盖后若没有任何根条目，必须留下合法的顶层空数组；空文件会让
    // dsh-app-boot 的 parsePatchList 直接抛「must be a top-level YAML array」。
    const LF0 = String.fromCharCode(10);
    const baseLines = base.split(/\r?\n/);
    const significant = baseLines.filter((line) => {
      const trimmed = line.trim();
      return trimmed !== "" && !trimmed.startsWith("#");
    });
    const hasDocMarker = significant[0]?.trim() === "---";
    const rootSig = hasDocMarker ? significant.slice(1) : significant;
    let cleaned = base;
    if (rootSig.length === 0) {
      cleaned = base.trim() === "" ? `[]${LF0}` : appendManagedBody(base, "[]", LF0);
    }
    return finishPlan(cleaned, []);
  }
  const LF = String.fromCharCode(10);
  // 段头恒为 MANAGED_MARKER：`stripManagedSection` 靠它整段重算。只有外来覆盖行时
  // 也必须先写段头，否则下一次计算剥不掉旧段 ⇒ 段会一层层叠上去（幂等破坏）。
  const chunks = [MANAGED_MARKER];
  if (selfOwner !== null) chunks.push(`${SELF_OWNER_PREFIX}${selfOwner}`);
  chunks.push(...effectiveRows.map((row) => row.text));
  if (foreignRows.length > 0) {
    chunks.push(FOREIGN_MARKER, `${FOREIGN_OWNER_PREFIX}${foreignOwner}`, ...foreignRows.map((row) => row.text));
  }
  const section = chunks.join(LF);
  // 根布局必须是顶层 entry list（空文件 / 注释 + `[]` / 已有 `- ` 条目）之一；
  // 其它根形态（映射、标量等）直接拒绝，保留原文件不动，不能拼出坏 YAML。
  const baseLines = base.split(/\r?\n/);
  const significant = baseLines.filter((line) => {
    const trimmed = line.trim();
    return trimmed !== "" && !trimmed.startsWith("#");
  });
  let next;
  const hasDocMarker = significant[0]?.trim() === "---";
  const rootSig = hasDocMarker ? significant.slice(1) : significant;
  if (significant.length === 0) {
    next = base.trim() === "" ? appendManagedBody(base, section, LF) : appendManagedBody(base, section, LF);
  } else if (rootSig.length === 1 && /^\[\]\s*(?:#.*)?$/.test(rootSig[0].trim())) {
    // 文档头之后的空列表（`---\n  []`）就是实际根节点：替换为空列表再追加托管列表。
    const kept = [];
    for (const line of baseLines) {
      if (/^\s*\[\]\s*(?:#.*)?$/.test(line)) {
        const comment = /^\s*\[\]\s*(#.*)$/.exec(line);
        if (comment !== null) kept.push(comment[1]);
      } else {
        kept.push(line);
      }
    }
    while (kept.length > 0 && kept[kept.length - 1].trim() === "") kept.pop();
    next = kept.length === 0 ? section + LF : `${kept.join(LF)}${LF}${section}${LF}`;
  } else if (rootSig.length === 0 || /^(?:-\s|-$)/.test(rootSig[0])) {
    // 已有根序列（列 0）才可在末尾追加；`---` 之后或序列续行都不能拼出第二根/非法缩进。
    if (hasDocMarker && rootSig.length > 0 && /^\s/.test(rootSig[0])) {
      return {
        needed: false,
        next: homePatchText ?? "",
        ids: [],
        foreignConflict,
        layoutError: "无法安全合并机器级 patch：文档头后的根节点使用缩进，无法确认可继续追加序列",
      };
    }
    const invalidRoot = rootSig.find((line) => !(line.startsWith(" ") || line.startsWith("\t") || /^(?:-\s|-$)/.test(line)));
    if (invalidRoot !== undefined) {
      return {
        needed: false,
        next: homePatchText ?? "",
        ids: [],
        foreignConflict,
        layoutError: `无法安全合并机器级 patch：根布局含非序列顶层行（${invalidRoot.trim().slice(0, 40)}）`,
      };
    }
    next = appendManagedBody(base, section, LF);
  } else {
    return {
      needed: false,
      next: homePatchText ?? "",
      ids: [],
      foreignConflict,
      layoutError: "无法安全合并机器级 patch：根布局不是顶层 entry list 或空列表 []",
    };
  }
  const ids = [...effectiveRows.map((row) => row.id), ...foreignRows.map((row) => row.id)];
  return finishPlan(next, ids);
}


/**
 * 真正写盘：备份 → 写临时文件 → 原子替换。返回写入结果（不抛异常，退出钩子里必须静默）。
 * @param {{home:string, profile?:string, now?:number, foreignRows?: Array<{id:string,text:string}>}} options
 */
/**
 * 获取 home 级 patch 的互斥锁（唯一 claim 文件，兼容旧版单文件锁）。
 * 退出钩子的机器级提交与 `apply-pending-preset` 的 live bundle 应用共用同一把锁，
 * 避免应用脚本在“读取授权 → 提交机器级覆盖”之间修改 live preset 造成过期授权写入。
 * @param {string} homePatch
 */
export function acquireHomePatchLock(homePatch) {
  const sleep = (ms) => {
    try {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    } catch {
      const until = Date.now() + ms;
      while (Date.now() < until) {
        /* spin */
      }
    }
  };
  const readLock = (file) => {
    try {
      return nodeFs.readFileSync(file, "utf8");
    } catch {
      return null;
    }
  };
  const pidAlive = (pid) => {
    if (!Number.isFinite(pid) || pid <= 0) return false;
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return error?.code === "EPERM";
    }
  };
  // 共享 DSH_HOME 下多个进程可能同时退出并写同一份 home patch。
  // 锁 = 本进程独占创建的一枚**唯一 claim 文件**（文件名内嵌 pid + 时间戳 + 随机 token）：
  //   · 原子可见：open(wx) 一创建文件，持有者身份就已在文件名里，不依赖随后写入的内容，
  //     因而不会出现“空锁无法判断持有者是否已退出”的窗口；
  //   · 不再有共享 .reap 守卫：回收只按唯一文件名精确删除死亡进程的 claim，绝不按共享路径
  //     删到别的进程刚创建的新锁；
  //   · 锁活人判定只看文件名里的 pid 与 OS 线程活性；持有进程退出后其 claim 自然可回收。
  // 兼容上一版遗留的单文件锁 `${homePatch}.lock-gokifu`（只读不写）：仍存活则尊重它，
  // 死亡/空文件则清掉；本版不再创建该单文件锁。
  const legacyLockPath = `${homePatch}.lock-gokifu`;
  const claimPrefix = `${nodePath.basename(homePatch)}.lock-gokifu.claim-`;
  // verify 成功到 rename 完成之间登记唯一 verified 标记：后来者即使 OS 时间戳粒度相同/
  // inode 倒置把自己排在前面，也不能绕过已通过 verify 的持有者同时提交。
  const verifiedPath = `${homePatch}.lock-gokifu.verified`;
  const claimDir = nodePath.dirname(homePatch);
  const nonce = Math.floor(Math.random() * 0x7fffffff).toString(16);
  let claimPath = null;
  let claimToken = null;
  let claimTs = 0;
  let ownVerified = false;
  const release = () => {
    if (claimPath === null) return;
    const token = claimToken;
    const hadVerified = ownVerified;
    try {
      nodeFs.unlinkSync(claimPath);
    } catch {
      /* 清理自己的唯一 claim 失败不改变写入结果；死进程 claim 由下一位按 pid 回收 */
    }
    if (hadVerified) {
      try {
        if (readLock(verifiedPath) === token) nodeFs.unlinkSync(verifiedPath);
      } catch {
        /* 清理自己的 verified 标记失败由下一位按持有者活性回收 */
      }
    }
    claimPath = null;
    claimToken = null;
    ownVerified = false;
  };
  const fail = (result) => {
    release();
    return { ok: false, ...result };
  };
  const parseClaim = (name) => {
    const tail = String(name).slice(claimPrefix.length);
    const m = /^(\d+)-(\d+)-([0-9a-f]+)$/.exec(tail);
    if (m === null) return null;
    return { name, path: nodePath.join(claimDir, name), pid: Number(m[1]), ts: Number(m[2]), token: m[3] };
  };
  // OS 创建时间优先，防止取票后暂停的进程插队。时间精度不足时按票据排序，
  // 新票一定晚于取票前已存在的 claim。Windows 的文件编号可能被回收复用。
  const compareClaims = (a, b) => {
    if (a.createdNs !== b.createdNs) return a.createdNs < b.createdNs ? -1 : 1;
    if (a.ctimeNs !== b.ctimeNs) return a.ctimeNs < b.ctimeNs ? -1 : 1;
    if (a.ts !== b.ts) return a.ts < b.ts ? -1 : 1;
    if (a.ino !== b.ino) return a.ino < b.ino ? -1 : 1;
    if (a.pid !== b.pid) return a.pid < b.pid ? -1 : 1;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  };
  const listClaims = () => {
    let names = [];
    try {
      names = nodeFs.readdirSync(claimDir);
    } catch (error) {
      return { claims: [], error: `无法枚举锁目录 ${claimDir}：${String(error?.message ?? error)}` };
    }
    const live = [];
    for (const name of names) {
      if (!name.startsWith(claimPrefix)) continue;
      const claim = parseClaim(name);
      if (claim === null) continue;
      if (!pidAlive(claim.pid)) {
        try {
          nodeFs.unlinkSync(claim.path);
        } catch {
          /* 另一个等待者已回收同一枚死亡 claim */
        }
        continue;
      }
      try {
        const stat = nodeFs.statSync(claim.path, { bigint: true });
        claim.createdNs = stat.birthtimeNs && stat.birthtimeNs > 0n ? stat.birthtimeNs : stat.ctimeNs;
        claim.ctimeNs = stat.ctimeNs;
        claim.ino = stat.ino;
        live.push(claim);
      } catch (error) {
        if (error?.code === "ENOENT") continue; // 刚释放
        return { claims: [], error: `无法读取锁 ${claim.path}：${String(error?.message ?? error)}` };
      }
    }
    live.sort(compareClaims);
    return { claims: live, error: null };
  };
  const legacyBlocks = () => {
    if (!nodeFs.existsSync(legacyLockPath)) return { blocked: false, error: null };
    let owner;
    try {
      owner = nodeFs.readFileSync(legacyLockPath, "utf8");
    } catch (error) {
      if (error?.code === "ENOENT") return { blocked: false, error: null };
      return { blocked: true, error: `无法读取旧版锁 ${legacyLockPath}：${String(error?.message ?? error)}` };
    }
    const ownerPid = Number(String(owner ?? "").split(":")[0]);
    if (owner !== null && Number.isFinite(ownerPid) && ownerPid > 0 && pidAlive(ownerPid)) return { blocked: true, error: null };
    // 上一版遗留的单文件锁：持有 pid 已死亡（或崩溃留下的空文件）才回收。
    try {
      nodeFs.unlinkSync(legacyLockPath);
    } catch {
      /* ignore */
    }
    return { blocked: nodeFs.existsSync(legacyLockPath), error: null };
  };
  let locked = false;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (claimPath === null) {
      const before = listClaims();
      if (before.error !== null) return fail({ reason: "lock-read-error", detail: before.error });
      const maxLiveTs = before.claims.reduce((max, claim) => Math.max(max, claim.ts), 0);
      claimTs = maxLiveTs >= Date.now() ? maxLiveTs + 1 : Date.now();
      const candidate = `${claimPrefix}${process.pid}-${claimTs}-${nonce}${attempt.toString(16)}`;
      const full = nodePath.join(claimDir, candidate);
      let fd;
      try {
        // 独占创建与写入分开：只有 open(wx) 成功才认领 claimPath；
        // write/close 失败由本分支清理本次创建的唯一文件，EEXIST 时绝不删除已有文件。
        fd = nodeFs.openSync(full, "wx");
        claimPath = full;
        claimToken = `${process.pid}:${claimTs}:${nonce}`;
      } catch (error) {
        if (error?.code === "EEXIST") continue;
        return fail({ reason: "lock-init-failed", detail: String(error?.message ?? error) });
      }
      try {
        nodeFs.writeFileSync(fd, claimToken, "utf8");
        nodeFs.closeSync(fd);
      } catch (error) {
        try {
          nodeFs.closeSync(fd);
        } catch {
          /* ignore */
        }
        return fail({ reason: "lock-init-failed", detail: String(error?.message ?? error) });
      }
      // 观察窗口：让同一毫秒内并发创建的其它 claim 落盘，再统一按票据比较，避免双方各自误以为自己最早。
      sleep(20);
    }
    const legacy = legacyBlocks();
    if (legacy.error !== null) return fail({ reason: "lock-read-error", detail: legacy.error });
    if (legacy.blocked) {
      sleep(25);
      continue;
    }
    const listed = listClaims();
    if (listed.error !== null) return fail({ reason: "lock-read-error", detail: listed.error });
    const live = listed.claims;
    const ownName = nodePath.basename(claimPath);
    if (live.length === 0 || (live[0].name === ownName && live.some((c) => c.name === ownName))) {
      locked = true;
      break;
    }
    sleep(25);
  }
  if (!locked) return fail({ reason: "lock-timeout" });
  const writeVerifiedMarker = () => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const tmpPath = `${verifiedPath}.tmp-${process.pid}-${attempt}-${Math.random().toString(36).slice(2)}`;
      let published = false;
      try {
        // 先在同目录临时文件写完整 token，再用 link 原子发布；绝不留下空 marker 把锁永久卡死。
        try {
          nodeFs.writeFileSync(tmpPath, claimToken, { encoding: "utf8", mode: 0o600 });
          nodeFs.linkSync(tmpPath, verifiedPath);
          published = true;
        } catch (error) {
          if (error?.code !== "EEXIST") {
            return { ok: false, reason: "lock-init-failed", detail: String(error?.message ?? error) };
          }
          const existing = readLock(verifiedPath);
          if (existing === claimToken) {
            // 同一 holder 已写完整 marker：只读核验，不宣称自己拥有它。
            return { ok: true };
          }
          // 空/损坏标记表示旧持有者可能刚创建尚未写完：绝不回收，避免两个 verify 同时通过。
          const parsed = /^(\d+):(\d+):[A-Za-z0-9-]+$/.exec(String(existing ?? ""));
          if (parsed === null) {
            return { ok: false, reason: "lock-lost", detail: "verified 标记指向未知/未完成持有者，禁止回收" };
          }
          const ownerPid = Number(parsed[1]);
          if (Number.isFinite(ownerPid) && ownerPid > 0 && pidAlive(ownerPid)) {
            return { ok: false, reason: "lock-lost", detail: "另一持有者已通过 verify，等待其提交并释放锁" };
          }
          // 仅当旧持有者进程确认已死：回收后重试一次原子发布。
          try { nodeFs.unlinkSync(verifiedPath); } catch { /* 另一位回收者已清理 */ }
          continue;
        }
        ownVerified = true;
        // 写入后再核对一次：若窗口期内被他人回收/覆盖，自己并未真正通过验证。
        if (readLock(verifiedPath) !== claimToken) {
          ownVerified = false;
          return { ok: false, reason: "lock-lost", detail: "verified 标记在写入后已被其它持有者替换" };
        }
        return { ok: true };
      } finally {
        try { nodeFs.unlinkSync(tmpPath); } catch { /* tmp 清理失败不影响已发布 marker */ }
        if (published) { /* marker 已原子发布 */ }
      }
    }
    return { ok: false, reason: "lock-lost", detail: "无法登记 verified 标记" };
  };
  const verify = () => {
    if (claimPath === null) return { ok: false, reason: "lock-lost" };
    if (readLock(claimPath) !== claimToken) return { ok: false, reason: "lock-lost" };
    const listed = listClaims();
    if (listed.error !== null) return { ok: false, reason: "lock-read-error", detail: listed.error };
    const ownName = nodePath.basename(claimPath);
    if (listed.claims.length === 0 || listed.claims[0].name !== ownName) return { ok: false, reason: "lock-lost" };
    return writeVerifiedMarker();
  };
  return { ok: true, verify, release };
}

export function healHomePatch({
  home,
  profile = "desktop",
  now = Date.now(),
  foreignRows = [],
  resolveForeignRows = null,
  preserveForeign = false,
} = {}) {
  let tempPath = null;
  let lock = null;
  const cleanupTemp = () => {
    if (tempPath === null) return;
    try {
      nodeFs.unlinkSync(tempPath);
    } catch {
      /* ignore */
    }
    tempPath = null;
  };
  const foreignNotice = (plan) => {
    const owner = plan?.foreignConflict ?? null;
    const ids = Array.isArray(plan?.conflictingIds) ? [...plan.conflictingIds] : [];
    const rejected = Array.isArray(plan?.foreignRequestRejectedIds) ? [...plan.foreignRequestRejectedIds] : [];
    if (rejected.length > 0) {
      return {
        wrote: false,
        reason: "foreign-conflict",
        foreignConflict: owner,
        conflictingIds: rejected,
        foreignRequestConflict: true,
        foreignRequestSkipped: true,
        detail: `第三方覆盖请求未应用，已拒绝：${rejected.join(", ")}${owner ? `（归属 profile=${owner}；当前 profile=${profile} 不会覆盖其归属段）` : ""}`,
      };
    }
    if (ids.length > 0) {
      return {
        wrote: false,
        reason: "foreign-conflict",
        foreignConflict: owner,
        conflictingIds: ids,
        detail: `第三方覆盖归属 profile=${owner ?? "?"} 与当前用户层 preset 同 ID：${ids.join(", ")}`,
      };
    }
    return {
      wrote: false,
      reason: "foreign-conflict",
      foreignConflict: owner,
      conflictingIds: [],
      detail: `第三方覆盖归属 profile=${owner ?? "?"} 的请求被拒绝（当前 profile=${profile} 不会覆盖/清除其归属段）`,
    };
  };
  const selfConflictNotice = (plan) => ({
    wrote: false,
    reason: "self-conflict",
    selfRequestSkipped: true,
    selfRequestRejectedIds: [...(plan?.selfRequestRejectedIds ?? [])],
    detail: `跨 profile 自愈登记冲突，当前 profile=${profile} 请求登记的行未写入：${(plan?.selfRequestRejectedIds ?? []).join(", ")}`,
  });
  const conflictResult = (plan, resolutionError) => {
    const foreign = plan?.foreignConflict || plan?.foreignRequestConflict ? foreignNotice(plan) : null;
    const self = plan?.selfRequestConflict ? selfConflictNotice(plan) : null;
    let result;
    if (foreign !== null && self !== null) {
      result = {
        ...foreign,
        ...self,
        reason: foreign.reason,
        detail: `${foreign.detail}；${self.detail}`,
        foreignNotice: foreign.detail,
        selfNotice: self.detail,
        selfConflictNotice: self.detail,
      };
    } else if (foreign !== null) {
      result = { ...foreign, foreignNotice: foreign.detail };
    } else if (self !== null) {
      result = { ...self, selfNotice: self.detail, selfConflictNotice: self.detail };
    } else {
      result = { wrote: false, reason: "nothing-to-do", ids: plan.ids };
    }
    if (resolutionError) result.warning = resolutionError;
    return result;
  };
  try {
    if (typeof home !== "string" || home === "") return { wrote: false, reason: "no-home" };
    const profilePatch = nodePath.join(home, "profiles", profile, "cordis.patch.yml");
    const homePatch = nodePath.join(home, "cordis.patch.yml");
    lock = acquireHomePatchLock(homePatch);
    if (!lock.ok) {
      const result = { wrote: false, reason: lock.reason };
      if (lock.detail) result.detail = lock.detail;
      return result;
    }
    const verifyLease = lock.verify;

    const readTextOrMissing = (file) => {
      try {
        return nodeFs.readFileSync(file, "utf8");
      } catch (error) {
        if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return "";
        throw error;
      }
    };
    const readProfile = () => readTextOrMissing(profilePatch);
    const readHome = () => readTextOrMissing(homePatch);
    let resolutionError = null;
    const resolveAuth = () => {
      let rows = Array.isArray(foreignRows) ? foreignRows : [];
      let preserve = preserveForeign === true;
      resolutionError = null;
      if (typeof resolveForeignRows === "function") {
        const resolved = resolveForeignRows();
        if (Array.isArray(resolved)) {
          rows = resolved;
        } else if (resolved !== null && typeof resolved === "object") {
          rows = Array.isArray(resolved.rows) ? resolved.rows : [];
          preserve = resolved.preserveForeign === true;
          if (typeof resolved.error === "string" && resolved.error !== "") resolutionError = resolved.error;
        } else {
          rows = [];
        }
      }
      return { rows, preserve };
    };

    for (let attempt = 0; attempt < 3; attempt += 1) {
      // 授权读取、用户层与 home 阅读、计划计算全部放在锁内，并在提交前再次核对授权来源。
      const profileText = readProfile();
      const homeText = readHome();
      let auth;
      let plan;
      try {
        auth = resolveAuth();
        plan = planHomePatch(profileText, homeText, {
          foreignRows: auth.rows,
          profile,
          preserveForeign: auth.preserve,
          profileExists: (name) => profileExistsUnderHome(home, name),
          otherProfilesWithPreset: (id) => otherProfilesDefiningPresetUnderHome(home, profile, id),
        });
      } catch (error) {
        return { wrote: false, reason: "foreign-plan-failed", detail: String(error?.message ?? error) };
      }
      if (plan.layoutError) return { wrote: false, reason: "home-layout-unsupported", detail: plan.layoutError };
      if (!plan.needed) return conflictResult(plan, resolutionError);
      // 乐观并发校验：规划后文件或授权来源被改动则重读重算，不覆盖别人的修改。
      const latestProfile = readProfile();
      const latestHome = readHome();
      if (latestProfile !== profileText || latestHome !== homeText) continue;
      let latestAuth;
      let finalPlan;
      try {
        latestAuth = resolveAuth();
        finalPlan = planHomePatch(latestProfile, latestHome, {
          foreignRows: latestAuth.rows,
          profile,
          preserveForeign: latestAuth.preserve,
          profileExists: (name) => profileExistsUnderHome(home, name),
          otherProfilesWithPreset: (id) => otherProfilesDefiningPresetUnderHome(home, profile, id),
        });
      } catch (error) {
        return { wrote: false, reason: "foreign-plan-failed", detail: String(error?.message ?? error) };
      }
      if (finalPlan.layoutError) return { wrote: false, reason: "home-layout-unsupported", detail: finalPlan.layoutError };
      if (!finalPlan.needed) return conflictResult(finalPlan, resolutionError);
      if (finalPlan.next !== plan.next) continue;
      if (homeText.trim() !== "") {
        try {
          const backupPath =
            attempt === 0 ? `${homePatch}.bak-before-gokifu-${now}` : `${homePatch}.bak-before-gokifu-${now}-${attempt}`;
          nodeFs.copyFileSync(homePatch, backupPath);
        } catch (error) {
          return { wrote: false, reason: "backup-failed", detail: String(error?.message ?? error) };
        }
      }
      const temp = `${homePatch}.tmp-gokifu-${process.pid}-${attempt}`;
      tempPath = temp;
      // 替换已有 home patch 时沿用原文件权限（如 0600），避免 rename 后被 umask 放宽。
      let originalMode = null;
      try {
        originalMode = nodeFs.statSync(homePatch).mode & 0o777;
      } catch {
        /* 新建文件使用下面的保守默认权限 */
      }
      nodeFs.writeFileSync(temp, finalPlan.next, { encoding: "utf8", mode: 0o600 });
      if (originalMode !== null) {
        try {
          nodeFs.chmodSync(temp, originalMode);
        } catch {
          /* 尽力沿用被替换文件权限 */
        }
      }
      const lease = verifyLease();
      const verifyHome = readHome();
      const verifyProfile = readProfile();
      if (!lease.ok) {
        cleanupTemp();
        return lease.detail ? { wrote: false, reason: lease.reason, detail: lease.detail } : { wrote: false, reason: lease.reason };
      }
      if (verifyHome !== homeText || verifyProfile !== profileText) {
        cleanupTemp();
        continue;
      }
      nodeFs.renameSync(temp, homePatch);
      tempPath = null;
      const result = { wrote: true, ids: finalPlan.ids, path: homePatch };
      if (resolutionError) result.warning = resolutionError;
      if (finalPlan.foreignConflict || finalPlan.foreignRequestConflict) {
        const notice = foreignNotice(finalPlan);
        if (typeof notice.foreignConflict === "string") result.foreignConflict = notice.foreignConflict;
        else delete result.foreignConflict;
        result.foreignRequestSkipped = true;
        result.foreignNotice = notice.detail;
        if (Array.isArray(notice.conflictingIds) && notice.conflictingIds.length > 0) result.conflictingIds = notice.conflictingIds;
      }
      if (finalPlan.selfRequestConflict) {
        result.selfRequestSkipped = true;
        result.selfRequestRejectedIds = [...(finalPlan.selfRequestRejectedIds ?? [])];
        result.selfNotice = selfConflictNotice(finalPlan).detail;
      }
      return result;
    }
    const result = { wrote: false, reason: "concurrent-update" };
    if (resolutionError) result.warning = resolutionError;
    return result;
  } catch (error) {
    return { wrote: false, reason: String(error?.message ?? error) };
  } finally {
    cleanupTemp();
    if (lock !== null && lock.ok) lock.release();
  }
}
