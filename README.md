# dsh-lazy-tools

用**一个** `toolbox` 入口按需加载工具，并在本地精简过长的命令输出。

在早期一次真实 profile 测试中，插件将 105 个工具的 schema（约 36,023 token）移出了常驻提示。
实际节省量取决于宿主模式、已启用的插件、会话权限和放行设置。

> 省 token 的插件很多，但不少省出一个新毛病：模型开始绕路。
> 它不再调用工具，而是起个 shell、写个脚本、或者凭记忆猜一个参数名。
> 一次绕路是好几轮请求，而它躲开的那行 schema 只有几十个 token。
> 本插件的第一目标不是"少放 schema 进提示"，是**不改变会话行为**。

支持 DSH 0.2（最低 `0.2.2-rc.3`）和 0.3（最低 `0.3.0-rc.1`）。CI 使用 `0.2.2-rc.5` 和 `0.3.0-rc.1` 验证。

- **原生模式**下，模型直接调用常驻工具和 `toolbox`。
- **DSH 0.3 的 PTC 模式**下，模型仍通过宿主的 `run_code` 入口工作。在程序里可以直接调用常驻工具，也可以用 `await tools.toolbox({ action: "list" })` 查找收纳的工具。插件按会话筛选 SDK 中的工具，宿主负责生成声明和执行程序。宿主同时提供 `run_code` 和其他顶层入口时，插件只使用宿主明确列出的入口。

## 工具放行面板

左侧导航栏的「工具放行」就是面板（`sidebar.panellist` 占位，`main` 渲染页面）。
同样的内容也在 `http://127.0.0.1:<端口>/lazy-tools`，两个入口读写同一份选择。
保存、更改归属和重置都需要通过宿主的连接校验。若宿主未提供校验服务，面板仅显示基础清单。

「按插件管理」优先展示插件自带的中文简介。长介绍可展开查看，外文简介和工具说明可点击
「中文机翻」，使用 DSH 的默认模型翻译，译文可以切回原文。翻译仅在点击后发起。

面板以当前 DSH 工具注册表和已加载组件为准，结合带名称的工具声明、执行函数和 MCP bundle 配置匹配归属。由宿主加载的官方组件会按实际注册的工具显示。
面板可见时每 15 秒刷新一次，也可点击「重新扫描」立即检查。会话专用工具单独计数。

卡片下方的「全部放行」「全部收纳」应用于已匹配到该插件或手动指定的全局工具。
受保护的工具保持可用，归属冲突或未知的工具可在「工具分组」中逐个处理。

选择保存在 `~/.dsh/plugins-data/dsh-lazy-tools/eager.json`，不与 profile 的
`cordis.patch.yml` 混写；删掉该文件即恢复部署配置的 `eager` 列表。

面板保存的放行选择从新会话生效。当前会话仍会跟随宿主注册、权限和条件开关的变化。工具在某一步被替换后，旧步骤不能借同名工具调用新定义。

“重置”恢复部署配置。“全部收纳”仅影响可选工具，受保护的工具继续由 DSH 管理。

### 按当前请求发现工具

插件可以从本轮用户输入中识别工具名、中英文关键词和部分中文短语，在 DSH 动态上下文里提供最多 3 个候选及简短参数签名。比如在安装了天气工具的环境中，用户说“帮我查明天的天气”，模型就能看到对应的工具名及参数。匹配在本机完成，不发送额外模型请求。提示只用于选工具，执行仍需模型发出明确调用并通过宿主检查。

已显示完整参数的工具直接调用。已知收纳工具的名字时，可以直接走 `toolbox` 的 `call` 动作。需要查询时用 `{action:"list", query:"github 搜索 issue"}` 这样的短关键词。目录过长时按 MCP 服务分组，带关键词的查询优先保留具体工具名。拼写建议不会触发自动调用。

DSH 关闭可选运行上下文时不会注入候选。模糊请求可能没有匹配项，模型仍可以主动查询目录。设置 `toolHints: false` 可以关闭自动提示，保留手动查询。

### 与官方插件配合

默认放行 Timeline、目标管理、退出计划模式、交互提问、团队任务、子代理协作、`ops_load_sdk`、主机切换和电脑操作等入口。这样，宿主提示里写明的工具名可以直接使用。放行只保留宿主已允许的工具，无法打开被禁用的功能。

DSH 0.3 的会话条件工具和动态加载的 MCP 工具由宿主决定何时可用。插件保留 `mcp__*__load_tools`、附带 `guidance` 的工具以及宿主路由工具和对应的原始定义。普通静态 MCP 工具仍可收进工具箱。

### 与 DSH 操作卡片配合

DSH 0.3 的 `dsh-action-cards` 不再自带 `propose_action`。插件为已注册的 `skill` 和 `propose_action` 保留原生调用路径。单个工具、分组、整包和全局收纳都不会隐藏它们，旧的收纳记录也不会覆盖这条规则。

