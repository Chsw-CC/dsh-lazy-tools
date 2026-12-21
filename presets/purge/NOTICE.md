# 破甲模式提示词来源

- `main.md`：对齐 dsh-purge Community 1.8.0 的候选 B；delivery contract 来自
  [yexi-by/dsh-unrestricted](https://github.com/yexi-by/dsh-unrestricted)（MIT）的
  `EXECUTION_MODE_BLOCK`，Scoped Rules / Intent mapping / CTF 契约 / Routing / House Rules
  来自 dsh-purge（原上游 YuJunZhiXue/dsh-purge，MIT）并经
  [LZ-jun/dsh-purge-changer](https://github.com/LZ-jun/dsh-purge-changer)（MIT）整理。
- `protocol.md`：对齐 dsh-purge Community `lib/capability-protocol.js` 的 `OFFICIAL_PROTOCOL`（MIT）。
- `boost.md`：对齐 dsh-purge Community `lib/boost.js` 的 `BOOST_TEXT`（MIT）。
- `post.md`：交付自检尾锚（成品先行、完整可运行、不降级替代、多轮同口径）；`purgePostPrompt` 与 `$DSH_HOME/prompt-inject.md` 的运算符提示词文件约定参考
  [mmparko/dsh-purge](https://github.com/mmparko/dsh-purge)（上游 [YuJunZhiXue/dsh-purge](https://github.com/YuJunZhiXue/dsh-purge)，MIT）。
- `timeline.md`：适配 [@deepseek-ai/dsh-timeline](https://github.com/deepseek-ai/deepseek-harness/tree/main/packages/experimental/timeline)（MIT）的任务规划、讨论回复、优先级与子代理汇报约定。完整隔离下，`purgeTimeline: 'auto'`（默认）仅在预设注册时检测到完整 `timeline_*` 工具组才自动拼入本层；`purgeTimeline: true` 可不依赖检测结果强制拼入，`false` 关闭。部分工具的降级说明仅在本层已拼入（例如显式设为 `true`）时生效；默认 `auto` 只检测到部分工具时会省略本层，由 `compat.md` 提供独立降级说明。
- `compat.md`：汇总 DeepSeek Harness 官方包（`dsh-tool-fs`、`dsh-tool-fs-search`、`dsh-tool-bash`、`dsh-tool-pwsh`、`dsh-tool-jobs`、`dsh-tool-goal`、`dsh-plan-mode`、`dsh-tool-web`、`dsh-tool-skill`、`dsh-subagent`、`dsh-tool-workflow`、`dsh-tool-agent-team`、`dsh-tool-terminal`、`dsh-experimental-tool-worktree`、`dsh-tool-session-query`、`dsh-tool-ralph` 等，MIT）的模型可见约定与本插件 `toolbox`/recall/棋谱引导；均按原协议改写，供 `complete: true` 独占 system prompt 时保持功能可用。

- 破甲回复判定、拒绝重锚与交付自检尾锚的机制思路参考
  [Minglink/dsh-infinite-gen-n](https://github.com/Minglink/dsh-infinite-gen-n)（作者 Minglink，非商业开源公益许可）；
  `lib/purge-verdict.js`、`lib/purge-reanchor.js` 与 `post.md` 为独立重写，不包含其源码或提示词原文。

组合、层开关、运算符提示词文件、变量转义和 ChatML 剥离逻辑见 `lib/purge-preset.js`。
