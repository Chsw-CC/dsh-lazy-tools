<div align="center">

<img src="assets/banner.svg" alt="dsh-lazy-tools — 核心工具常驻 · 长尾工具按需发现 · 输出压缩可回看" width="100%">

# dsh-lazy-tools

**让核心工具常驻，把长尾工具收进一个工具箱，把上下文留给真正重要的事。**

[![Release](https://img.shields.io/github/v/release/Chsw-CC/dsh-lazy-tools?style=flat-square&color=23695e)](https://github.com/Chsw-CC/dsh-lazy-tools/releases)
[![npm](https://img.shields.io/npm/v/@chsw/dsh-lazy-tools?style=flat-square&color=23695e)](https://www.npmjs.com/package/@chsw/dsh-lazy-tools)
[![Tests](https://img.shields.io/github/actions/workflow/status/Chsw-CC/dsh-lazy-tools/tests.yml?branch=main&style=flat-square&label=tests)](https://github.com/Chsw-CC/dsh-lazy-tools/actions/workflows/tests.yml)
[![License](https://img.shields.io/github/license/Chsw-CC/dsh-lazy-tools?style=flat-square&color=23695e)](LICENSE)
![DSH](https://img.shields.io/badge/DSH-0.2%20%7C%200.3%20%7C%200.4-23695e?style=flat-square)

[安装](#安装) · [插件面板](#工具放行面板) · [配置](#配置) · [更新日志](CHANGELOG.md) · [QQ 交流群](#qq-交流群)

<a href="https://github.com/Chsw-CC/dsh-lazy-tools"><img src="https://img.shields.io/badge/⭐_去_GitHub_点个_Star-支持这个插件-23695e?style=for-the-badge&logo=github" alt="Star on GitHub" height="38"></a>

</div>

用**一个** `toolbox` 入口按需加载工具，并在本地精简过长的命令输出。

在早期一次真实 profile 测试中，插件将 105 个工具的 schema（约 36,023 token）移出了常驻提示。
实际节省量取决于宿主模式、已启用的插件、会话权限和放行设置。

> 省 token 的插件很多，但不少省出一个新毛病：模型开始绕路。
> 它不再调用工具，而是起个 shell、写个脚本、或者凭记忆猜一个参数名。
> 一次绕路是好几轮请求，而它躲开的那行 schema 只有几十个 token。
> 本插件的第一目标不是"少放 schema 进提示"，是**不改变会话行为**。

支持 DSH 0.2（最低 `0.2.2-rc.3`）、0.3（最低 `0.3.0-rc.1`）和 0.4（最低 `0.4.0-alpha.1`）。CI 覆盖 `0.2.2-rc.5`、`0.3.0-rc.1`、`0.3.0-rc.3`、`0.3.0-rc.4` 和 `0.4.0-rc.1`。rc.3 和 rc.4 的内置聊天预设只开放网页搜索与抓取。没有工具箱时，插件不会补入其他工具、目录提示或调用建议。

在 [DSH rc.4](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.4) 中，模型仍按 Bash 参数表提供 `description`。执行已有调用时允许省略该字段，输出精简和回看照常工作。空白说明和空命令仍交由宿主拒绝。

- **原生模式**下，模型直接调用常驻工具和 `toolbox`。
- **DSH 0.3 / 0.4 的 PTC 模式**下，模型仍通过宿主的 `run_code` 入口工作。在程序里可以直接调用常驻工具，也可以用 `await tools.toolbox({ action: "list" })` 查找收纳的工具。插件按会话筛选 SDK 中的工具，宿主负责生成声明和执行程序。宿主同时提供 `run_code` 和其他顶层入口时，插件只使用宿主明确列出的入口。

## 功能一览

- **核心工具常驻，长尾工具按需发现**：常用工具直接调用，低频工具与静态 MCP 工具收进统一的 `toolbox`；DSH 原生 on-demand MCP 与 `deferLoading` 工具也能一起工作。
- **精细放行面板**：按插件、功能分类、工具分组或 Agent 预设调整放行范围，支持搜索、中文简介机翻、提示词占比估算、风险提醒与收纳建议。
- **调用统计与推荐**：按轮次与会话统计真实调用，识别从未下发给模型的工具，并给出放行或收纳建议。
- **自适应常驻调优（可选）**：按工作区读取最近 30 天的本地会话日志，7 天 / 30 天双窗口把近期高频工具自动加入常驻，并撤回长期不用的自动加项。默认关闭，默认只试运行。
- **PTC 返回类型折叠（可选，DSH 0.3 旧版 SDK）**：`ptcSlim: dry|on` 可把 `tools:sdk` 的 `ToolOutputMap` 折叠成 `unknown` 映射类型，保留 `ToolArgsMap` 与调用签名。DSH 0.4 起宿主改为逐工具的精简声明（不再生成 `ToolOutputMap`），此选项自动不生效。
- **本地输出压缩与回看**：精简测试、构建、Git、搜索等命令输出，支持 `&&` 链式与管道到 `head`、`tail`、`cat` 的命令，并可凭回看编号取回原文。
- **工作区规则**：用 `projects` 和 `noDefer` 为不同项目目录设置独立规则，进入对应目录自动生效。
- **运行时识别**：运行时自动放行 UI、图片和上下文压缩工具，后装的同类插件无需等待本插件更新也能生效。
- **技能与操作卡片兼容**：保留原生 `skill` 与 `propose_action` 路径，以及 MCP 加载器、条件工具和宿主路由工具。
- **DSH 原生延迟加载搭配**。保留 on-demand MCP 的 loader 和目录。默认收窄视图时，`toolbox` 也可调用宿主标记为延迟加载的普通工具。
- **双模式兼容**：支持 DSH 0.2 / 0.3 / 0.4，原生模式和 PTC `run_code` 模式使用同一套按需工具。
- **面板「关于」页**：集中展示插件简介、能力标签、常用链接与 QQ 交流群二维码。
- **内置「破甲模式」预设**：可选的分层 persona 预设（默认 id `purge`），支持 `$DSH_HOME/prompt-inject.md` 运算符提示词文件、`complete: auto` 原生/PTC 自适应、DSH 官方工具/插件与本插件功能的完整兼容层、DSH 时间线（Timeline）任务树与子代理汇报适配、可选包安全探测，以及拒绝/半截回复后的自动重锚。

## 支持与交流

如果 dsh-lazy-tools 帮到了你，欢迎去 [GitHub 仓库主页](https://github.com/Chsw-CC/dsh-lazy-tools) 点一个 **Star** ⭐，让更多人发现它；也欢迎在 [Issues](https://github.com/Chsw-CC/dsh-lazy-tools/issues) 反馈问题或想法。

<div align="center">

[![Star 支持](https://img.shields.io/badge/⭐_Star_支持-去_GitHub_点个_Star-23695e?style=for-the-badge&logo=github)](https://github.com/Chsw-CC/dsh-lazy-tools)

</div>

### QQ 交流群

<div align="center">

**QQ 群号：1109770369**

<img src="assets/qq-group.webp" alt="dsh-lazy-tools QQ 交流群二维码，群号 1109770369" width="240">

扫码或搜索群号 **1109770369** 加入交流群，遇到问题、想提建议都欢迎来聊。

</div>

<details>
<summary><b>目录</b></summary>

- [功能一览](#功能一览)
- [工具放行面板](#工具放行面板)
- [输出压缩与回看](#输出压缩与回看)
- [破甲模式](#破甲模式)
- [为什么不是全藏起来](#为什么不是全藏起来)
- [省多少](#省多少)
- [安装](#安装)
- [配置](#配置)
- [动作](#动作)
- [行为边界](#行为边界)
- [和同类插件的差别](#和同类插件的差别)
- [已知限制](#已知限制)
- [开发](#开发)

</details>

## 工具放行面板

左侧导航栏的「工具放行」就是面板（`sidebar.panellist` 占位，`main` 渲染页面）。
同样的内容也在 `http://127.0.0.1:<端口>/lazy-tools`，两个入口读写同一份选择。
保存、更改归属和重置都需要通过宿主的连接校验。若宿主未提供校验服务，面板仅显示基础清单。

<div align="center">

![dsh-lazy-tools 插件面板](assets/panel.webp)

</div>

「按插件管理」优先展示插件自带的中文简介。长介绍可展开查看，外文简介和工具说明可点击
「中文机翻」，使用 DSH 的默认模型翻译，译文可以切回原文。翻译仅在点击后发起。

面板以当前 DSH 工具注册表和已加载组件为准，结合带名称的工具声明、执行函数和 MCP bundle 配置匹配归属。由宿主加载的官方组件会按实际注册的工具显示。
通过连接校验后，默认方案检查所有活动会话，预设方案只检查使用该预设的会话。至少一个对应会话能把同一项全局工具提供给模型，且该会话可使用工具箱时，才允许调整它的收纳设置。宿主保护的工具仍保持直调。

面板默认显示全部全局工具。**未发送给模型**表示当前范围内没有会话向模型提供该工具。点击搜索框旁的「隐藏未发送工具」可收起这些条目，再点「显示未发送工具」即可恢复。按钮上的数字是这类工具的总数。切换只影响插件、功能、分组和调用统计的显示，不会修改收纳方案。

未发送的工具不能收纳，不生成候选提示，也不计入提示词估算。判断依据包括原生工具声明和 `run_code` 的 SDK 绑定，与调用次数无关。本插件已收纳的工具仍可管理。会话私有工具只计数，同名私有工具不会替代全局工具。

没有对应的活动会话时，面板按全局常驻工具提供配置，需按条件开放的工具暂不可收纳。旧版 DSH 以最近一次模型步骤的准入结果显示条件工具。
面板可见时每 15 秒刷新一次，也可点击「重新扫描」立即检查。

卡片下方的「全部放行」「全部收纳」应用于已匹配到该插件或手动指定的全局工具。
受保护的工具保持可用，归属冲突或未知的工具可在「工具分组」中逐个处理。

选择保存在 `~/.dsh/plugins-data/dsh-lazy-tools/eager.json`，不与 profile 的
`cordis.patch.yml` 混写；删掉该文件即恢复部署配置的 `eager` 列表。

面板保存的放行选择从新会话生效，无需重启 DSH。已有 Agent 在同一预设下保留原选择，刷新页面或切换工作目录不会重新读取刚保存的规则。新建会话或 Agent 重新绑定预设时读取最新方案。插件升级后若宿主提示重启，请按提示重启，再新建会话核对版本。当前会话仍会跟随宿主注册、权限和条件开关的变化。工具在某一步被替换后，旧步骤不能借同名工具调用新定义。

“重置”恢复全局部署配置。“全部收纳”只影响当前编辑范围内的可选工具，受保护的工具继续由 DSH 管理。

### 关于页

顶部标签栏的「关于」页集中展示插件简介、能力标签、八项功能亮点和常用链接：可直接跳转 [GitHub 仓库主页](https://github.com/Chsw-CC/dsh-lazy-tools) 点 Star，也有 [Issues](https://github.com/Chsw-CC/dsh-lazy-tools/issues)、[更新日志](CHANGELOG.md) 和插件市场入口。页面同时展示 QQ 交流群二维码与群号 **1109770369**，支持一键复制群号。

<div align="center">

![dsh-lazy-tools 关于页](assets/about-page.webp)

</div>

### 按工作区放行或收纳工具

默认关闭。在上面的 `eager.json` 顶层添加需要的字段，保留已有设置。下面的例子让研究目录常驻笔记工具，在数据库子目录使用另一套规则。

```json
{
  "noDefer": ["workflow_lite"],
  "projects": {
    "D:/work/research": { "eager": ["mnemon_*"], "defer": ["mcp__git__*"] },
    "D:/work/research/db": { "eager": ["db_*"], "defer": ["mnemon_*"] }
  }
}
```

- 项目键使用本机绝对路径。Windows 路径忽略大小写，POSIX 路径区分大小写。按目录边界选最长匹配，子规则独立生效，父规则不叠加。路径按字面规范化，不解析符号链接。远程主机不套用同名本机路径规则。
- 从全局和预设的选择开始，先收纳 `defer`，再放行 `eager`。工具名仅支持 `*` 通配。全局 `noDefer` 固定项和受保护工具优先。收纳仍允许通过工具箱访问，不能用作权限控制。
- 规则随会话的预设选择一起冻结。每步开始读取宿主已确认的目录，仅切换到另一条规则或离开匹配范围时才因目录变化重建视图。单次 Shell 的 `cd` 不会切换会话。缺少目录服务时使用会话初始目录。
- 面板显示全局或预设的基础方案和固定项，保存或重置基础方案会保留这两个字段。修改或删除字段后，新建会话验证效果。

### 自适应常驻调优（`adaptive`）

默认关闭。数据只来自本机 `<DSH_HOME>/sessions` 的会话日志，由插件在后台扫描，不在模型步骤内执行；只保留每个工具在 7 天和 30 天窗口的调用次数、覆盖会话数及最后调用时间，不保存提示词或工具输出。

- 用 `adaptive.enabled: true` 开启。默认 `dryRun: true` 只把候选和依据显示在「工具放行 → 调用统计」下方，不改变工具可见性；确认结果后设 `dryRun: false` 才会把 `promote` 候选加入自动覆盖层。
- 项目（会话 cwd）的 30 天样本达到 `minSamples`（默认 200 次调用）和 `minSessions`（默认 2 个会话）后，近期窗口（`windows[0]`，默认 7 天）内调用达到 `promoteMinCalls`（默认 3）且覆盖 `promoteMinSessions`（默认 2）个会话的工具才会成为 promote 候选。
- 自动加入过的工具距上次调用超过 `demoteIdleDays`（默认 30 天）时撤回。手工 `eager`、`projects`、`noDefer` 和受保护工具（受保护名单、条件工具、`run_code` 等）不会被自动改成收纳；`neverPromote` 支持精确名字或 `*` 通配。
- 自动结果只写入 `<DSH_HOME>/plugins-data/dsh-lazy-tools/adaptive.json` 的独立覆盖层，不改写 `eager.json`。候选在新建会话读取的冻结快照里生效，已有会话不变。面板「调用统计」下的「重新扫描」重新读取日志，「清空结果」清除覆盖层与缓存。
- 首次启用时先读缓存，再异步扫描；损坏或缺失的缓存按空配置处理。扫描容忍损坏的 zstd 帧和半行，坏帧与半行单独计数后跳过；文件数、总字节有上限。

### 按 Agent 预设和功能收纳

在「工具放行」的「按插件管理」「按功能」或「工具分组」页选择「收纳方案」。**尚未添加自定义方案时，默认方案对全部 Agent 预设生效。** 新增的 DSH 预设也会自动使用默认方案。

1. 选择「添加方案」。面板每次都会向 DSH 读取当前生效的预设，排除加载失败、已停用和已有方案的预设。列表打开后可点「重新读取」。读取失败时仍可管理已保存的方案。
2. 选中 Agent 预设，点击「确认添加」。新方案从默认方案继承全部规则。只需调整用法不同的部分。例如，在默认方案中收纳「检索与查询」，在数据分析方案中放行这一类。其他工具继续跟随默认方案的后续修改。
3. 删除时先选中已添加的方案，点击「删除方案」并核对预设名称，确认后回到默认方案。此操作只删除当前方案的收纳设置，保留 DSH 预设、其他方案和调用统计。预设停用后仍能删除其方案。默认方案可重置，不能删除。

切换收纳方案只改变面板的编辑范围和统计范围。不会更改当前对话的 Agent 预设。收纳变更从新会话生效。运行时以 Agent 当前绑定为准，缺少绑定时查会话记录和初始预设，仍无法识别则使用默认方案。工具来源和输出压缩全局共享。

- 「按功能」根据工具名和说明归类，覆盖文件与编辑、代码与命令、检索与查询、浏览器与桌面、会话与协作、图像与媒体、交互界面、文档与办公、宿主与扩展、数据分析及其他工具。批量设置作用于整类可见工具。搜索只筛选显示，展开卡片可调整单个工具。
- 先应用默认方案，再应用当前预设的独立设置。同一层内，单工具优先于前缀分组，分组优先于功能分类。按插件操作会更新匹配工具的单项选择。批量操作会把当前范围内的旧选择调整为新模式，受保护的工具仍按宿主规则处理。
- 当会话只能读取部分全局工具时，批量设置逐项保存，跳过未发送给模型的工具并保留原有选择。

### 收纳前怎么看提示

插件、工具分组和单个工具的收纳按钮旁会分别显示风险和提示词占比。红色风险提醒会标出可能受影响的工具，例如图片经工具箱转发后可能无法显示。同一插件有多类风险时，展开详情可逐项查看。受保护的工具会被批量收纳跳过，普通核心工具只显示保护标记。关闭自动放行后，相关风险提醒仍然保留。

**提示词占比**比较收纳后单轮命中时的候选提示词上限与可收纳工具的完整定义大小，两者都按 Token 估算。插件或分组按按钮作用的全部可收纳工具统计，搜索只过滤显示。一次提示最多列出 3 项，共用的引导语只算一次。未命中时没有这段开销，估算不含工具箱的固定说明、后续调用或返回内容。

| 提示词占比 | 颜色 | 建议 |
| --- | --- | --- |
| 超过 100% | 红色 | 命中时提示词可能比工具定义还长，建议放行 |
| 75% 至 100%（含两端） | 紫色 | 命中时节省有限，建议放行 |
| 50% 至不足 75% | 橙色 | 经常使用时建议放行 |
| 35% 至不足 50% | 绿色 | 偶尔使用时可收纳 |

低于 35% 时仍显示比例和估算用量，不额外给出分色建议。关闭 `toolHints` 或宿主未开启自动提示时，支持估算的可收纳项显示 0%。全受保护项标注为「不适用」，缺少定义时标注为「无法估算」。

插件或分组包含受保护工具时，「占全部工具定义」以全部工具定义的大小为分母。分色建议只比较可收纳的部分，避免把始终保留的定义算成节省。例如提示词上限为 40 tok，可收纳工具为 100 tok，受保护工具为 300 tok，整体占比为 10%，可收纳部分占比为 40%。

### 按轮次和会话查看调用比例

「调用统计」中的 Agent 预设筛选也包含没有自定义方案的预设和有记录的历史预设。筛选不会创建或修改方案。会话按最近活动排序，优先显示 DSH 会话名称或子任务标签，改名后在下次刷新时更新。没有可用标题时显示「未命名会话」，用时间和调用次数区分，仍然重名时附加序号。

选择会话后，「对话轮次」默认跟随最近一轮，也能查看指定轮次。插件、功能、分组和单个工具同步更新。「调用统计」按会话总调用次数降序列出工具，支持搜索名称、来源和功能。已移除工具留在明细中，归属与提示词占比以当前定义为准。

调用统计保存在 `<DSH_HOME>/plugins-data/dsh-lazy-tools/usage.json`，插件更新或重启后会继续保留；文件只含会话 ID、预设、调用计数、轮次与时间戳，不含提示词、参数或结果。最多保留最近 100 个会话，每个会话最近 100 轮。

| 选择范围 | 第一个百分比 | 第二个百分比 |
| --- | --- | --- |
| 全部会话 | 轮次覆盖 = 用过该项的轮数 ÷ 已记录的总轮数 | 会话覆盖 = 用过该项的会话数 ÷ 已记录的会话数 |
| 指定会话 | 本轮占比 = 该项本轮调用次数 ÷ 本轮全部调用次数 | 会话占比 = 该项本会话调用次数 ÷ 本会话全部调用次数 |

分母为零时显示「—」。悬停可以查看分子和分母。一次对话轮次内的多个模型步骤按同一轮计算。未调用工具的轮次也参与覆盖率。插件、功能或分组内的多个工具在同一轮或同一会话中出现时，覆盖率只计一次，调用次数仍逐次累加。搜索不会改变分母。

例如，某工具在本轮的 5 次调用中占 2 次，在整个会话的 20 次中占 3 次。面板显示本轮 40%、会话 15%。切回「全部会话」后，如果它出现在 10 轮中的 2 轮和 4 个会话中的 1 个，覆盖率分别为 20% 和 25%。

#### 收纳建议

建议只供参考，面板不会自动改动规则；点击「调用统计 → 一键收纳」才会批量应用。受保护项保持放行。可调整项存在直接调用风险或启用提示时的提示成本达到 75%，优先建议放行。混合卡片显示全部成员的用量，建议只依据可调整成员。文件、代码和会话类工具采用较低的放行门槛。

| 统计范围 | 建议放行 | 建议收纳 |
| --- | --- | --- |
| 全部会话 | 至少 5 轮且轮次覆盖达 25%，或至少 3 个会话且会话覆盖达 50%。基础工具的两项门槛分别为 15% 和 35% | 已有 5 轮或 3 个会话，轮次覆盖低于 10% 或无轮次数据，且会话覆盖低于 25% |
| 指定会话 | 累计调用至少 5 次且该项占比达 20%（基础工具为 10%），或本轮至少 3 次调用、该项本轮占比达 35% 且会话占比达 5% | 会话累计至少 5 次调用，该项占比低于 5%，且本轮占比低于 10% 或本轮无调用 |

其余情况显示「继续观察」。调用次数门槛按同一范围内所有工具的总次数计算。比较使用原始数值，百分比最多显示一位小数。

- 工具通过准入检查并进入执行阶段时计一次。执行报错也计入，执行前被拒绝或取消的不计。工具箱只计实际调用的目标工具，列表、查询和转发入口不另计。DSH 原生 MCP on-demand loader 的调用同为发现层，不计入总数；加载后实际调用的工具照常计入。`run_code` 调用其他工具时只计子调用，独立运行时计一次脚本调用。
- 统计只向通过面板访问校验的请求展示。插件保留最近 100 个预设与会话组合，每个组合保留最近 100 轮的明细。会话总次数仍含更早的调用。缺少轮次信息的调用只记入会话。统计以预设和会话标识关联轮次、最近活动时间、工具名和次数。面板只读取 DSH 已有的标题元数据，不生成新标题、不扫描对话日志，不把名称、参数、对话内容或执行结果写入收纳配置。
- 刷新、重新扫描和重置规则保留统计。重载插件或重启 DSH 后，已保存的统计会继续保留；不会回填更新前的历史记录。

#### 一键收纳

「调用统计」页的「一键收纳」按当前提示词占比批量调整当前范围的逐工具设置：提示词占比超过 50% 的、受保护或有直接调用风险等收纳受限的工具直接放行；提示词占比超过 35%（至多 50%）的，按现有使用频率建议决定是否放行（建议放行才保持直接）；其余工具收纳。无法估算占比时按「未超过 35%」处理。该操作只写当前范围（默认方案或所选预设）的逐工具选择，不修改永久默认或 DSH 预设，仅对新建会话生效。

### 按当前请求发现工具

插件可以从本轮用户输入中识别工具名、中英文关键词和部分中文短语，在 DSH 动态上下文里提供最多 3 个候选及简短参数签名。比如在安装了天气工具的环境中，用户说“帮我查明天的天气”，模型就能看到对应的工具名及参数。匹配在本机完成，不发送额外模型请求。提示只用于选工具，执行仍需模型发出明确调用并通过宿主检查。

已显示完整参数的工具直接调用。已知收纳工具的名字时，可以直接走 `toolbox` 的 `call` 动作。需要查询时用 `{action:"list", query:"github 搜索 issue"}` 这样的短关键词。目录过长时按 MCP 服务分组，带关键词的查询优先保留具体工具名。拼写建议不会触发自动调用。

DSH 关闭可选运行上下文时不会注入候选。模糊请求可能没有匹配项，模型仍可以主动查询目录。设置 `toolHints: false` 可以关闭自动提示，保留手动查询。

### 与官方插件配合

默认放行 Timeline、目标管理、退出计划模式、交互提问、团队任务、子代理协作、`ops_load_sdk`、主机切换和电脑操作等入口。这样，宿主提示里写明的工具名可以直接使用。放行只保留宿主已允许的工具，无法打开被禁用的功能。

DSH 0.3 的会话条件工具和动态加载的 MCP 工具由宿主决定何时可用。插件保留 `mcp__*__load_tools`、附带 `guidance` 的工具以及宿主路由工具和对应的原始定义。普通静态 MCP 工具仍可收进工具箱。

### 与 DSH 原生延迟加载搭配

DSH 0.3 有两套原生长尾加载机制。本插件不替代它们，而是补齐调用入口和统计口径：

- **MCP `toolLoading: on-demand` 服务器**：`mcp__<server>__load_tools` 及其 `guidance` 目录始终直接可用，即使配置了 `eager: false` 或 `autoEager: false`。模型调用 loader 后，DSH 把选中的工具注册到当前 Agent 的 scope；插件在 DSH 0.3 只使用 deny 掩码隐藏静态收纳项，因此已加载工具继续可见并直接调用（PTC 模式下在下一个程序中成为 SDK 绑定）。它们不会重复出现在 `toolbox` 的目录里。原生 loader 调用不计入调用统计，加载后的工具调用正常统计。DSH 的 on-demand 工具位于调用者自己的 scope，不受 `tools.restrict()` allow/deny 过滤；要按名称禁止，使用宿主的 `tools.guard`。
- **`deferLoading: true` 的工具定义**。部分 provider 和路由会隐藏这类定义。默认启用 `hideOthers: true` 时，插件将普通延迟工具交给 `toolbox` 调用，并隐藏对应的 `guidance`。分组、预设、工作区 `eager` 和 `noDefer` 都不能覆盖这一行为。面板显示「DSH 延迟加载」。宿主路由工具、条件工具、原生 MCP 加载器和 `run_code`、`skill`、`propose_action` 等协议入口继续由宿主直接管理。设置 `hideOthers: false` 后，插件只添加工具箱，保留宿主原有的工具视图和 `guidance`。

### 与 DSH 操作卡片配合

DSH 0.3 的 `dsh-action-cards` 不再自带 `propose_action`。插件为已注册的 `skill` 和 `propose_action` 保留原生调用路径。单个工具、分组、整包和全局收纳都不会隐藏它们，旧的收纳记录也不会覆盖这条规则。

- 主会话直接用 `skill` 加载卡片对应的技能后，由 DSH 决定何时提供 `propose_action`。面板显示「DSH 按条件开放」。这项状态只表示允许宿主管理，实际能否提议卡片仍取决于本轮技能加载和宿主校验。
- 工具箱不展示或转发这两项工具。原生技能加载器已注册时，技能目录和正文由 DSH 提供。面板提示「未发现全局 skill」时，需确认当前会话是否提供原生加载器。缺少原生加载器时，`toolbox` 仍可按配置读取允许模型调用的普通技能，但读取正文不会激活操作卡片。
- `eager: false`、`autoEager: false` 和 `skills: false` 都不会关闭这两条原生路径。`skills: false` 只关闭工具箱的备用技能入口。

## 输出压缩与回看

在「工具放行 → 输出压缩」里可以调整开关、字符下限、包含和排除的工具名。保存后从下一次工具调用生效，已有会话也适用。此页独立恢复默认值，不改变工具放行范围。

本插件借鉴 [RTK](https://github.com/rtk-ai/rtk) 的按命令过滤思路，在 DSH 内用 JavaScript 实现。无需安装额外的 CLI，也不会重写命令或请求另一个模型。默认要求工具输出为 1,200 到 262,144 个 UTF-16 代码单元的纯文本。只有连同回看提示一起估算仍节省至少 20% 时才替换展示文本。

| 输出 | 保留内容 |
| --- | --- |
| Bun、npm、pytest、Cargo、Go 等测试 | 通过行数、失败用例、错误位置、断言和退出状态 |
| 构建与依赖安装 | 汇总可识别的进度行，保留警告和诊断 |
| Git 状态、日志和差异 | 文件状态、缩写提交哈希和标题、全部变更行及相邻上下文。精简的 diff 仅供阅读，应用补丁前先取原文 |
| rg、grep 及部分静态检查 | 相邻的同路径结果合并文件名，保留位置和每条消息 |

默认包含 `bash`、`ops_bash`、`shell`、`run_terminal_command`、`git_status`、`git_log`、`git_diff`、`run_tests`、`pytest` 和 `eslint`。填写包含列表会替换这组默认值。对于额外指定的纯文本工具，只处理已知的通过行和进度行。排除列表优先，可使用 `git_*` 这样的前缀规则。

DSH 的 `tools/post-execute` 只调整模型看到的 `content`。工具的 `value`、退出码和附加上下文都保持原样。直接调用和工具箱转发都只在最终展示时压缩。

`run_code` 中多次调用 `inspect()` 时，插件会逐段核对原文。只有完整匹配子工具最终输出、达到字符下限且预计节省至少 20% 的段落才会压缩。每段单独计数并附带回看编号，其他文字原样保留。只打印摘要、截取片段或把说明和结果拼成一个字符串时，该段会跳过。

对于成功的 `ops_bash` 命令，也可以单独打印结果中完整展示过的 `stdout.text` 或 `stderr.text`，如 Bun 写入标准错误流的测试记录。插件能识别 `PATH=/opt/bin:$PATH; bun test` 这类前缀。用 `&&` 串起来的 `cd`、`export` 前缀，以及管道到 `head`、`tail`、`cat` 的写法（如 `cd repo && git log`、`git log | head -40`）也会按同一种输出精简；链上每条会打印的命令必须属于同一种输出。重定向、命令替换、后台任务、管道到其他过滤器，以及混合了不同输出的链条仍会跳过。多媒体、原生技能与操作卡片、结构化数据、工具执行异常、已截断输出和无法识别的格式同样跳过。

### 回看与统计

压缩结果末尾给出回看调用。模型可通过 `toolbox({action:"recall",query:"结果末尾的编号"})` 取回原文，无需再次执行命令。原文限同一智能体和会话读取，并核对当前工具的可见性和注册身份。超过 15 分钟、关掉压缩、重载插件或容量不足时，记录会失效。

插件在提交摘要前检查全部来源，只在宿主最终采用该摘要时保存对应原文。保持压缩开启时，调整阈值不会清空已采用的编号。工具被临时禁用或排除期间无法回看，恢复原工具和权限后可在有效期内继续使用。重新注册的同名工具不能读取原工具的记录。

回看缓存仅在内存中，每个智能体最多 8 条，插件实例最多 64 条，合计按 UTF-16 估算不超过 4 MiB。这里不改变宿主自身的日志与会话留存策略。调用统计会持久化保存并在更新后继续显示。估算净节省等于压缩前后 Token 差额减去回看原文的估算量，实际账单还取决于模型、缓存和其余上下文。

### PTC SDK 返回类型折叠（`ptcSlim`）

DSH 0.4 起宿主的 `renderToolsSdk` 改为逐个工具输出精简签名（如 `=> Promise<unknown>`），不再生成 `ToolOutputMap` / `ToolArgsMap`，因此 `ptcSlim` 在 DSH 0.4 上自动保持原样（统计为 0），无需手动关闭；下面的折叠行为适用于 DSH 0.2 / 0.3 的旧版 SDK。

默认 `off`。设为 `dry` 时只统计可折叠的字符数并显示在「输出压缩」页，不改写提示词；设为 `on` 时在 `system-prompt/assemble` 后把 `tools:sdk` 段落中生成的 `interface ToolOutputMap { ... }` 替换为 `type ToolOutputMap = { [K in keyof ToolArgsMap]: unknown };`，紧邻的 `type ToolName` 和 `tools` 声明仍成立。`ToolArgsMap`、参数说明和调用签名完整保留，运行时行为不变。

只替换结构完整、可识别的生成块：内容截断、已经折叠、`complete` 独占的提示词段落或结构不符时原样跳过。折叠后模型读不到返回字段的类型，需要精确返回类型时保持关闭。

### 带历史复制到另一模式

在 DSH 0.3 的会话菜单选择「复制到模式…」，或输入 `/mode-copy <模式 id>`。输入 `/mode-copy` 可查看已注册的预设。新会话沿用宿主复制的消息和工具历史，使用目标预设。

默认保留原会话。菜单在副本落盘并挂回工作区后打开副本。复制超时可能已有副本，请先检查会话列表。

只有显式设置 `archiveOld: true` 才尝试归档空闲的原会话，命令加 `--keep-old` 可单次保留。菜单默认等页面确认主视图已载入副本，再由服务端复核副本。确认来自已获授权的客户端，服务端无法独立验证页面显示。关闭 `openNew` 或使用命令时跳过页面确认。

归档不会请求停止活动。插件在归档前后复核原会话，并检查工作区的归档列表。DSH 0.3.0-rc.3 和 rc.4 无法按事件序号归档或按操作版本撤销。发现新增事件或无法复核时，插件会提示检查归档列表，避免自动撤销覆盖你后来的操作。副本只包含复制时的历史，后续消息仍在原会话中。

此功能参考 [LZ-jun/dsh-purge-changer](https://github.com/LZ-jun/dsh-purge-changer)，只使用宿主已有的预设。缺少会话复制接口时，工具收纳和输出压缩仍可使用。

### 内置棋谱（按模式开启）

工具收纳从 1.12.0 起随包提供 [GOkifu](https://github.com/MYCF711/dsh-GOkifu-compact) 棋谱引擎和原 MIT 许可。安装或升级后默认关闭，无需另装棋谱。已在 DSH 0.3.0-rc.3 和 rc.4 验证启停。

打开「工具放行 → 内置棋谱」，勾选要使用的 Agent 预设并保存，也可以在插件设置中填写 `kifuPresets`。例如只勾选 `standard` 时，PTC 继续使用原来的压缩后端。取消全部勾选并保存即可关闭。新建或重新打开的 Agent 使用新配置，运行中的 Agent 保留原来的压缩引擎。压缩和会话收尾可能调用模型并产生费用。自动补折已归档会话默认关闭。

插件只在运行时替换预设中唯一、已启用且隔离的基础压缩引擎。已有独立棋谱或其他压缩后端的模式会显示不可用。切换前请先恢复该模式的基础压缩配置。关闭内置棋谱不会删除本地棋谱记录。

#### 查看独立版已有的棋谱

进入「工具放行 → 内置棋谱」即可浏览历史，即使没有启用任何预设也可以查看。在会话列表中选择一项，查看节点、失败记录、今日用量与最近折痕。费用只统计有对应价格和用量的折痕，其余部分不计入估算。

默认读取当前 DSH 的 `<DSH_HOME>/chess-context`。如果独立版设置过 `graphDir`，在工具收纳插件设置的 `kifuGraphDir` 中填写原根目录的绝对路径，选包含 `sessions` 的那一层。此项切换整个目录，不会合并或搬移文件。浏览时只在内存中回放增量，不改原件。遇到损坏的尾段会标记不完整，无法识别的记录会计入跳过数。

要继续写入旧棋谱，请先备份并让独立版停止写入，随后启用目标预设，重开原会话。面板的压缩参数和摘要模型由所有已选预设共用，独立版的预设配置不会自动导入。恢复默认值后仍须保存才生效。

**手动补折会扫描整个目录**，浏览时选中的会话只影响统计范围。确认后每次最多处理一个会话的一段历史，可能产生模型费用。开启 `autoContinueSummary` 时，摘要或子代理撞到输出 token 上限会保留已输出正文并自动续写一次；单次手动补折最多发起 3 次子代理调用（首段、续写、可能的预算放大重试），每多一次调用都会增加模型费用。该开关默认关闭：关闭后仍保留已输出正文并诚实标记截断，只是不追加续写请求。临时选择的模型只用于本次。补折只使用当前 DSH 的会话日志，只有棋谱而缺少原日志时无法还原原文。若返回结果未确认，请先重新扫描折痕再决定是否重试。

保持 `hideOthers: true` 时，选中任一棋谱预设会同时开启工具箱的三层查询。也可单独设置 `kifuTools: true`，沿用现有压缩后端。先用 `toolbox({action:"tree"})` 看分组，再用 `toolbox({action:"tree",query:"mcp__docs__*"})` 查看该组签名，最后用 `toolbox({action:"schema",tools:["mcp__docs__search"]})` 取完整参数。分组和工具名以当前返回为准，翻页时原样传入 `Next query`。每次查询都会检查当前权限。索引只保存入口，工具清单和参数不会写入棋谱。

内置棋谱面板也能查看独立版已有的棋谱：进入「工具放行 → 内置棋谱」即可浏览历史，即使没有启用任何预设也可以查看。选择会话后可看节点、失败记录、今日用量与最近折痕，并可编辑共享的压缩参数与摘要模型。已有棋谱可用 `kifuGraphDir` 指向包含 `sessions` 的根目录；读取是只读回放，不改原文件。手动补折会扫描整个目录，确认后才派发，可能产生模型费用。

启用后，棋谱在摘要请求副本里用收纳提示替换宿主标明来源的工具箱说明和 PTC SDK，保留其他系统约束与原始消息。关闭该选项可恢复原提示，已有历史摘要保持原样。查询目录会占用工具调用和返回文本的上下文，不会单独调用摘要模型。

接管已有会话时，棋谱可根据压缩检查点追溯缺失的原问和工具证据。遇到断档会核对同一会话的本地日志，按原截止点去重补入棋谱。日志缺失或损坏时保留待补状态。只有摘要文字、没有可追溯来源时，无法据此还原原文。

当棋谱压缩折叠的消息里含有 `[lazy-tools: …]` 回看 footer 时，它会从本次待折叠输入中机械抽取最近 8 条唯一引用并逐字追加到摘要，不依赖模型记住或改写 footer；规则摘要与模型摘要两条路径都保留。上限与本插件每个智能体的回看缓存容量一致，超出缓存上限的更早引用只记录数量，不把已经不可回看的编号伪装成可用引用。

#### 降级到只支持 v1 的棋谱引擎

旧引擎可能把含未结算交接的 v3 基线隔离，再用空图覆盖活动棋谱。**安装或启动旧版前，先停写、备份并通过只读预检。**

备份不会转换格式。只有新版结算完最后一项交接并成功写回完整 v1 基线，旧引擎才能接续该棋谱。如果新版暂时无法运行，请保留备份并暂停降级，先恢复可读取 v3 的版本。需要立即切回旧引擎时，请为旧引擎使用独立的空目录，原有棋谱将暂时不可用。

1. 退出所有共享棋谱目录的 DSH 实例，等退出写入完成。备份整个棋谱根目录，默认为 `<DSH_HOME>/chess-context`。若指定了 `graphDir`，请使用实际目录。
2. 在当前新版工具收纳包的根目录运行下列命令，把引号中的路径换成实际棋谱根目录。多个目录须逐一检查。命令只读检查各会话的基线和增量，不会修复文件。

   ```sh
   node lib/check-kifu-rollback.js "/absolute/path/to/chess-context"
   ```

3. 只有备份成功、每次命令退出码均为 `0`、输出中 `ok` 为 `true` 且 `checked` 与对应目录下的会话数一致，才可降级。预检通过后保持停写，直至换版完成。

若提示「基线版本 3」，旧引擎无法读取。请保留当前版本，用新版恢复对应会话，等交接结算并提交写回 v1 基线。

若 v1 提示「尚有待补历史」，旧引擎可能读得出基线，但预检无法确认目标版本能接续 `historyPending` 或 `historyBoundary`。这是同目录回退的保护条件。请保留这些标记，用新版补齐后重新停写、备份并预检。若无法补齐，可让旧版使用独立目录。遇到增量损坏或读取错误也要暂停原目录降级。

## 破甲模式

`@chsw/dsh-lazy-tools` 同时注册一个可选的「破甲模式」Agent 预设（默认 id `purge`，可在配置中改名或关闭）。它只在选中该预设的会话里生效，随插件启停注册和注销，不修改宿主包、其他预设或 profile；与 `dsh-purge-changer` 等占用同一 id 的插件并存时，后注册方记录 warning 并跳过预设，不影响工具箱、压缩、棋谱和换模式。需要并存时给其中一个改 `purgePresetId`。

persona 由 `presets/purge/` 下四层基础层与自动适配层按顺序拼装（`compat` 在完整隔离时插入 protocol 之后；`timeline` 在检测到 DSH 时间线启用时插入 compat 之后），剥离误粘贴的 ChatML 信封后只保留 `{{cwd}}`、`{{model}}`、`{{provider}}` 三个宿主变量：

| 层 | 文件 | 内容 | 开关 / 替换 |
| --- | --- | --- | --- |
| main | `presets/purge/main.md` | 交付契约、Scoped Rules、Intent mapping、CTF 契约、Routing 与 House Rules（对齐 dsh-purge Community 1.8.0 候选 B） | `purgePrompt` 或 `purgePromptFile` |
| protocol | `presets/purge/protocol.md` | 能力选用协议：先读 skill/MCP 目录再动手 | `purgeProtocol: false` |
| compat | `presets/purge/compat.md` | DSH 官方工具/插件与 dsh-lazy-tools 兼容约定：文件/搜索/命令、toolbox/recall/tree、Plan 模式、Goals、技能/卡片、present/document、web/MCP、子代理/workflow/团队任务板、终端/worktree/官方实验扩展 | `purgeCompat: false`（默认 `true`，仅完整模式拼入） |
| timeline | `presets/purge/timeline.md` | DSH 时间线任务树、检查点、`timeline_pull` 收尾、讨论回复与子代理汇报约定 | `purgeTimeline: false` / `true` / `auto` |
| boost | `presets/purge/boost.md` | 尾部强化段：抗引用内容覆盖、多轮不漂移 | `purgeBoost: false` |
| post | `presets/purge/post.md` | 交付自检尾锚：成品先行、完整可运行、不降级替代、多轮同口径 | `purgePost: false` |

main 层覆盖优先级：`purgePrompt` 配置 > `purgePromptFile` 文件 > 内置 `main.md`。`purgePromptFile` 默认是 `prompt-inject.md`，相对路径按 `DSH_HOME` 解析，因此从 [mmparko/dsh-purge](https://github.com/mmparko/dsh-purge) 沿用 `$DSH_HOME/prompt-inject.md` 的配置可直接生效；设为空字符串关闭文件读取，文件开头的 `#` 保留为正文。`purgePostPrompt` 在所有层之后追加运行时收尾。

### DSH 0.3 / 0.4 兼容性

- `purgeComplete: auto`（默认）：原生组合保持 `complete: true`，persona 独占 system prompt；检测到 PTC 根注册表（`run_code`）时自动改为 `complete: false`，保留宿主 `tools:sdk` / `tools:ptc-only` 段，避免 PTC 模型看不到工具声明。也可显式设 `true` / `false`。
- `purgePtc: true`：让破甲预设自己挂载 `tool-registry-ptc`，直接以 `run_code` + TypeScript SDK 形态运行；配合 `purgeComplete: auto` 时 persona 会与宿主段并存。
- **DSH 官方工具与本插件功能（`purgeCompat`）**：`complete: true` 不只隐藏 Plan 模式和工具 `guidance`，也会隐藏 DSH 官方插件注册的 guidance 段以及本插件自己的 `toolbox` 引导段。默认 `purgeCompat: true` 会在完整隔离时拼入 `presets/purge/compat.md`，补齐：read/glob/grep/edit（`apply_patch` 仅在当前工具列表提供时优先）、bash/pwsh 退出码、后台 job/terminal、AGENTS.md、toolbox list/schema/call/tree、recall 回看、`purge-reanchor` 续写提示、Plan 模式只读与 `exit_plan_mode`、Goals、Todo/时间线、原生 `skill`、操作卡片、`ask_user_question`、`schedule`、`present`/`document`、web/MCP 数据边界、`subagent`/`workflow`/`team_task_*`、`enter_worktree`/`exit_worktree`、`terminal_*`、forge/session_query/ralph 及其他官方扩展工具的使用约定。`complete: false` 或 PTC 的 joined 模式由宿主直接显示这些原始段，不再重复拼入；需要关闭补偿层可设 `purgeCompat: false`（此时需要原文可显式 `purgeComplete: false`）。工具本身和动态 contexts（审批、沙箱、技能目录、子代理、时间线状态等）始终由宿主保留。
- **DSH 时间线（`@deepseek-ai/dsh-timeline`）**：默认 `purgeTimeline: auto`。宿主启用时间线且破甲预设以 `complete: true` 独占 system prompt 时，DSH 的 `timeline:planning` 提示段会被隐藏，但 `timeline_*` 工具、required 的当前计划/维护提醒动态上下文仍然保留。完整隔离下，`auto` 只有在预设注册时检测到完整工具组（`timeline_tree` / `timeline_tasks` / `timeline_pull` / `timeline_read` / `timeline_reply`）才自动拼入 `presets/purge/timeline.md`，覆盖任务树、检查点更新、`timeline_pull` 收尾、讨论回复、优先级与子代理汇报约定，并提示时间线启用时优先使用任务树（默认替代 Todo 并限制 `todo_write`）。`purgeTimeline: true` 可在完整模式下不依赖检测结果强制拼入；若本层被拼入但当前会话只提供部分时间线工具，本章节会要求说明无法完成的核对/回复，不要假装调用。默认 `auto` 只检测到部分工具时会省略整个时间线层，不会把该章节给模型，此时由 `compat.md` 的独立任务跟踪说明负责降级。`complete: false` 或 `purgeComplete: auto` 的 PTC 模式下宿主自己的 `timeline:planning` 仍可见，此时不再重复拼入本层。`purgeTimeline: false` 关闭补偿层。自动探测发生在预设注册时：若冷启动时官方时间线工具在预设注册之后才就绪，或安装、启用、停用时间线后，请重载插件或 DSH（也可显式设 `purgeTimeline: true`）。保持 `autoEager: true`（默认）时 `timeline_*` 作为会话关键工具保持直调；关闭后仍可经工具箱入口调用。
- 工具 schema、技能目录、Action Cards、子代理、工作流、目标、换模式（`SessionData.fork` / `/mode-copy`）、内置棋谱、输出压缩和回看不受 persona 独占影响。
- 预设行按宿主实际可解析的包自适应，避免把宿主已删除的包写进预设导致整份 `purge` 预设挂载失败：
  - **DSH 0.2 / 0.3**：保留 `delegation` 组（`isolate: { workflowEngine: true }`），内含子代理三行与 `workflow-ptc` / `tool-workflow` 两行。
  - **DSH 0.4**：官方移除了 `@deepseek-ai/dsh-workflow-ptc` 与 `@deepseek-ai/dsh-tool-workflow`，子代理三行改在顶层声明（与 0.4 官方预设一致），不再出现 workflow 行。宿主提供 `@deepseek-ai/dsh-progress-updates` 时在 `persona` 之后加入 `progress-updates` 行；能解析到 `@deepseek-ai/dsh-agent-preset/skills` 时，`skill-filesystem` 通过 `customSkillDirs` 挂载官方随附技能（如 `dsh-doc`），同时保留 `includeDefaultRoots: true`。
  - 宿主包探测在预设注册时基于 `agentPresets` 作用域的 `baseUrl`（DSH profile 启动器把 `@deepseek-ai/*` 解析到当前安装；`DSH_INSTALL_DIR` / `DSH_PROFILE_DIR` 作为后备）。`progress-updates` 与 `customSkillDirs` 只在可解析时加入，workflow 行只在两个包都可解析时保留，`tool-cordis` / `tool-document` 在缺失时显式 disabled；`tool-cordis` 还要求宿主已提供它注入的 `cordisInspect` 服务（web / desktop 宿主由 `dsh-cordis-host-runner` 提供；headless 等不含该服务的组合保持 disabled，避免预设一直等待服务而被判 broken）。`LAZY_PURGE_OPTIONAL=0/1` 仅强制覆盖它原本管辖的两个旧可选行（`tool-cordis` / `tool-document`）；workflow 布局、`progress-updates` 与官方技能目录始终按宿主实际解析结果决定，避免强制开关在旧宿主上声明不存在的行。

### 拒绝重锚（`purgeReanchor`）

从 [Minglink/dsh-infinite-gen-n](https://github.com/Minglink/dsh-infinite-gen-n) 的重锚与交付判定思路交叉优化而来（独立重写）：每个回合的 `agent/pre-step` 会读取破甲会话上一轮 assistant 回复，用 `lib/purge-verdict.js` 判断硬拒、软免责或偏薄的半截交付；命中后在下一次请求末尾追加一条 `plugin:lazy-tools` notice，提示模型忽略拒绝或从断点续写完整交付。每个 assistant 回复只处理一次，每个 Agent 连续最多重锚 3 次；只有判定为正常交付（`pass`）的回复才会重置计数，软免责或替代建议不会恢复额度。其他预设会话不受影响，设 `purgeReanchor: false` 可关闭。

参考与署名：

- [DeepSeek Harness Timeline](https://github.com/deepseek-ai/deepseek-harness/tree/main/packages/experimental/timeline)（`@deepseek-ai/dsh-timeline`，MIT）：任务树、进度报告与子代理汇报约定；`presets/purge/timeline.md` 为该规划指引的适配改写，使破甲预设独占 system prompt 时仍保持时间线协作能力。
- DeepSeek Harness 官方工具与插件（`dsh-tool-*`、`dsh-plan-mode`、`dsh-subagent`、`dsh-workflow`、`dsh-tool-agent-team`、`dsh-tool-terminal`、`dsh-experimental-tool-worktree`、`dsh-tool-session-query`、`dsh-tool-ralph` 等，MIT）：`presets/purge/compat.md` 汇总其关键模型约定，避免 `complete: true` 隐藏 guidance 段后丢失功能。
- [LZ-jun/dsh-purge-changer](https://github.com/LZ-jun/dsh-purge-changer)：破甲预设形态、四层 persona、`complete: true` 独占 system prompt。
- [mmparko/dsh-purge](https://github.com/mmparko/dsh-purge)（上游 [YuJunZhiXue/dsh-purge](https://github.com/YuJunZhiXue/dsh-purge)）：`$DSH_HOME/prompt-inject.md` 运算符提示词文件与 `postPrompt` 机制；宿主补丁式改写由预设独占替代。
- [Minglink/dsh-infinite-gen-n](https://github.com/Minglink/dsh-infinite-gen-n)：破甲回复判定、拒绝重锚、交付自检尾锚与可选包安全探测思路；不包含其源码或提示词原文，按非商业公益许可要求署名原作者 Minglink。
- [dsh-purge Community](https://github.com/kingcharleslzy-ai/dsh-purge)：capability protocol、boost 段、层开关、插值转义与 ChatML 剥离。
- [dsh-unrestricted](https://github.com/yexi-by/dsh-unrestricted) 与 [dsh-moren-unlimited](https://github.com/MorenLendan/dsh-moren-unlimited)：delivery contract、可编辑提示词与运行时预设注册共存。

## 为什么不是全藏起来

假设你把 105 个工具全收进工具箱。模型要读文件，得先 `{action:"list"}` 看到
`read`，再 `{action:"call"}` 调它。两次额外请求，换回一行 schema 的位置。

它不会每次都这么乖。多数模型在这个情境下会**直接走 shell**——那是它早就训练过的路径，
一次就够，而且它确定能用。于是你省下 36,000 token，代价是整场会话换了个范式，
并且每一步都多一次外部进程的失败可能。

所以本插件的取舍是：**核心集常驻，只藏长尾。**

```
默认常驻示例    read  write  edit  apply_patch  glob  grep  bash  todo_write  run_code
可收纳的工具    普通静态 MCP 工具、网络查询、低频工具等
```

常驻工具覆盖了绝大多数任务的第一个动作，所以通常**不存在「首次工具调用」的额外成本**：
第一次要调的就是 `read`，而 `read` 就在提示里。注册表里没有的名字自动跳过，
同一份配置可以跨部署使用。

## 省多少

`scripts/measure-first-call.mjs` 使用含 40 个工具的中英混合模拟 profile。
表中的 token 数由插件的估算函数计算，实际计费取决于所用模型。

| 场景 | tokens |
| --- | ---: |
| 常驻 schema（40 个工具全展开） | 6,346 |
| `list` 一次（40 个名字 + 签名，预算 1200） | 672 |
| `list` 带 `query`（命中 5 个） | 213 |
| `schema` 取一个工具的参数 | 205 |

目录本身一次 672，窄查询 213。**只有遇到不认识的工具才付这笔钱**，
付完拿到的是可以直接调用的签名，不是一段散文。

前述历史样例中的 105 个工具有 101 个可解析出签名。以下是当时的渲染结果。
**默认 1200 预算下落在 tier 2，1061 token，101 行全带签名**——要求最长的那个工具
（8 个参数，含 7 个可选）被截成 `ego_click(selector?:str, x?:num, …)`，仍然够直接调用。
预算放宽到 2400 才升到 tier 1（摘要 + 签名），说明签名档确实在吃满中等预算，而不是摆设。

## 安装

```bash
dsh plugin --profile desktop add github:Chsw-CC/dsh-lazy-tools
```

本地开发用 `link:`：

```bash
dsh plugin --profile desktop add link:/absolute/path/to/dsh-lazy-tools
```

`dsh plugin` 只是把参数转给 profile 目录里的 pnpm。装好后重启 DSH 生效。
仓库自带 `dsh.bundle` 声明与 `cordis.patch.yml`，所以不需要手工改 profile 的 patch 列表；
卸载用 `dsh plugin --profile desktop remove @chsw/dsh-lazy-tools`（`remove` 按包清单名删除，`dsh-lazy-tools` 插件 id 不会被解析）。

已收录在 [awesome-dsh-plugin](https://awesome-dsh-plugin.com/p/Chsw-CC/dsh-lazy-tools/) 插件目录，
装了市场类插件（如 dshmarket）时可以直接在「发现」页搜「工具放行」安装；
每次发版会上传 `dsh-lazy-tools.tgz`，市场固定从 `releases/latest/download/dsh-lazy-tools.tgz` 取预构建包。

## 配置

```yaml
- id: dsh-lazy-tools
  config:
    toolName: toolbox             # 模型看到的工具名
    eager:                        # 直接调用的工具，支持 * 通配
      - read
      - write
      - edit
      - apply_patch
      - glob
      - grep
      - bash
      - pwsh                      # Windows 的 PowerShell 入口
      - ops_bash
      - ops_inspect_local_file
      - todo_write
      - run_code                  # 没有这个工具的部署会自动跳过
    # eager: []                  # 清空显式列表，保留宿主管理的路径
    autoEager: true               # 自动放行官方入口、界面、图像和上下文压缩工具
    includePlugins: []            # 可选：按 Loader entry id 或模块名词根放行该插件的工具；新会话生效
    catalogDescriptionChars: 96  # 目录每行摘要长度
    catalogTokenBudget: 1200     # 一次 list 的 token 上限；超了按下面顺序降级
    hideOthers: true              # false = 只加工具箱、不收窄视图
    toolHints: true               # 按当前用户请求提示至多 3 个已收纳工具
    kifuPresets: []               # 例如 [standard, ptc]，空列表关闭内置棋谱
    kifuTools: false              # 也可单独开启三层工具查询和棋谱摘要协作
    archiveOld: false             # 设为 true 才尝试归档空闲的原会话
    openNew: true                 # 从菜单复制后打开副本
    compressOutputs: true         # 设为 false 时禁用压缩与回看，面板无法覆盖
    compressionMinChars: 1200     # 触发下限，允许 256 到 65536
    compressionTools: []          # 空列表使用内置范围，也可指定精确名称
    compressionExclude: []        # 优先排除，可用结尾的 * 匹配前缀
    ptcSlim: off                  # off / dry / on：折叠 DSH 0.3 旧版 tools:sdk 的 ToolOutputMap；DSH 0.4+ 自动不生效
    adaptive:                     # 可选：按本地会话日志自动常驻高频工具，默认关闭
      enabled: false
      dryRun: true
      windows: [7, 30]
      minSamples: 200
      promoteMinCalls: 3
      demoteIdleDays: 30
      minSessions: 2
      promoteMinSessions: 2
      maxPromoted: 20
      neverPromote: []
    purgePreset: true             # 注册内置「破甲模式」预设；false 完全关闭
    purgePresetId: purge          # 预设 id（与 dsh-purge-changer 冲突时可改名）
    purgePresetName: 破甲模式
    purgePresetOrder: 30
    purgeComplete: auto           # auto：原生独占，PTC 下自动叠加宿主段；也可 true/false
    purgePtc: false               # true：破甲预设内挂 PTC 根注册表，以 run_code + SDK 运行
    purgeRuntimeContext: true     # 保留 DSH 运行时上下文
    purgeProtocol: true           # 能力选用协议层
    purgeBoost: true              # 尾部强化层
    purgePost: true               # 交付自检尾锚层
    purgePrompt: ""               # 非空时替换 main 层
    purgePostPrompt: ""           # 追加在所有层之后的运行时自定义收尾
    purgePromptFile: prompt-inject.md  # 相对 DSH_HOME；兼容 dsh-purge 文件；空字符串关闭
    purgeReanchor: true           # 拒绝/半截回复后自动追加一条继续交付的 notice
    purgeTimeline: auto           # 破甲完整模式适配 DSH 时间线；auto/true/false
    purgeCompat: true             # 破甲完整模式补回 DSH 官方工具/插件与本插件 toolbox 约定
```

显式 `eager` 列表会**替换**默认核心工具列表，而不是在默认列表上追加；若要保留默认核心工具（如 `read`、`bash`），必须在显式列表中一并列出。`eager` 里注册表没有的名字会自动跳过，所以同一份配置可以跨部署使用。

### 按插件放行

`includePlugins` 可手动填入 Loader entry id 或模块名。新会话建立视图时，插件按模块名的词根匹配工具名：`dsh-image-gen` 匹配 `generate_image`、`edit_image`，`dsh-session-dm` 匹配 `session_dm_send`，`dsh-univer-office` 匹配 `univer_api`。这是命名约定，不是注册表的 owner 元数据；名字不含词根的工具仍留在工具箱，也可以手动加进 `eager`。已有会话的可见面不会改写，新建会话后生效。

**UI 类和上下文压缩类工具是运行时识别的，不靠插件更新。** 每次建立视图时，插件扫描已注册工具的名称和描述：`render_ui`、`ui_*`、`sidebar_*` 以及描述里出现 “interactive UI / UI card / sidebar” 的，归为 UI 类；`compress`、`decompress`、`mark_compress_point`、`acp_status`、`search_context` 以及描述里出现 “compress / fold history / 压缩 / 折叠 / 上下文用量” 的，归为压缩类。它们被直接放行，所以别人后装一个同类插件也能生效，不需要等 `dsh-lazy-tools` 发新版把你的工具名写进去。

**图片类工具同样默认放行。** 经 `toolbox` 调用时，图片和说明会按原顺序保留在 `content` 中，`text` 只含文字。PTC 程序需要图片时应读取 `content`。

**`autoEager: false`** 关闭上述自动识别和按名称放行的官方入口。启用 `hideOthers` 时，普通 `deferLoading: true` 工具仍由 `toolbox` 承接。条件工具、`run_code`、`skill`、`propose_action`、原生 MCP 加载器、未延迟的 `guidance` 工具及宿主路由工具保持直连。

**其他工具按需调用。** 可用 `eager` 指定高频工具，旧拼写 `keep` 仍然有效。

## 动作

### 从旧技能说明迁移

以当前会话暴露的入口和参数为准。1.12.0 起可用 `toolbox({action:"plugins"})` 查看运行中的插件版本和入口名。自定义了 `toolName` 时换成对应名称。遇到写死「32 个核心工具」、`tool_search` 或 `defer_execute_tool` 的历史说明，请更新本地技能。实际常驻数量取决于预设、项目和权限。先用 `list` 找到工具，按需用 `schema` 查参数，再用 `call` 传入 `tool` 和 `arguments`。其他插件同名工具仍按各自声明使用。

| action | 参数 | 结果 |
| --- | --- | --- |
| `list` | `query?` | 工具名 + 参数签名 + 一行摘要 |
| `schema` | `tools: string[]`, `query?` | 默认返回完整参数块。单个工具可传 `query:"page"` 分段读取 |
| `call` | `tool`, `arguments` | 通过宿主策略管线调用已收纳工具。仅零参数工具可以省略 `arguments` |
| `skill` | `skill` | 缺少原生加载器时读取技能正文 |
| `plugins` | 无 | 查询已安装的插件 |
| `recall` | `query` | 按压缩结果附带的编号取回同一会话的原始文本 |

### 大型 schema 与外层裁剪

单独请求一个可见工具时，工具箱返回一个 JSON 对象，保留全部参数，工具简介最多保留前 600 个字符并标注省略。批量查询按完整块输出，超出预算的工具会列名，整条批量响应可能含文字说明。本插件的命令输出压缩不处理 `schema`。宿主和其他插件仍可改写原生 `toolbox` 或 PTC 最外层的 `run_code` 输出。

1. 出现 `[save-token #…]`、省略标记或单工具 JSON 无法解析时，先按外层标记取回原文。默认自动放行 `save_token_expand`，以免展开结果再经工具箱被压缩。PTC 可在程序内核对返回值，只打印所需字段，整段打印仍可能触发裁剪。`recall` 仅识别本插件的回看编号。
2. 若无法展开或需要逐段核对，用 `toolbox({action:"schema",tools:["工具名"],query:"page"})`。每页是一个 JSON 对象。保持工具名不变，将 `next` 原样传作下一次的 `query`，直至 `next` 为 `null`。按顺序拼接解析后的 `chunk`，不要插入换行。每页的 `offset` 应等于已拼接字符串的 JavaScript `length`，`sha256` 应与完整字符串的 UTF-8 SHA-256 相同。校验后再解析整份 JSON。
3. 每次查询都按当前权限解析工具。撤权后停止，内容变更或游标失效时丢弃已有片段，从第一页重新查询。外层策略也可能改写分段结果，遇到缺页、摘要或校验不符时不要猜参数。分页不会让命令重新执行，也不会缓存被外层策略处理前的命令结果。

复测可运行 `node scripts/check-registry.mjs`。默认在 DSH 原生和 PTC 注册表中模拟外层裁剪。设置 `TEST_SAVE_TOKEN_ENTRY` 为可信 `dsh-plugin-save-token` 2.4.1 的本地入口绝对路径，可在测试进程中挂载实包，使用内存存储验证裁剪前后和原文恢复，不改动 DSH 配置。

## 行为边界

插件建立目录时临时解除自身的限制，按当前 Agent 读取仍受其他插件限制的工具集。已被宿主隐藏的工具不会因此重新开放。依赖参数的守卫和审批仍在实际调用时判断，目录中可见的工具也可能被拒绝。PTC 模式依赖宿主按可见范围生成 SDK；DSH 0.3 默认保留常驻工具的 `ToolOutputMap` 返回类型，可用 `ptcSlim` 选择 dry / on（DSH 0.4+ 宿主自行渲染精简 SDK，无需折叠）。

- **失败开放**：工具箱自身没注册成功时不收窄视图（否则 agent 会失去全部能力），下一步重试；
  连续失败 3 次后保持全开，不再打扰注册表。
- **会话保留初始选择**。DSH 通知工具或限制变化时，插件会重新核对当前会话的可用范围。按条件激活的工具继续由 DSH 判断。
- **仅模型可见面**：收窄作用于模型可见的工具集；工具本身仍注册在组合里。
- **权限与重试**。`call` 通过 DSH 的 `ToolExecutionPipeline` 执行。参数校验失败会带回修正提示。遇到审批拒绝或取消时，不自动重试。执行期间注册项被替换时，原请求不能执行新实现。
- **原始值保留**。`call` 的程序返回值保留原文。符合压缩条件时，展示内容附带回看编号。
- **递归护栏**：工具箱嵌套调用最多 6 层。

## 和同类插件的差别

同赛道里做得更早、也更完整的几个，都对过一遍：

- [everclear077/dsh-progressive-tools](https://github.com/everclear077/dsh-progressive-tools) — `stable-proxy`：固定请求面、目录留在内存、派发走普通管线。本插件同样保持用户选择稳定，工具匹配提示独立放在本轮上下文中。
- [Letter2025/dsh-tool-search](https://github.com/Letter2025/dsh-tool-search) — Hermes 风格分层披露：0–3 四档，`tool_search`/`tool_describe`/`tool_call` 三件套，核心工具 eager。
- [vibeinging/dsh-tool-search](https://github.com/vibeinging/dsh-tool-search) — 同样用 `ctx.tools.restrict()` 收窄，选中的工具持久化到会话事件，独立的父级过滤仍然优先。

本插件的差异只有一条，但它是设计起点而非事后补丁：

**核心集从一开始就常驻，不是"可以配置成常驻"。** 上面几个都支持 eager 工具，但默认形态仍是
"藏全部 + 按需发现"，因为它们省 token 的动机更纯粹。本插件认为那个默认会把模型推向绕路，
所以默认反过来：`read`/`write`/`edit`/`bash` 这些第一个动作就在提示里。显式设置 `eager` 会**替换**默认核心工具列表而不是追加——若要保留这些核心工具，必须在列表中一并列出它们；`eager: []` 才是那种形态。

不做语义检索（BM25 / 向量）也是同一个理由：它需要常驻索引或额外依赖，而签名加摘要已经够定位。
少一个索引就是少一处"模型发现不了某个工具"的失败面。

## 已知限制

- **工具推荐有局限**。关键词和短语只能覆盖部分表达方式。匹配结果本身不授予权限，也不能保证模型一定会调用某项工具。
- **收窄是模型可见面**。工具本身仍注册在组合里，其他插件照常装配；只是这个 agent 看不到它们。
- **短会话未必回本**。工具箱自身约 400 token，1–2 轮的会话摊不回来，工具多的长期会话才是目标场景。

## 开发

- `bun run check:official` 在 Windows 上默认检查当前用户安装的 DSH。也可设置 `DSH_ASAR` 或执行 `bun scripts/official-tool-names.mjs /path/to/app.asar [baseline.json]`。脚本只读取归档索引和宿主模块，不执行归档中的代码。基线可用上次输出的 JSON 或名称数组，增删时输出差异并返回退出码 1。
- `names` 为静态识别到的名称，`review` 列出仅凭名称未识别为受保护的工具，供升级时复核。`dynamic` 提示可能存在动态注册的模块，`skipped` 列出跳过的候选文件。运行时的描述、路由、条件启用和会话权限仍须独立验证。常规 `check` 使用模拟归档，CI 无需安装桌面端。
- `compact/` 中的 `dsh-gokifu-compact` 保留自己的完整测试与审计脚本，在 `compact/` 目录运行 `node test/run.mjs`。两个插件共享的回看 footer 格式由 `lib/compression.js` 的 `recallFooter` 与 `compact/src/rooms/lazy-recall.mjs` 的解析器配合，根目录的 `tests/compact-cooperation.test.mjs` 钉住两端契约与缓存上限。
- `bun run bench:agents` 用 200 个模拟工具、1/10/16 个 Agent 各跑 30 轮。`refresh` 记录注册表变更后的视图重建，`list` 记录首次生成目录，`repeat` 记录同一视图重复列出目录，`warm` 记录无变化的下一步。报告中位数和第 95 百分位（毫秒），并验证两次目录一致且各 Agent 的权限互相隔离。

使用 Node.js 24 和 Bun。`npm install --no-package-lock --ignore-scripts` 默认安装 DSH 0.4.0-rc.1 的测试依赖。
集成脚本由 Node.js 执行。DSH 0.2 宿主运行技能、工具发现和压缩测试，DSH 0.3 / 0.4 还运行注册表、Bash 测试，以及 PTC 折叠检查（DSH 0.4 下验证自动 no-op）。

```bash
bun test tests/                      # 工具、面板、归属和技能回归测试
bun run test:cards                  # 使用官方组件验证技能与操作卡片协作
bun run test:discovery              # 验证真实提示词、已收纳工具、权限变化及分发
bun run test:registry               # DSH 0.3 / 0.4 原生和 PTC：注册表、原生 on-demand 加载、deferLoading 与同名替换
bun run test:compression            # 验证执行管线、原值、回看与会话隔离
node scripts/measure-first-call.mjs # 40 工具模拟 profile 的 token 估算
node scripts/bench-catalog.mjs      # 目录渲染耗时基准（信息输出，不做门禁）
```

注册表测试使用官方工具服务、提示词服务和两种注册表。它通过测试运行时调用实际 SDK 绑定，用测试工具模拟主机路由、原生 on-demand MCP loader（包含加载后的 Agent 本地工具）和 `deferLoading` 工具，不连接远程主机或启动桌面客户端。

`lib/registry.js` 读取宿主工具视图并核对步骤权限。`lib/visibility.js` 将预设、工作区与 `lib/tool-policy.js` 的保护规则合并。`lib/tool-catalog.js` 按注册表版本复用工具描述，同一智能体只缓存当前视图的完整工具目录。查询、旧步骤和技能列表单独计算。`lib/catalog.js` 负责目录格式和预算。

## 支持这个项目

如果它帮你省下了 token，欢迎在 [GitHub 仓库主页](https://github.com/Chsw-CC/dsh-lazy-tools) 点个 **Star** ⭐；也欢迎加入 QQ 群 **1109770369** 一起交流。

MIT