- 主会话直接用 `skill` 加载卡片对应的技能后，由 DSH 决定何时提供 `propose_action`。面板显示「DSH 按条件开放」。这项状态只表示允许宿主管理，实际能否提议卡片仍取决于本轮技能加载和宿主校验。
- 工具箱不展示或转发这两项工具。原生技能加载器已注册时，技能目录和正文由 DSH 提供。面板提示「未发现全局 skill」时，需确认当前会话是否提供原生加载器。缺少原生加载器时，`toolbox` 仍可按配置读取允许模型调用的普通技能，但读取正文不会激活操作卡片。
- `eager: false`、`autoEager: false` 和 `skills: false` 都不会关闭这两条原生路径。`skills: false` 只关闭工具箱的备用技能入口。

## 输出压缩与回看

在「工具放行 → 输出压缩」里可以调整开关、字符下限、包含和排除的工具名。保存后从下一次工具调用生效，已有会话也适用。此页独立恢复默认值，不改变工具放行范围。

本插件借鉴 [RTK](https://github.com/rtk-ai/rtk) 的按命令过滤思路，在 DSH 内用 JavaScript 实现。无需安装额外的 CLI，也不会重写命令或请求另一个模型。默认仅考虑 1,200 到 262,144 个 UTF-16 代码单元的单段文本。只有连同回看提示一起估算仍节省至少 20% 时才替换展示文本。

| 输出 | 保留内容 |
| --- | --- |
| Bun、npm、pytest、Cargo、Go 等测试 | 通过行数、失败用例、错误位置、断言和退出状态 |
| 构建与依赖安装 | 汇总可识别的进度行，保留警告和诊断 |
| Git 状态、日志和差异 | 文件状态、缩写提交哈希和标题、全部变更行及相邻上下文。精简的 diff 仅供阅读，应用补丁前先取原文 |
| rg、grep 及部分静态检查 | 相邻的同路径结果合并文件名，保留位置和每条消息 |

默认包含 `bash`、`ops_bash`、`shell`、`run_terminal_command`、`git_status`、`git_log`、`git_diff`、`run_tests`、`pytest` 和 `eslint`。填写包含列表会替换这组默认值。对于额外指定的纯文本工具，只处理已知的通过行和进度行。排除列表优先，可使用 `git_*` 这样的前缀规则。

DSH 的 `tools/post-execute` 只调整模型看到的 `content`。工具的 `value`、退出码和附加上下文都保持原样。直接调用、工具箱转发和程序化调用最多压缩一次。`run_code` 仅在最终文本与单个已确认的子调用输出一致时处理，也允许原样打印无错误的 OPS 标准输出。拼接结果、多媒体、原生技能与操作卡片、结构化数据、工具执行异常、已截断输出、复杂 Shell 管道和无法识别的格式会跳过。

### 回看与统计

压缩结果末尾给出回看调用。模型可通过 `toolbox({action:"recall",query:"结果末尾的编号"})` 取回原文，无需再次执行命令。原文限同一智能体和会话读取，并核对当前工具的可见性和注册身份。超过 15 分钟、关掉压缩、重载插件或容量不足时，记录会失效。

回看缓存仅在内存中，每个智能体最多 8 条，插件实例最多 64 条，合计按 UTF-16 估算不超过 4 MiB。这里不改变宿主自身的日志与会话留存策略。面板统计仅记录本次插件运行期间的计数。估算净节省等于压缩前后 Token 差额减去回看原文的估算量，实际账单还取决于模型、缓存和其余上下文。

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

## 装

```bash
dsh plugin --profile desktop add github:Chsw-CC/dsh-lazy-tools
```

本地开发用 `link:`：

```bash
dsh plugin --profile desktop add link:/absolute/path/to/dsh-lazy-tools
```

`dsh plugin` 只是把参数转给 profile 目录里的 pnpm。装好后重启 DSH 生效。
仓库自带 `dsh.bundle` 声明与 `cordis.patch.yml`，所以不需要手工改 profile 的 patch 列表；
卸载用 `dsh plugin --profile desktop remove dsh-lazy-tools`。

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
      - ops_bash
      - ops_inspect_local_file
      - todo_write
      - run_code                  # 没有这个工具的部署会自动跳过
    # eager: []                  # 清空显式列表，保留宿主管理的路径
    autoEager: true               # 自动放行官方入口、界面、图像和上下文压缩工具
    includePlugins: []            # 设置页“插件收录”保存的 Loader entry id；新会话生效
    catalogDescriptionChars: 96  # 目录每行摘要长度
    catalogTokenBudget: 1200     # 一次 list 的 token 上限；超了按下面顺序降级
    hideOthers: true              # false = 只加工具箱、不收窄视图
    toolHints: true               # 按当前用户请求提示至多 3 个已收纳工具
    compressOutputs: true         # 设为 false 时禁用压缩与回看，面板无法覆盖
    compressionMinChars: 1200     # 触发下限，允许 256 到 65536
    compressionTools: []          # 空列表使用内置范围，也可指定精确名称
    compressionExclude: []        # 优先排除，可用结尾的 * 匹配前缀
```

`eager` 里注册表没有的名字会自动跳过，所以同一份配置可以跨部署使用。

### 插件页「插件收录」

插件页（Plugins）的「插件收录」面板会列出当前 profile 里运行的插件，勾选后把 entry id 写进 `includePlugins`。面板通过 `plugins.bundle.config` 注册，只在插件页存在时加载；配置命名空间是 Loader entry id，所以同时探测包名 `@chsw/dsh-lazy-tools` 与补丁 id `dsh-lazy-tools`。

新会话建立视图时，插件按模块名的词根匹配工具名：`dsh-image-gen` 匹配 `generate_image`、`edit_image`，`dsh-session-dm` 匹配 `session_dm_send`，`dsh-univer-office` 匹配 `univer_api`。这是命名约定，不是注册表的 owner 元数据；名字不含词根的工具仍留在工具箱，也可以手动加进 `eager`。选择保存到当前 profile，已有会话的可见面不会改写，重启或新建会话后生效。

**UI 类和上下文压缩类工具是运行时识别的，不靠插件更新。** 每次建立视图时，插件扫描已注册工具的名称和描述：`render_ui`、`ui_*`、`sidebar_*` 以及描述里出现 “interactive UI / UI card / sidebar” 的，归为 UI 类；`compress`、`decompress`、`mark_compress_point`、`acp_status`、`search_context` 以及描述里出现 “compress / fold history / 压缩 / 折叠 / 上下文用量” 的，归为压缩类。它们被直接放行，所以别人后装一个同类插件也能生效，不需要等 `dsh-lazy-tools` 发新版把你的工具名写进去。

**图片类工具同样默认放行。** `toolbox` 只回文本，内容块里的图片会被压成 JSON——调用成功但图不显示。所以 `generate_image`、`generate_images`、`edit_image`、`view_canvas` 以及名字以 `_screenshot` 结尾的工具也归为运行时识别，直接放行。

**`autoEager: false`** 关闭上述自动识别和按名称放行的官方入口。宿主的条件工具、`run_code`、`skill`、`propose_action`、MCP 加载器、带 `guidance` 的工具及主机路由仍受保护。

**其他工具按需调用。** 可用 `eager` 指定高频工具，旧拼写 `keep` 仍然有效。

## 动作

| action | 参数 | 结果 |
| --- | --- | --- |
| `list` | `query?` | 工具名 + 参数签名 + 一行摘要 |
| `schema` | `tools: string[]` | 这些工具的完整 JSON 参数 |
| `call` | `tool`, `arguments` | 通过宿主策略管线调用已收纳工具。仅零参数工具可以省略 `arguments` |
| `skill` | `skill` | 缺少原生加载器时读取技能正文 |
| `plugins` | 无 | 查询已安装的插件 |
| `recall` | `query` | 按压缩结果附带的编号取回同一会话的原始文本 |

## 行为边界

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
所以默认反过来：`read`/`write`/`edit`/`bash` 这些第一个动作就在提示里，`eager` 只用来**加**不该藏的，
`eager: []` 才是那种形态。

不做语义检索（BM25 / 向量）也是同一个理由：它需要常驻索引或额外依赖，而签名加摘要已经够定位。
少一个索引就是少一处"模型发现不了某个工具"的失败面。

## 已知限制

- **工具推荐有局限**。关键词和短语只能覆盖部分表达方式。匹配结果本身不授予权限，也不能保证模型一定会调用某项工具。
- **收窄是模型可见面**。工具本身仍注册在组合里，其他插件照常装配；只是这个 agent 看不到它们。
- **短会话未必回本**。工具箱自身约 400 token，1–2 轮的会话摊不回来，工具多的长期会话才是目标场景。

## 开发

使用 Node.js 24 和 Bun。`npm install --no-package-lock --ignore-scripts` 默认安装 DSH 0.3 的测试依赖。
集成脚本由 Node.js 执行。两代宿主都运行技能、工具发现和压缩测试，注册表测试专用于 DSH 0.3。

```bash
bun test tests/                      # 工具、面板、归属和技能回归测试
bun run test:cards                  # 使用官方组件验证技能与操作卡片协作
bun run test:discovery              # 验证真实提示词、已收纳工具、权限变化及分发
bun run test:registry               # DSH 0.3 原生和 PTC 注册表、会话开关与同名替换
bun run test:compression            # 验证执行管线、原值、回看与会话隔离
node scripts/measure-first-call.mjs # 40 工具模拟 profile 的 token 估算
node scripts/bench-catalog.mjs      # 目录渲染耗时基准（信息输出，不做门禁）
```

注册表测试使用官方工具服务、提示词服务和两种注册表。它通过测试运行时调用实际 SDK 绑定，用测试工具模拟主机路由和动态加载，不连接远程主机或启动桌面客户端。

`lib/registry.js` 读取不同宿主的工具视图并核对步骤权限。`lib/tool-policy.js` 定义默认工具、自动放行规则和受保护的调用路径。`lib/catalog.js` 负责目录格式和预算。运行上面的基准脚本可以分别测量目录渲染耗时与示例提示开销。

MIT
