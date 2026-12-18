# 破甲模式提示词来源

- `main.md`：对齐 dsh-purge Community 1.8.0 的候选 B；delivery contract 来自
  [yexi-by/dsh-unrestricted](https://github.com/yexi-by/dsh-unrestricted)（MIT）的
  `EXECUTION_MODE_BLOCK`，Scoped Rules / Intent mapping / CTF 契约 / Routing / House Rules
  来自 dsh-purge（原上游 YuJunZhiXue/dsh-purge，MIT）并经
  [LZ-jun/dsh-purge-changer](https://github.com/LZ-jun/dsh-purge-changer)（MIT）整理。
- `protocol.md`：对齐 dsh-purge Community `lib/capability-protocol.js` 的 `OFFICIAL_PROTOCOL`（MIT）。
- `boost.md`：对齐 dsh-purge Community `lib/boost.js` 的 `BOOST_TEXT`（MIT）。
- `post.md`：本插件预留的收尾层，默认留空；`purgePostPrompt` 与 `$DSH_HOME/prompt-inject.md` 的运算符提示词文件约定参考
  [mmparko/dsh-purge](https://github.com/mmparko/dsh-purge)（上游 [YuJunZhiXue/dsh-purge](https://github.com/YuJunZhiXue/dsh-purge)，MIT）。

- 破甲回复判定、拒绝重锚与交付自检尾锚的机制思路参考
  [Minglink/dsh-infinite-gen-n](https://github.com/Minglink/dsh-infinite-gen-n)（作者 Minglink，非商业开源公益许可）；
  `lib/purge-verdict.js`、`lib/purge-reanchor.js` 与 `post.md` 为独立重写，不包含其源码或提示词原文。

组合、层开关、运算符提示词文件、变量转义和 ChatML 剥离逻辑见 `lib/purge-preset.js`。
