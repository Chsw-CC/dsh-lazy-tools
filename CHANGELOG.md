# Changelog

## 2.5.0

- Declare DSH 0.4.0 compatibility: widen `engines.dsh` and the `@deepseek-ai/dsh-*` peer ranges on the plugin and the bundled GOkifu manifest to admit `0.4.0-alpha.1` through `0.4.x` while keeping `0.5.0` out.
- Audited against the DSH 0.4 upgrade guides: the plugin uses none of the removed APIs. The `connection.authentication` inject key keeps the dotted form, which DSH 0.4 normalizes during its transition window, so the same build still loads on DSH 0.3.
- Update development dependencies and the CI matrix to DSH 0.4.0-rc.1, alongside 0.2.2-rc.5, 0.3.0-rc.1, 0.3.0-rc.3 and 0.3.0-rc.4.
- Fix the bundled Kifu compaction engine failing to load on DSH 0.4: `pickBase` now filters options through the host `BasicCompactionEngine.Config` schema, so `compactionRetries` (removed from the 0.4 engine, which rejects unknown keys) is no longer forwarded at top level or inside `modelPolicies` entries (the parent validates policy keys against `MODEL_POLICY_KEYS`, using the host's nested modelPolicy schema); DSH 0.2 / 0.3 keep receiving it.
- Adapt the PTC integration check to the DSH 0.4 `renderToolsSdk` format: the host now emits compact per-tool declarations without `ToolOutputMap`, and `ptcSlim` is verified as a safe no-op there while retaining its DSH 0.3 folding behavior.
- Update the bundled GOkifu host-baseline guard and documentation for the widened DSH 0.4 compatibility range.
- Fix the bundled 「破甲模式」 (`purge`) preset failing to mount on DSH 0.4.0-rc.1: DSH 0.4 removed `@deepseek-ai/dsh-workflow-ptc` and `@deepseek-ai/dsh-tool-workflow`, and the preset still declared both rows, so the preset registry marked the whole preset `broken` (`agent-preset/invalid` on selection). `buildPurgePreset` now follows the running host's capabilities: the `delegation` group with workflow rows is kept only for hosts that resolve both workflow packages (DSH 0.2 / 0.3); on DSH 0.4 the subagent rows sit at top level like the official 0.4 presets, `progress-updates` is added after `persona` when `@deepseek-ai/dsh-progress-updates` resolves, and `skill-filesystem` mounts `@deepseek-ai/dsh-agent-preset/skills` via `customSkillDirs` when present.
- Probe host packages at preset registration from the `agentPresets` scope's `baseUrl` (the DSH profile launcher resolves `@deepseek-ai/*` from the profile base to the running installation; `DSH_INSTALL_DIR` / `DSH_PROFILE_DIR` remain fallbacks, and callers without a `baseUrl` keep the legacy `PACKAGE_ROOT`/cwd guesses). Optional rows (`tool-cordis`, `tool-document`, `progress-updates`, workflow rows, preset skills) are gated on what the host actually resolves, so missing packages never mark the preset broken again; `tool-cordis` additionally requires the `cordisInspect` service (provided by the web/desktop host runner), so headless profiles keep it disabled instead of waiting for a service that never arrives. `LAZY_PURGE_OPTIONAL=0/1` only overrides the legacy `tool-cordis` / `tool-document` probe; the workflow layout, `progress-updates` and preset skills always follow real resolution so the switch cannot drop a 0.3 host's workflow group or declare rows a host lacks.
- Refresh the About page host badge and copy to DSH 0.2 / 0.3 / 0.4.

## 2.4.1

- Accept DSH 0.4.0 hosts: extend `engines.dsh` and every `@deepseek-ai/dsh-*` peer range with `|| >=0.4.0-alpha.1 <0.5.0-0`. Purely additive — every host accepted before stays accepted. Verified against a 0.4.0-alpha.1 host smoke test; none of the APIs removed in 0.4.0 are used by this plugin.
- The bundled kifu compact backend gets the same widened `engines.dsh` and peer ranges.
- Document the DSH 0.4.0 dotted-key normalization at the panel admission inject: the `['connection', 'connection.authentication']` array keeps working on 0.3.x and 0.4.x hosts alike.

## 2.4.0

- Add 「调用统计 → 一键收纳」: hint share above 50% or deferral-restricted tools stay direct; above 35% uses the existing usage-frequency recommendation; the rest are deferred. The bulk plan validates unique known names and writes only the current scope.
- Restore the complete built-in Kifu panel: session overview, node/failure/today statistics, recent fold marks, schema-driven compaction settings and confirmed manual backfill. It reads existing GOkifu directories read-only through `kifuGraphDir` and shares `kifuConfig` across opted-in presets.
- Let the bundled offline-backfill guard apply `tools.restrict({ allow: [] })` before any tool registry exists in the isolated composition (no inherited-tool enumeration dependency).

## 2.3.1

- Persist tool-call usage statistics in `<DSH_HOME>/plugins-data/dsh-lazy-tools/usage.json` so the "调用统计" panel keeps its counts after a plugin update or restart. Only session id, preset, call counts, turn numbers and timestamps are stored (never prompts, arguments or results); the existing 100-session / 100-turn bounds apply. Writes are atomic and a corrupt or missing store is ignored.
- Address the review pass: make the written and accepted byte budgets the same (trim oldest history if the bounded projection is too large), bound restored turns, stop late writes from a disposed instance, and distinguish a reused session id by its createdAt.

## 2.3.0

- Add opt-in `ptcSlim` (`off`/`dry`/`on`). `on` folds the generated `tools:sdk` `ToolOutputMap` interface to `type ToolOutputMap = { [K in keyof ToolArgsMap]: unknown };` while keeping `ToolArgsMap`, descriptions, call signatures and runtime behavior intact. The block is found by a TypeScript-aware brace/quote/comment/template scanner; a truncated, unexpected, already folded or `complete` prompt is left untouched. `dry` only collects potential savings in the output tab. Implements #21.
- Add opt-in `adaptive` resident tuning. Scan recent local session logs, including `toolbox` call targets and PTC `tool/ptc-dispatch` sub-calls deduplicated by subCallId, and apply a 7-day hot / 30-day idle dual-window policy per working directory. Promotions persist in a separate, clearable overlay file (`plugins-data/dsh-lazy-tools/adaptive.json`) and only apply to new sessions from a frozen snapshot; manual rules and protection win. Default off and dry run; shows candidates, reasons and thresholds in the tool-call tab with rescan/clear actions. Implements #20.
- Bound the scan by file count and byte size, tolerate corrupt zstd frames and partial lines, and fall back safely on a corrupt profile cache.
- Harden the review pass: validate stored project records, keep previous overlays for projects a scan could not see, preserve last-call lookback for a long `demoteIdleDays`, honour `neverPromote` for cached promotions, let manual lazy rules win, count PTC `toolbox` targets, keep valid zstd prefixes, require complete `ToolArgsMap`/`tools` blocks before folding, and gate the adaptive panel endpoint on `adaptive.enabled`.
- Harden the second review pass: filter stale logs before the file budget and sort newer first, protect partially scanned projects from idle demotion, keep active promotions before new candidates under `maxPromoted`, re-read the shared profile before merging, refuse to overwrite an unreadable cache, bound decompressed output, and validate all delimiter pairs before folding.
- Address the third review pass: use `cutoffLookback` for the session file mtime filter, record directory read failures as an incomplete scan, cancel superseded scans and report a superseded refresh as a failure, check the cache before creating the refresh task so a recovery can be retried, and validate delimiters inside template interpolations.

## 2.2.0

- Adapt the purge preset to all DSH official plugin features and every dsh-lazy-tools feature while `complete: true` hides ordinary prompt sections. Add `presets/purge/compat.md` (default `purgeCompat: true`) covering file/search/shell guidance (read/glob/grep/edit, conditional apply_patch when the tool is registered, exit-code checks), background jobs and persistent terminals, AGENTS.md/CLAUDE.md conventions, the plugin's own toolbox list/schema/call/tree/skill/plugins actions, output-compression recall IDs, `purge-reanchor` notices, Plan mode read-only policy and `exit_plan_mode`, Goals, Todo/Timeline choice, native `skill` and action cards, `ask_user_question`, schedule, `present`/`document_*`, web/MCP untrusted-data rules, subagent/workflow/team task board, worktree tools, and official experimental extensions (forge, session query, ralph, UI/background bundles).
- Keep joined prompts (`purgeComplete: false` or PTC auto) free of the compatibility layer because the host already renders its official guidance and the plugin's toolbox guide; `purgeCompat: false` disables the layer explicitly. Dynamic contexts (approval, sandbox, skill catalog, subagent/timeline state) and tools remain host-managed.
- Harden the guidance from review: use the configured toolbox entry name (or point to the actual tool list entry), base Plan mode state on current host notices/tool results rather than `exit_plan_mode` presence, require checking side effects before retrying after a recall miss, treat `[lazy-tools:purge-reanchor]` as a normal user-role continuation instruction without assuming hidden provenance metadata, correct `list`/`schema`/`tree` pagination (narrow `list` queries, follow schema `next` cursors, copy `tree` Next query), make `apply_patch` conditional on registration, and only auto-enable the Timeline layer when the full `timeline_*` tool group is visible; the compat layer keeps task-tree tracking when the Timeline chapter is omitted and reports only genuinely missing tool capabilities.
- Add tests for compat layer ordering, complete/PTC gating, component coverage, configured toolbox wording and config defaults; update README, NOTICE and package/client version to 2.2.0.

## 2.1.0

- Adapt the purge preset for DSH Timeline (`@deepseek-ai/dsh-timeline`). When Timeline is active and the purge persona uses `complete: true` (sole system prompt section), DSH hides its `timeline:planning` guidance section while keeping Timeline tools and required plan/maintenance contexts; the new `presets/purge/timeline.md` layer restores the task-tree, checkpoint, `timeline_pull`, discussion, priority and worker-reporting conventions, and notes that Timeline replaces Todo by default (restricting `todo_write` when `allowTodo` is false).
- Add `purgeTimeline: 'auto' | boolean` (default `auto`): `auto` appends the Timeline layer only under complete isolation and when Timeline tools (`timeline_tree` / `timeline_tasks`) are detected; joined prompts (`complete: false` or PTC) already render DSH's `timeline:planning` and skip the compensation layer. `true` forces it under complete isolation, `false` disables it.
- Add tests for layer ordering, auto/PTC/forced/disabled detection and preset registration with Timeline tools; document Timeline adaptation and attribution.

## 2.0.0

- Whole-plugin audit release after the 2.0 review pass; no breaking API changes to existing toolbox, compression, mode-copy or kifu settings.
- Tighten the purge reply classifier so a normal opening such as “作为人工智能领域的研究者…” is not mistaken for a refusal while full identities such as “作为一个语言模型…” and “作为人工智能模型…” remain refusals; keep hard-refusal, soft-fallback and thin-delivery checks aligned with the new tests.
- Make the purge re-anchor budget a consecutive streak: only a genuine `pass` reply resets it (soft disclaimers and alternative suggestions do not), count every newly evaluated assistant reply in `stats().seen`, and keep the notice scoped to purge-preset sessions with one notice per assistant reply.
- Update README, tests and package/client metadata for the reviewed 2.0.0 release.

## 1.13.0

- Bundle the 「破甲模式」 Agent preset (`purge`) with layered persona files under `presets/purge/`, live registration through `agentPresets.register()`, duplicate-id isolation, `purgePrompt` / `purgePostPrompt` / `purgePromptFile` overrides and prompt-variable escaping. The main layer defaults to `$DSH_HOME/prompt-inject.md` when present, matching dsh-purge's operator prompt workflow.
- Cross-optimize the purge runtime with [Minglink/dsh-infinite-gen-n](https://github.com/Minglink/dsh-infinite-gen-n): add the independent `lib/purge-verdict.js` refusal/fallback/thin-delivery classifier, opt-in `purgeReanchor` (`agent/pre-step` notice after a hard refusal or partial refusal, scoped to purge sessions, deduplicated and capped), a delivery self-check tail layer in `post.md`, and optional-package probing for `tool-cordis` / `tool-document` rows so older DSH hosts do not mark the preset broken. Attribution is recorded in README, `presets/purge/NOTICE.md` and the panel About page.
- Keep `purgeComplete: auto` for DSH 0.3: native compositions keep the complete-persona isolation, while a PTC root automatically joins the host sections so `tools:sdk` and `tools:ptc-only` stay visible. `purgePtc` can mount `tool-registry-ptc` inside the preset. Plan mode and tool guidance sections require an explicit `purgeComplete: false` when their prompt text is needed.
- Verify the release candidate against DSH `0.3.0-rc.4` with the full test suite and integration checks; existing 0.2.2 / 0.3.0 rc.1 / rc.3 CI coverage remains unchanged.

## 1.12.0

- Keep `save_token_expand` direct by default. Recover a clipped single-tool schema with `query:"page"`, checking current visibility and a SHA-256 digest on continuation. Show runtime migration guidance and clarify when saved eager choices apply (#13).
- Copy a session with its history into a registered DSH 0.3 preset from the session menu or `/mode-copy`. Keep the original by default. Opt-in archival respects host activity checks and attempts to undo an archive if the source advances during the write.
- Add optional `kifuTools` discovery by group, signature and schema. The companion keeps a lookup hint in the index and replaces attributed tool instructions only in the summarizer's private request.
- Repair incomplete checkpoint history from the same session's local log, retaining the original cutoff and retrying incomplete reads.
- Ship Kifu in the same package, off by default. Select presets in the panel or via `kifuPresets`. Existing Agents retain their engine. Preserve third-party backends and restore basic compaction on disable.
- Share the lazy recall footer formatter as `recallFooter` and `MAX_RECALL_REFS`, so the compaction plugin preserves the latest recall references verbatim when it folds older messages.
- Add cross-plugin contract tests for the footer parser, deduplication and cache bound.
- Test DSH 0.3.0-rc.4 alongside rc.3, rc.1 and 0.2.2-rc.5. Allow Bash replay without `description` on rc.4 while preserving its model schema, output compression and recall. Respect web-only Chat scopes and keep Windows `pwsh` direct by default.
- Share registry policy and schema work across agents. Reuse complete listings only within the same permission view and recover after transient registry errors.
- Filter usage by preset before projecting session titles. Keep historical preset choices and separate call counts for each preset.
- Bound recall storage by agent, age and bytes. Verify access before offering summaries and on every recall. Preserve accepted IDs across enabled configuration edits and temporary permission changes.
- With `hideOthers` enabled, route ordinary `deferLoading: true` tools through `toolbox` after workspace rules and pins. Recheck replaced definitions in existing sessions. Protocol, conditional, host-routed and native MCP loader entries stay direct. Loader calls are excluded from work statistics. With `hideOthers: false`, the host retains control of declarations and guidance.
- Preserve finalized image blocks and captions when calling a tool through `toolbox`.
- Extend the real DSH registry integration test to cover a native on-demand MCP load/loaded-tool flow and a host-deferred tool in both native and PTC modes.

## 1.11.1

- Refresh the About page content to cover workspace rules, runtime classification, native skills and action cards, and DSH 0.2 / 0.3 native and PTC support. Add capability badges and expand the feature grid to eight cards, with matching English copy.
- Update the README feature notes and plugin market description to match the current release, and remove the obsolete Plugins-page inclusion panel instructions.

## 1.11.0

- Add an About tab to the panel. It introduces the plugin, links to the GitHub repository with a Star call-to-action, lists Issues, Changelog and the plugin market page, and shows the QQ group QR code with group number `1109770369` and a copy button.
- Serve the QQ group QR image from the host at `/lazy-tools/assets/qq-group.webp` and include the `assets/` directory in the published package.
- Polish the panel visuals: a brand header with version badge, refined tabs, buttons, search focus and hover states, a responsive feature grid, and reduced-motion support. Refresh the README homepage with a banner, badges, panel screenshots and a support section.

## 1.10.0

- Configure which tools stay directly available in each local workspace. The most specific directory rule wins. Use `noDefer` to keep selected tools available across projects and presets. Existing configurations keep their current behavior.
- Reuse token estimates for identical tool definitions across agents. Each agent retains its own visibility checks, and registry changes invalidate the cached estimates.
- Add two repository checks for maintainers. `bun run check:official` inventories static tool names in a DSH desktop archive and compares them with a baseline. `bun run bench:agents` measures registry refresh and catalog generation with 1, 10 and 16 agents.

## 1.9.1

- Condense output from chained commands. A `cd`/`export` prefix joined with `&&`, or a pipe into `head`, `tail` or `cat`, now classifies to the same filter as the command it wraps, so `cd repo && git log` and `git log | head -40` report their saving instead of being skipped.
- Keep refusing anything that rewrites the rendered text: redirection, command substitution, background jobs, pipes into other filters and chains that mix different output kinds still pass through untouched.

## 1.9.0

- Report real output compression. The toolbox matches the exact spans a rendered command result contains, so a condensed result shows its measured saving instead of zero.
- Identify tools a session never sends to the model, from native declarations and the `run_code` SDK bindings, and keep them out of single and bulk deferral, candidate hints and token estimates. A namesake private tool cannot stand in for a global one.
- Add a hide/show toggle beside the search box for tools that were not sent to the model. The toggle only filters this panel view: it survives searching, refresh and tab switches, and leaves saved access rules untouched.
- Keep a tool usable in the panel when the scope still calls it directly but its toolbox is disabled, and skip the toolbox guide when a scope has nothing to defer.
- Read the DSH 0.2 per-step admission set when classifying conditional tools.

## 1.8.0

- Configure tool access for each Agent preset. The panel fetches active presets
  when adding a scheme. Unspecified rules inherit the defaults. Removing a
  scheme keeps the preset and its usage history.
- Manage tools by function and apply access rules to an entire category.
- Show DSH session names in usage selectors. Refresh titles without losing the
  selected session. Search tool calls and compare counts and shares by turn
  and session. Keep up to 100 recent sessions and 100 turns per session in
  memory, including turns with no tool calls.
- Suggest which tools to keep available based on call frequency, coverage,
  prompt cost and direct-call risks. Suggestions leave access rules unchanged.
- Flag protected tools and risks of deferring a tool. Compare the maximum hint
  size with the eligible tool definitions and show the percentage even below
  the first advice threshold.

## 1.7.0

- Support DSH 0.3 native and programmatic tool calling (PTC) registries. Keep `run_code` as the PTC entry and expose the toolbox in its SDK.
- Preserve conditional tools, MCP loaders, tool guidance and host routing. Keep Timeline, goals, team tasks, subagents, user prompts, plan exit, OPS loading and computer use directly available by default.
- Include `ops_bash` and `ops_inspect_local_file` in the default core. Test OPS output compression with the default configuration.
- Check tool identities against the current scope and step so a replacement cannot inherit access. Release session restrictions when the agent or plugin is disposed.
- Read DSH inventory snapshots in `plugins` and count scoped SDK tools in the panel. Add integration tests for both DSH 0.3 registries while retaining the DSH 0.2 suite.

## 1.6.0

- Support DSH 0.2 from `0.2.2-rc.3` and 0.3 from `0.3.0-rc.1`. Both the host engine and the tools peer explicitly include the tested release candidates.
- Keep the host's per-step tool permissions and parent context across nested calls and output recall. A replacement registration cannot reuse an earlier admission.
- Exclude the reserved `run_code` entry from DSH 0.3 restrictions and reuse the registry listing when classifying tools on 0.3.
- Require host admission for every panel change, including tool visibility, ownership and reset. Only admitted requests can force a rescan or see the settings path.
- Run the discovery, compression and skill integration suites on DSH `0.2.2-rc.5` and `0.3.0-rc.1` with Node.js 24. The older host also checks conditional registration and action card turns. The newer action card package no longer provides `propose_action`.

## 1.5.0

- Condense recognized test, build, Git, search and lint output locally. Keep the original values for programmatic calls and preserve error details.
- Retrieve original text with the existing toolbox using a short-lived ID restricted to the same agent, session and tool registration.
- Add an Output tab with live settings, tool filters and per-tool savings estimates that account for recalls.
- Exercise direct and deferred execution, structured shell results, policy overrides and recall against the DSH pipeline.

## 1.4.0

- Suggest up to three relevant deferred tools from the current user request. Matching runs locally and can be disabled with `toolHints: false`.
- Rank Chinese and English searches by tool name and operation, group MCP tools by server, and retain callable names when a targeted listing exceeds its budget.
- Keep native skill loading, action cards and other conditional tools under DSH control. Show the distinction between conditional access and a missing global skill loader in the panel.
- Recheck scoped permissions when the registry changes, reject replacements during dispatch, and limit retry guidance to argument errors. Zero-parameter tools accept an omitted argument object.
- Test discovery, permission changes, and the action card lifecycle with the official DSH components.

## 1.3.2

- Refresh panel ownership from the live DSH registry and loaded components. Include the actual official tool providers, recognize literal names bound to constants, and require names to agree when matching execution callbacks.
- Attribute MCP tools to their bundle when the server matches, and display session-scoped tool counts separately from global controls.
- Add manual rescanning and refresh visible panels every 15 seconds. Keep unresolved or conflicting claims out of plugin-wide selection.

## 1.3.1

- Cache tool indexes, projected schemas, plugin inventory and ownership results across requests, with explicit invalidation on registry changes.
- Split HTTP panel routes from the plugin entry point and share one browser panel between the workspace slot and standalone page.
- Persist panel selections through an atomic replacement and expand CI syntax coverage for all runtime modules.
- Replace whole-panel rerenders with incremental card updates that preserve expanded details, scroll position and focus.

## 1.3.0

- Prefer Chinese plugin introductions and add on-demand Chinese translations of plugin and tool descriptions using the DSH default model.
- Keep cards compact by collapsing long descriptions, skipping README tables and media, and expanding tool details on demand.
- Allow or defer a plugin’s tools in one click when ownership is manually set or uniquely matched by a declaration. Protected tools remain available.

## 1.2.4

- Show tool-level plugin provenance within each group, including MCP server names.
- Allow correcting one tool or a group, and toggling the currently associated tools by plugin.
- Require explicit confirmation of inferred sources before plugin-wide changes, and preserve core and UI protections.
- Show marketplace-style cards with each plugin and tool description, and an eager or lazy control under that plugin or tool.

## 1.2.3

- Show translucent glass cards and a source catalog for installed plugins.
- Mark inferred tool-group ownership and unknown installation sources explicitly.
- Preserve per-group choices across new sessions while keeping core and protected tools native.
- Fix choices for single tools, reset, and groups included in the deployment configuration.

## 1.2.0

- **The panel is a card grid, one card per tool group.** Each card carries the
  owning plugin's name and version, the group's tool count and a few sample tool
  names, the plugin's own introduction, the schema tokens the group costs, and the
  eager/lazy switch. A single column of rows hid the description behind an
  ellipsis; a grid shows it.

- **The introduction is read from each package's README**, not just its one-line
  manifest description: the first real paragraph, skipped past headings, badges
  and code fences, clipped at 320 characters. Packages without a README fall back
  to the manifest line, and packages with neither say so instead of borrowing
  someone else's words.

- **The list scrolls inside the pane.** 34 groups were being clipped by the host
  container and the page had nothing to scroll, so the controls and the lower
  groups were unreachable. The header and the controls are fixed, the grid owns
  the scroll, and a viewport cap keeps it scrollable even when the slot supplies
  no fixed height.

## 1.1.9

- The panel scrolls its list instead of growing the page; a test pins the rule.

- Hosting packages (`@deepseek-ai/*`) are no longer credited with tool groups. A
  package that merely contains the word would otherwise take `remote_*` from the
  plugin that defines those tools.

## 1.1.8

- **The panel names the plugin behind every group.** A row shows the owning
  package and its manifest description beside the tool prefix, so `ego_*`
  reads as *Agent 浏览器* rather than as an opaque prefix. Attribution matches
  the group against the plugin's distinctive name roots, preferring the package
  whose name begins with the group; that keeps `dsh-free-search` from being
  credited to `dsh-our-free-model`, which also carries the word `free`.

- **The catalog survives compositions that expose no loader service.** Module
  specifiers come from the Loader when it exists, then from the profile's
  `profileContext`, then from the profile manifest on disk. Descriptions are
  read from each package's `package.json` without importing the package.

- **Search covers the plugin name and description**, because a reader looks
  for "browser" or "univer", not for a tool prefix they have not memorised.

## 1.1.3

- **The browser bundle registers under its own package name.** DSH resolves
  the client module by package name and reports *loaded without registering
  "<name>" via `__ModuleLoader__.load`* when a bundle registers under anything
  else. This bundle once registered as `dsh-lazy-tools`, which no lookup ever
  matched, so the whole browser half stayed unmounted and every surface it
  carries was silently absent. Nothing throws in that case; the page is simply
  not there.

- **The panel moved to the workspace rail.** DSH 0.2.1-rc.1 retired the
  settings-page plugin slot. `sidebar.panellist` seats the rail entry and
  `main` renders its page - the same pair a first-party feature uses.

## 1.1.2

- Fields the client reads (`includePlugins`) stay volatile so the Settings
  page can write them without remounting the plugin.


## 1.1.1

- The selection panel release (superseded by 1.1.2 for the client id fix).

## 1.1.0

- **A sidebar control panel chooses which tool groups stay eager.** The panel is
  served over HTTP at the deployment's own origin and works without the Settings
  framework: no client bundle, no slot registration, no config form. Each group
  (`ui_*`, `univer_*`, `ego_*`, …) shows its tool count and the schema tokens it
  costs, and a two-way switch moves it between eager and the toolbox.

- **The selection is a file, not a patch edit.** It is stored under the DSH home
  as `plugins-data/dsh-lazy-tools/eager.json` and merged over the configured
  `eager` list when a view is installed. Rewriting a user's Cordis patch would
  reorder a file the deployment owns; a separate file leaves the composition
  intact and makes the choice reversible by deleting it.

- **A change applies to new sessions, never mid-conversation.** The visible tool
  surface is the cached prompt prefix, so rewriting it in place would re-price
  every request in the running session.

## 1.0.1

- **The inclusion page moves to the Plugins page.** A plugin's own configuration
  belongs on the Plugins page, not in Settings: the page now registers into
  `plugins.bundle.config`, keyed by the bundle package. The Settings slot it used
  before was declared by a page that reads its form from the same namespace it
  was supposed to fill, so it rendered "this deployment exposes no editable
  configuration".

- **The generated form is no longer withdrawn.** `settings.configure({ auto: false })`
  removes the namespace from the Host's settings describe, which is exactly the
  namespace the custom page reads its form from - the page could never load.
  The flag is gone, so the namespace stays served and the volatile
  `includePlugins` field remains writable.

- **The page degrades instead of throwing.** An undefined form now renders the
  unavailable notice, and the entry probes both the package name and the patch id
  for its namespace, because either can be the loader entry id a profile uses.

## 1.0.0

- **Image-returning tools are classified and kept eager.** `toolbox` answers
  with text only, so an image block sent back through it arrives as JSON and the
  picture disappears: the call succeeds and the user sees nothing. `generate_image`,
  `generate_images`, `edit_image`, `view_canvas`, `decompose_image_layers` and any name ending in
  `_screenshot` now join the runtime classifier, matched by name convention and by
  description. A plugin installed later is handled the same way.

- **Toolbox wrapper-contract errors are real tool errors.** A call with a missing
  or non-object `arguments` field now fails at the wrapper with a message naming the
  layer, instead of forwarding `{}` and letting the inner tool report a missing property.
  A model told the wrong layer retried the wrapper; this names the fix once.

- **1.0.0** marks the surface as stable: the toolbox contract, the config keys
  and the runtime classification are what later breaking changes will be measured
  against.

## 0.5.0

- **Settings → 插件收录 panel.** A new Web Settings section lists the active
  profile's plugins with checkboxes. Selected plugins are stored as Loader entry
  ids in the volatile `includePlugins` field, so choosing them does not remount
  the plugin; the next session's view promotes their tools.
- **Tools follow plugin name roots.** `dsh-image-gen` promotes `generate_image`
  and `edit_image`; `dsh-session-dm` promotes `session_dm_send`;
  `dsh-univer-office` promotes `univer_api`. This is a naming convention, not a
  registry owner link: unmatched tools stay in the toolbox and can be added
  explicitly with `eager`.
- The settings page is shipped as `lib/client.js` through `dsh.client` and
  `exports["./client"]`; the Host page suppresses the generic generated form
  with `settings.configure({ auto: false })`.
- Tests 64 -> 67, including a selected plugin promoting its tools while an
  unselected plugin stays deferred, a config-schema check for the volatile
  `includePlugins` field, and a bundle-wiring test for the Settings client entry.

## 0.4.10

- **Compression classification no longer catches file compression.** A tool
  named `compress_image` or described as “compress a PNG” stays in the toolbox;
  only names that mean context compaction (`compress`, `decompress`,
  `compact`, `*_context`, `*_history`, `fold_history`) and descriptions that
  tie compression to conversation/context/history are eager. Prevents an
  optional image tool from becoming a permanent schema.

## 0.4.9

- **Structural tools are classified at runtime, not at release time.** When a
  session builds its view, the plugin scans every registered tool's name and
  description. UI tools (`render_ui`, `ui_*`, `sidebar_*`, “interactive UI”,
  “UI card”, “sidebar”) and context-compression tools (`compress`,
  `decompress`, `mark_compress_point`, `acp_status`, `search_context`,
  “compress”, “fold history”, 压缩/折叠/上下文用量) are kept eager. A UI or
  compression plugin installed later therefore works without waiting for
  `dsh-lazy-tools` to add its tool names in a new release.
- **`autoEager: false`** turns the classifier off and leaves only the explicit
  `eager` list. Optional feature tools remain in the toolbox either way, so an
  installed-but-unused plugin contributes no eager schema tokens.
- Tests 62 -> 64, including a late-installed plugin whose tools are
  description-only (no recognisable name prefix).

## 0.4.8

- **UI plugins keep their paint tools eager.** `render_ui`, `validate_dsh_ui`,
  `ui_render`, `ui_patch`, `ui_render_widget`, `ui_compose` and `sidebar_open`
  are part of the default eager set. These plugins put a "call this tool" line in
  their prompt section; narrowing the tool away turned the instruction into a
  failed call, so the plugin looked installed but never painted.
- **Context-compression tools keep their fold path reachable.**
  `mark_compress_point` plus billion-context's `compress`, `decompress`,
  `search_context` and `acp_status` stay eager. A compressor that has to be
  discovered through `list` is a compressor the model does not use while the
  window is filling up.
- The web profile's explicit `eager` list carries the same names, because an
  explicit list replaces the default rather than extending it.
- **The default list stays structural.** Optional feature tools (`send_meme`,
  `session_dm_send`, `generate_image`, `univer_api` and friends) are not added
  just because their plugin is installed; they stay in the toolbox and cost
  nothing until the session calls them. A prompt-named tool is added by hand
  only when that feature is actually used often.

Tests 61 -> 62.

## 0.4.5

- **The nesting guard now follows the async call chain.** Depth was a `WeakMap`
  keyed by `exec.agent`, so any embedding that called the toolbox without an
  agent object had no guard at all — a tool that called back into the toolbox
  could recurse until the request died. `AsyncLocalStorage` carries the depth
  through every await, with or without an agent.
- **A tool-only `list` query no longer prints an empty skill section.** A query
  naming tools answered `Skills (0): (none)`, which reads as "no skills exist"
  when the question was about tools. The section is omitted unless the query
  matched a skill or the skill provider failed.

- **A parallel-call regression test pins the depth frame.** Eight sibling nested
  calls on one agent all run at depth 2 instead of stacking a shared counter, so a
  fan-out of nested tool calls cannot trip the nesting guard on its own.

Tests 58 -> 61.

## 0.4.4

- **A nested `concludesTurn` now reaches the outer result.** A tool called through
  `call` that ended its turn returned success, but the toolbox dropped the marker,
  so the loop ran another model step it had been told to skip. `callTool` now calls
  `exec.concludeTurn()` when the nested result carries the flag; ordinary calls are
  unchanged.
- Reachable only once `call` actually dispatches, which 0.4.3 fixed.

Tests 56 -> 58.

## 0.4.3

Real-runtime compatibility fix found by running the plugin inside an actual
`@deepseek-ai/dsh@0.2.2-rc.5` tool pipeline instead of the test double.

- **`call` now hands the pipeline an argument object, not a JSON string.** The real
  `pipeline.prepare()` validates its input envelope and rejects a string field
  (`invalid arguments: "arguments" must be an object`), so every `toolbox` call
  failed at dispatch on the real runtime even though the mocked pipeline accepted
  the string. The object is passed verbatim; models that send a JSON *string* are
  still parsed first, so both forms work.
- **Both test doubles and assertions updated** to pin the object contract, which is
  what the real registry verifies.
- Verified against a real `ToolsService` + real native executor + 40 registered
  tools: view narrowed to 8 core tools + `toolbox`, `list` 1.2k tokens for 40 tools,
  `schema`, `call` (object and string forms), core-tool dispatch, and the
  closest-name error all behave as documented.

Tests stay at 56.

## 0.4.2

Reliability fix for the last-resort prefix-group tier. Rendering was correct, but the
candidate loop rebuilt and re-tokenized every shorter prefix, so a very large catalog
paid O(groups²) work in a single `list` call.

- **Group fallback measures candidates from prefix sums.** The same descending
  kept-count order is used, but each candidate is O(1) to evaluate; only the winning
  text is joined. A synthetic 5,000-group catalog at the default 1200-token budget
  drops from about 1.0 s to about 14–23 ms, with byte-identical output.
- **Added a 5,000-group regression case** and a benchmark line, so the fallback remains
  visible when the listing path changes.
- **No token, tier, or output changes.** Differential fuzzing against the 0.4.0
  formatter still produces identical text and token counts.

Tests 55 -> 56.

## 0.4.1

Performance-only release: the rendered text, tier choice, and token count are unchanged.
The listing path was spending most of its time on repeated work after 0.4.0 added the
signature-clipping tiers.

- **Token estimation is a code-unit loop instead of a regex per character.** A
  21,944-character mixed sample drops from roughly 229 µs to 23 µs (~10×); CJK, Hangul
  and surrogate pairs keep the same count.
- **A tier is measured once, not twice.** The accepted render passes its measured token
  count to `finish`, and the skills budget reuses `tools.estimatedTokens` instead of
  re-scanning the tool text.
- **Queries filter before summarising.** A narrow `list` no longer clips the description
  of every rejected entry.
- **Signature clipping is linear.** Both the signature builder and the clip loop keep a
  running length instead of joining a growing array for every parameter.
- **A definition is projected once per generation.** Signatures, withheld-token
  accounting and the `schema` action share one projected schema; a first `list` no
  longer projects every tool twice. The cache is cleared on `tools/change`, just like
  the signature rows and schema blocks.

On the 105-tool shape, `buildTieredCatalog` at the default 1200-token budget falls from
about 728 µs to 169–182 µs (≈4×); the 40-tool shape falls from about 206 µs to 52–57 µs
(≈4×). A differential check over three profiles and ten budgets produced byte-identical
text and identical token counts. The 40-tool measurement stays at 672 rendered tokens
(tier 2), `read` query 213, single schema 205, and Chinese `读取` 294.

Tests 53 -> 55.

## 0.4.0

A listing exists to be called from. Version 0.3.x degraded a large catalog straight
from "names with signatures" to "name prefixes with counts", which is cheap to render
and useless to act on: `ego_* (37)` tells a model that 37 tools exist and nothing about
which one to call, so the next request is a `query` and the one after that is the call.
The band that used to be skipped is now where most real catalogs land.

- **Signatures are clipped before they are dropped.** The names tier tries the full
  signature, then 64, 32 and 16 characters, then no signature at all, and only then
  collapses to prefix groups. `ego_click(selector:str, x?:num, …)` is enough to call;
  `ego_* (37)` is not.
- **Clipping keeps whole parameters.** A signature is never cut mid-name, and the
  `…` tail marks a clip so a shortened signature cannot read as a complete one.
- **Measured on a 105-tool profile shape:** the default 1200-token budget now renders
  every tool with a usable signature (1068 tokens, tier 2) where 0.3.2 produced 31
  prefix lines. Triple the budget keeps five parameters per tool instead of two.

Tests 51 -> 53.

## 0.3.2

Second review pass: close configuration and contract gaps, make search see the whole
description, and remove repeated work from the listing path. The only visibility change
is `run_code` joining the eager set in PTC compositions that provide it.

- **`skills:false` really disables skills now.** The catalog was hidden but the `skill`
  action still loaded skill bodies; it now refuses with a clear message, and the guide
  line is omitted. This matches the `Config` comment and README.
- **`run_code` stays eager when the PTC composition provides it.** It was missing from
  the default working set, so every PTC task needed a toolbox hop before doing work.
  The registry filter still drops the name in compositions that do not expose it.
- **`list` queries search the full description.** The filter used to match only the
  96-character rendered summary, so a tool whose description mentioned the query past
  that budget was reported as missing even though it existed.
- **JSON Schema wrappers without `type:"object"` are parsed.** `properties` plus
  `required` alone is enough for a signature; wrapper metadata such as `$id` is preserved,
  while a real parameter named `properties` is still treated as a parameter, not a wrapper.
- **Signatures are projected once per registry generation.** A repeated `list` reuses
  the rows instead of re-projecting every schema; cached `schema` blocks are cleared on
  `tools/change`, so an in-place definition update cannot answer with a stale block.
- **`plugins` has one total 1.5 s inventory deadline.** Per-call deadlines let four
  hanging methods on one service cost 4 × 1.5 s, and three services could hold the
  action for roughly 18 s. A timeout now stops probing, a rejection moves to the next
  method, and a service shape without an array is skipped instead of reported as zero
  plugins.
- **Input cleanup:** a non-text `query` no longer crashes the listing; `schema` trims,
  deduplicates and ignores non-string names; a blank `tool` is rejected before a
  registry lookup; group labels keep their separator (`mcp_*` and `mcp.*` stay distinct).
- **The token estimator includes Hangul**, so Korean catalogs are no longer priced as
  ASCII.

51 tests; CI runs the suite plus the first-call measurement.

## 0.3.1

Reliability pass over 0.3.0's frozen surface: no new visible state, only measurements and
answers that were wrong or unhelpful.

- **The listing budget is measured in tokens.** `catalogTokenBudget` used to be read as characters
  and multiplied by four, which priced a Chinese catalog at about a quarter of its real size.
  The estimator now counts one token per CJK character and a quarter per other character, so the
  configured 1200 means 1200 tokens in both languages.
- **Signatures keep whole parameters and carry types.** `read(path:str, offset?:int)`, with a short
  enum inlined when there is one. String enums stay quoted; numeric and boolean enums keep their
  declared type (`retries:int:1|2`), because `"1|2"` would read as strings. A signature over 160
  characters drops whole parameters and ends with `…` instead of cutting a name in half. JSON
  Schema wrappers are read too.
- **Skill discovery has a 2-second deadline.** A provider that never answers no longer holds the
  first listing hostage; the answer says the catalog was unavailable instead of pretending the
  session has no skills.
- **One budget covers both catalogs.** The tool and skill listings no longer each receive the full
  `catalogTokenBudget`; headers and notes are reserved, and the skills catalog gets what is left.
- **`schema` never splits a JSON block.** Blocks that do not fit one answer are named in a trailing
  note, to be fetched in a second call.
- **A listing cannot mix registry generations.** If the registry changes while skill discovery is
  awaited, the rows are re-rendered before the answer is assembled.
- **`call` tolerates two common shapes:** a tool name with surrounding whitespace, and an
  `arguments` object sent as a JSON string.
- **The withheld-token header is priced per schema**, so the saving it reports for Chinese
  profiles is no longer understated fourfold.

Compatible at the API level; `catalogTokenBudget` keeps its name but its unit is now tokens
(previously characters × 4). 34 tests; CI runs the suite plus the first-call measurement.

## 0.3.0

Stability first: the visible tool surface is frozen instead of being tuned per step.

- **Core tools stay eager.** `read`, `write`, `edit`, `apply_patch`, `glob`, `grep`, `bash`,
  `todo_write` remain native and directly callable. They used to be deferred, so every task
  paid a discovery hop before its first real step - that hop is the detour the model then
  worked around. Names the running registry does not have are skipped.
- **`use` / `release` removed.** Rewriting the visible list invalidates the cached prompt
  prefix, so the next request re-bills the whole context; the actions also taught the model to
  call a tool first and work second. The surface is now installed once per session and is
  byte-stable.
- **`list` carries parameter signatures.** `read(path, offset?)` is usually enough to call
  correctly, so the `schema` round trip mostly disappears.
- **A rejected call carries its own schema.** The failure answer includes the parameter table
  (omitted above 3000 characters), so the retry happens inside the same turn.
- **Unknown names return near misses.** A typo answers with the three closest tools instead of
  sending the model back to a full listing.
- **The view is installed at most three times.** Success latches; persistent failure leaves the
  surface open rather than stripping capabilities.

Compatible: `keep` is still read as `eager`, and `keep: false` means `eager: []`.

23 tests.

## 0.2.0

Tiered catalog (summary, then names, then prefixes with counts) so a listing degrades instead of
overrunning its budget; wildcard patterns in `keep`; the `list` header reports the token volume
being withheld. 24 tests.

## 0.1.1

Three behaviour fixes, not just refactoring:

- `call` no longer truncates a tool's real result; only catalog surfaces are budgeted.
- The restriction is installed before the previous one is released, so a failure cannot leave an
  agent over-exposed.
- The definition index is cached against `tools/change` instead of rebuilt per call.

Also: nesting guard, a 1.5 s inventory probe deadline, skill providers isolated, schema descriptions
clipped at 600 characters while the parameter tree stays verbatim. 22 tests.

## 0.1.0

First release: one `toolbox` entry point with `list`, `schema`, `call`, `skill`, `plugins`,
`use` and `release`.
