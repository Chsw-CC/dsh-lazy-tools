/** Browser entry shared by the workspace slot and the standalone page. */
(() => {
  'use strict'

  const PLUGIN_VERSION = '2.4.0'
  const REPO_URL = 'https://github.com/Chsw-CC/dsh-lazy-tools'
  const QQ_GROUP = '1109770369'

  const zh = {
    title: '工具放行',
    description: '放行的工具可直接调用，收纳后可通过工具箱调用。放行设置用于新会话。',
    search: '搜索插件、工具或介绍',
    loading: '正在读取…',
    empty: '没有匹配的结果',
    failed: '无法读取工具列表',
    saveFailed: '保存失败',
    saving: '正在保存…',
    saved: '已保存。当前会话保留原选择，新建会话即可生效，无需重启。',
    eager: '放行',
    lazy: '收纳',
    allLazy: '全部收纳',
    quickTidy: '一键收纳',
    quickTidyHint: '提示词占比超过 50% 或收纳受限的直接放行，超过 35% 的按使用频率放行，其余收纳。',
    quickTidyDone: '已一键收纳：{lazy} 个收纳，{eager} 个放行。',
    quickTidyNone: '当前没有需要更改的收纳设置。',
    quickTidyNeedScheme: '该预设使用默认方案。请先添加独立方案，再使用一键收纳。',
    reset: '重置',
    resetDone: '已恢复部署配置。',

    denied: '面板访问权限已失效，请恢复权限后重新扫描。',
    unavailable: '预设已不可用。请重新扫描获取最新列表。',
    mixedSample: '建议仅评估可收纳项',
    whyShare: '会话占比较高',
    tipsThreshold: '达到 5 轮或 3 个会话后，会参考 25% 的轮次覆盖率和 50% 的会话覆盖率。选定会话后，总调用至少 5 次且占比达到 20% 时建议放行。文件、代码和会话工具的放行门槛更低。',
    tools: '个工具',
    stateEager: '已放行',
    stateLazy: '已收纳',
    statePartial: '部分放行',
    source: '来源',
    originLocal: '本地开发',
    originBundled: '内置',
    originUnknown: '未知',
    sources: '按插件管理',
    groupsTab: '工具分组',
    showTools: '展开工具详情',
    hideTools: '收起工具详情',
    assignGroup: '整组指定来源',
    selectPlugin: '选择插件',
    editSource: '更正来源',
    automaticSource: '自动识别',
    manualSource: '手动指定',
    inferredSource: '源码推测',
    runtimeSource: '运行时匹配',
    dshOfficial: 'DSH 官方组件',
    unknownSource: '来源未识别',
    ambiguousSource: '来源有冲突，待确认',
    allEager: "全部放行",
    noTools: '当前未匹配到全局工具',
    installedOnly: '已安装，未列入当前组合',
    sessionTools: '个会话注册工具',
    toolboxEntry: '工具箱入口',
    rescan: '重新扫描',
    lessDescription: "收起介绍",
    moreDescription: "展开介绍",
    translated: "机器译文",
    translationExcerpt: "机器译文节选",
    showOriginal: "查看原文",
    translateChinese: "中文机翻",
    translating: "翻译中…",
    translationUnavailable: "请先配置 DSH 默认模型",
    translationForbidden: "请从已登录的 DSH 页面翻译",
    translationBusy: "翻译任务较多，请稍后重试",
    translationFailed: "翻译失败，请重试",
    noTranslationText: "暂无可翻译的说明",
    noDescription: '暂无插件介绍',
    noToolDescription: '暂无工具说明',
    protectedTool: '受保护',
    hostDeferredTool: 'DSH 延迟加载',
    notSent: '未发送给模型',
    hideUnavailable: '隐藏未发送工具',
    showUnavailable: '显示未发送工具',
    noDeferral: '不可收纳',
    notSentHint: '当前范围内，Agent 未向模型提供此工具。插件不生成收纳提示，也不计入提示词用量。',
    protectedHint: '核心、界面、图像、压缩、原生直调以及声明了 deferLoading 的工具由宿主管理。',
    categoryTab: "按功能",
    category: "功能类型",
    categoryHint: "按功能批量放行或收纳，可展开单独设置。受保护的工具始终保留。",
    cat_files: "文件与编辑",
    cat_code: "代码与命令",
    cat_research: "检索与查询",
    cat_browser: "浏览器与桌面",
    cat_session: "会话与协作",
    cat_media: "图像与媒体",
    cat_interface: "交互界面",
    cat_office: "文档与办公",
    cat_host: "宿主与扩展",
    cat_data: "数据分析",
    cat_other: "其他工具",
    presetLabel: "Agent 预设",
    scheme: '收纳方案',
    globalRules: '默认方案',
    allPresets: '全部预设',
    presetInherited: '跟随默认',
    presetCustom: '独立方案',
    presetNote: '仅修改此预设的收纳规则。未设置的工具仍跟随默认方案。',
    schemeDefault: '所有未单独设置的 Agent 预设都使用默认方案。',
    schemeAdd: '添加方案',
    schemePick: '选择 Agent 预设',
    schemePending: '正在读取 DSH 生效预设…',
    schemeNoChoices: '暂无可添加的生效预设。',
    schemeSave: '确认添加',
    schemeRemove: '删除方案',
    schemeConfirm: '确认删除',
    schemeQuestion: '删除「{name}」的收纳方案？新会话将跟随默认方案，DSH 预设和调用统计都会保留。',
    schemeCreated: '已添加方案。未单独设置的工具跟随默认方案。',
    schemeRemoved: '已删除方案。该预设的新会话将使用默认方案。',
    schemeChanged: '预设已停用或已有方案，请重新读取列表。',
    schemeError: '暂时无法读取 DSH 预设，请重试。',
    schemeReload: '重新读取',
    schemeCancel: '取消',
    untitled: '未命名会话',
    presetMismatch: "无法确认所选预设，请重新扫描。",
    usageTurn: "对话轮次",
    turnIndex: "第 {n} 轮",
    recentTurn: "最近一轮",
    turnRate: "轮次覆盖",
    sessionRate: "会话覆盖",
    turnShare: "本轮占比",
    sessionShare: "会话占比",
    usageVote: "收纳建议",
    tipKeep: "建议放行",
    tipLazy: "建议收纳",
    tipWait: "继续观察",
    tipProtected: "受保护",
    whyRisk: "直接调用更可靠",
    whyCost: "提示成本高",
    whyOften: "使用频繁",
    whyBurst: "本轮集中使用",
    whySparse: "偶尔使用",
    whyNew: "样本较少",
    whyMid: "频率适中",
    whyZero: "近期未用",
    whyAuto: "保持放行",
    whyCore: "基础工具常用",
    whyUnknown: "当前无定义",
    tipsGuide: "比例与建议依据",
    tipsHelp: "全部会话显示用过该工具的轮次和会话占比，含未调用工具的轮次。选定会话后显示该工具在所选轮次和整个会话中的调用次数占比。分母为零时显示「—」。",
    tipsRule: "按功能区分基础工具和专用工具，优先考虑受保护项、直接调用风险和高提示成本。统计建议不自动修改设置。",
    usageTab: '调用统计',
    usageSession: '统计会话',
    usageAll: '全部会话',
    usageEmpty: '尚无工具调用',
    usageHint: '统计会跨更新保留：最近 100 个会话，每个会话最近 100 轮。切换会话可查看逐轮占比。',
    usageSearch: '搜索工具或来源',
    usageCount: '调用次数',
    usageSummary: '{tools} 个工具 · 调用 {calls} 次',
    usageCalls: '调用 {calls} 次',
    share: '提示词占比',
    scopeShare: '占可收纳部分',
    allShare: '占全部工具定义',
    ratioBasis: '单轮命中时的提示词上限 / 工具定义大小。未命中时不添加提示词。',
    hintsOff: '自动提示已关闭',
    noEstimate: '无法估算',
    notApplicable: '不适用',
    riskTitle: '收纳风险',
    skipTitle: '收纳受限',
    riskImage: '若调用程序只读取 text 字段，图片可能无法显示。',
    riskUi: '收纳后，界面或交互可能无法触发。',
    riskContext: '收纳后，上下文压缩或恢复可能无法生效。',
    riskSession: 'DSH 按工具名直接调用，收纳后可能找不到入口。',
    skipTool: '批量收纳会跳过此工具。',
    skipCount: '批量收纳会跳过 {n} 个受保护工具。',
    riskCount: '建议放行 {n} 个工具。',
    riskHost: '此入口依赖 DSH 直接管理，收纳可能影响调用。',
    riskMixed: '多种功能可能受影响，展开工具详情查看原因。',
    keepDirect: '建议放行。',
    hintShare: '收纳后提示词占比',
    hintCost: '命中上限约 {hint} tok，工具定义 {size} tok',
    hintBasis: '按收纳范围内可调整的工具估算，分子是单轮匹配提示词，分母是工具定义总量。未命中时不添加提示词。',
    overCost: '提示词更长，建议放行',
    highCost: '节省有限，建议放行',
    mediumCost: '常用时建议放行',
    lowCost: '偶用时可收纳',
    riskyCost: '优先放行有风险的工具',
    nativeSkill: '原生技能加载',
    nativeCard: 'DSH 按条件开放',
    missingSkill: '未发现全局 skill',
    missingSkillHint: '未发现全局原生 skill。仅在会话提供原生加载器时才能激活卡片，工具箱读取技能不会触发。',
    nativeSkillHint: '请直接调用原生 skill，DSH 才能记录本轮技能加载。',
    nativeCardHint: '主会话须在本轮直接调用原生 skill 加载对应技能。工具箱读取技能不会激活卡片。',
    sourceHint: "可按插件整批放行或收纳。受保护的工具保持可用。",
    suggestedTools: '待核对的工具来源',
    confirmSuggestions: '确认这些归属',
    repository: '项目主页',
    access: '收纳设置',
    outputTab: "输出压缩",
    outputHint: "仅精简展示给模型的长文本。工具参数、原始返回值和退出状态保持不变。",
    outputEnabled: "启用输出压缩",
    outputMin: "最少字符数",
    outputInclude: "只处理这些工具",
    outputExclude: "跳过这些工具",
    outputDefault: "留空使用内置工具",
    outputNames: "填写工具名，用逗号分隔。排除项可用结尾的 * 匹配前缀，优先于包含项。",
    outputThreshold: "压缩后至少节省 20% 才会生效。通过结果末尾的回看编号，可在当前会话取回原文。每个智能体最多暂存 8 条，最长 15 分钟。",
    outputApply: "保存并应用",
    outputSaved: "已更新压缩设置，下次工具调用生效。",
    outputReset: "恢复压缩默认值",
    outputLocked: "部署配置已关闭输出压缩。",
    outputStats: "本次运行",
    outputCount: "压缩次数",
    outputBefore: "原始 Token",
    outputAfter: "压缩后 Token",
    outputSavedTokens: "估算净节省",
    outputRecall: "回看次数",
    outputEmpty: "本次运行还没有压缩记录。只统计实际展示给模型并达到节省门槛的输出。使用 run_code 时，请用 inspect() 单独打印完整结果。",
    outputEstimate: "每段压缩结果计一次，净节省已扣除回看原文的消耗。统计只保留计数，不包含命令和日志。",
    outputTool: "工具",
    outputInvalid: "最少字符数应为 256 到 65536 之间的整数。",
    ptcSlimTitle: "PTC SDK 返回类型",
    ptcSlimOff: "未启用。在部署配置中设置 ptcSlim: dry 或 on 后生效。",
    ptcSlimDry: "试运行：只统计可折叠的返回类型，不改写系统提示词。",
    ptcSlimOn: "已启用：将 tools:sdk 的 ToolOutputMap 折叠为 unknown 映射类型。",
    ptcSlimFoldable: "可折叠次数",
    ptcSlimApplied: "已折叠次数",
    ptcSlimSavedChars: "累计节省字符",
    ptcSlimHint: "保留 ToolArgsMap、工具说明与调用签名；其他提示词段落、工具声明和运行时行为不变。",
    adaptiveTitle: "自适应常驻调优",
    adaptiveOff: "未启用。在部署配置中设置 adaptive.enabled: true 后生效（默认先试运行）。",
    adaptiveDry: "试运行：只显示候选和依据，不改变常驻工具。",
    adaptiveOn: "已启用：按近期调用自动加入常驻，长期未使用时撤回自动加入。",
    adaptiveRefresh: "重新扫描",
    adaptiveClear: "清空结果",
    adaptiveEmpty: "还没有可用的扫描结果。点击重新扫描；只读取最近 30 天的本地会话日志。",
    adaptivePromote: "提升",
    adaptiveDemote: "撤回",
    adaptiveKeep: "保持",
    adaptiveInsufficient: "样本不足",
    adaptiveRecent: "近",
    adaptiveHistory: "长期",
    kifuTab: '内置棋谱',
    kifuHint: '棋谱会压缩会话上下文，默认关闭。勾选要启用的 Agent 预设，取消全部勾选并保存即可关闭。',
    kifuCost: '压缩或会话收尾时，生成摘要可能调用模型并产生费用。已归档会话的自动补折默认关闭。',
    kifuEffect: '保存后，新建或重开的 Agent 使用新设置。运行中的 Agent 保留原设置，直到重开。',
    kifuSettings: '也可在插件设置的 kifuPresets 中填写预设 ID。',
    kifuLocked: '当前宿主不支持在此编辑棋谱设置。',
    kifuUnavailable: '预设不可用、宿主不支持或已有其他压缩后端占用',
    kifuInactive: '已配置，尚未生效',
    kifuActive: '当前已生效',
    kifuEmpty: '暂无可选的 Agent 预设。',
    kifuConflict: '预设已变更，请放弃草稿后重新选择。',
    kifuApply: '保存棋谱设置',
    kifuDiscard: '放弃草稿',
    kifuSaved: '棋谱设置已保存。',
    kifuOverview: '棋谱总览',
    kifuSession: '查看会话',
    kifuAll: '全部会话',
    kifuNoRecords: '未找到棋谱。已有棋谱可在插件设置中指定目录。',
    kifuCustom: '自定义目录',
    kifuDefault: '默认目录',
    kifuSkipped: '已跳过',
    kifuPartial: '部分记录不完整，统计可能偏低。',
    kifuOff: '暂无生效预设',
    kifuToday: '今日折叠',
    kifuSessions: '今日会话',
    kifuShadowed: '今日遮蔽 (tok)',
    kifuUsd: '今日估算 (USD)',
    kifuPriced: '可估价折叠',
    kifuTruncated: '输出截断',
    kifuClipped: '输入裁切',
    kifuNodes: '节点',
    kifuEdges: '边',
    kifuFailures: '失败',
    kifuResolved: '已解决',
    kifuFolds: '累计折叠',
    kifuLatest: '最近更新',
    kifuMarks: '最近折痕',
    kifuNoMarks: '暂无折叠记录。',
    kifuPressure: '压力触发',
    kifuArchive: '归档补折',
    kifuChars: '摘要字符',
    kifuTokens: '输入 / 输出 / 总计 (tok)',
    kifuParams: '压缩参数与摘要模型',
    kifuParamSave: '保存参数',
    kifuDefaults: '恢复默认值',
    kifuUnsaved: '草稿尚未保存。',
    kifuInvalid: '请检查数值范围，尾部保留比例须低于触发阈值。',
    kifuRouteError: '请同时填写服务商和模型，或同时留空。',
    kifuChanged: '配置已变更。放弃草稿可载入最新配置。',
    kifuRoute: '摘要模型',
    kifuFollow: '跟随会话模型',
    kifuProvider: '服务商 ID',
    kifuModel: '模型 ID',
    kifuBackfill: '手动补折',
    kifuOnce: '仅本次使用的模型',
    kifuConfigured: '使用已保存的摘要模型或 DSH 默认模型',
    kifuConfirm: '我确认扫描整个棋谱目录，不限所选会话。每次自动选取至多一个会话、补折一段，可能产生模型费用。',
    kifuRun: '开始补折',
    kifuRunning: '正在补折…',
    kifuNoDebt: '没有待补折的会话。',
    kifuWritten: '已写回一段折痕。',
    kifuNoWrite: '本次没有新增折痕。',
    kifuRunFailed: '补折未确认成功，请重新扫描检查折痕。',
    kifuNotStarted: '未启动补折子代理。',
    kifuUnavailableBackfill: '当前无法手动补折。',
    kifuDraftFirst: '请先保存或放弃下方的压缩参数草稿，再保存预设。',
    kifu_thresholdRatio: '触发阈值（窗口比例）',
    kifu_firstFoldRatio: '首折阈值（窗口比例）',
    kifu_headroomTokens: '压力余量 (tok)',
    kifu_retainRatio: '尾部保留比例',
    kifu_maxTokens: '摘要输出上限 (tok)',
    kifu_auto: '自动压缩',
    kifu_autoArchiveBackfill: '自动补折归档会话（可能付费）',
    kifu_summaryMode: '摘要方式',
    kifu_growthFloorTokens: '最小增长量 (tok)',
    kifu_minFoldTokens: '最小折叠量 (tok)',
    kifu_hotLedger: '注入热清单',
    kifu_hotLedgerMaxTokens: '热清单预算 (tok)',
    kifu_hotLedgerReplace: '替换旧清单',
    kifu_transposition: '检测重复状态',
    kifu_tier2After: '检查点合并阈值',
    kifu_closeoutFold: '归档时收尾折叠',
    kifu_closeoutMinEvents: '收尾最少事件数',
    kifu_closeoutTimeoutMs: '收尾超时 (ms)',
    kifu_closeoutMaxFoldTokens: '收尾单段上限 (tok)',
    kifu_queryRecall: '按问题召回代码证据（实验）',
    kifu_hybrid: '规则与模型',
    kifu_hotLedgerMarkers: '清单标记',
    kifu_semantic: '显示含义',
    kifu_terse: '精简',
    kifu_off: '关闭',
    kifuLoadError: '棋谱读取失败，请重新扫描。',
    kifu_rules: '仅规则',
    kifu_llm: '仅模型',
    aboutTab: '关于',
    aboutEyebrow: 'DSH 插件',
    aboutTagline: '让核心工具常驻，把长尾工具收进一个工具箱，把上下文留给真正重要的事。',
    aboutVersion: '版本',
    aboutLicense: 'MIT 协议',
    aboutGithub: 'GitHub 仓库',
    aboutStarCta: '去 GitHub 点个 Star',
    aboutStarBadge: '求一个 Star ⭐',
    aboutIntro: 'dsh-lazy-tools 为 DeepSeek Harness 提供按需工具加载、可视化放行面板、调用统计、工作区规则、本地输出压缩与内置棋谱，并附带可配置的「破甲模式」预设与拒绝重锚。核心工具始终直接可用，其余工具留在工具箱里按需发现；兼容 DSH 0.2 / 0.3 的原生调用与 PTC 模式，不改变会话习惯。',
    aboutBadgeModes: '原生 + PTC 模式',
    aboutBadgeHost: 'DSH 0.2 / 0.3',
    aboutFeaturesTitle: '它能做什么',
    aboutFeatureCoreTitle: '核心工具常驻',
    aboutFeatureCore: '常用工具直接调用，长尾工具与低频 MCP 工具收进 toolbox 按需发现，避免模型绕路。',
    aboutFeaturePanelTitle: '精细放行面板',
    aboutFeaturePanel: '按插件、功能分类、工具分组或 Agent 预设调整放行范围，查看提示词占比、风险提醒与收纳建议。',
    aboutFeatureStatsTitle: '调用统计与推荐',
    aboutFeatureStats: '按轮次与会话统计真实调用，识别从未下发给模型的工具，并给出放行或收纳建议。',
    aboutFeatureOutputTitle: '输出压缩与回看',
    aboutFeatureOutput: '本地精简测试、构建、Git 与搜索输出；支持链式与管道命令，保留关键信息并可回看原文。',
    aboutFeatureWorkspaceTitle: '工作区规则',
    aboutFeatureWorkspace: '用 projects 与 noDefer 为不同项目目录设置独立规则，进入对应目录后自动生效。',
    aboutFeatureRuntimeTitle: '运行时识别',
    aboutFeatureRuntime: '运行时自动放行 UI、图片与上下文压缩工具，后装的插件无需等待本插件更新也能生效。',
    aboutFeatureCompatTitle: '技能与操作卡片',
    aboutFeatureCompat: '保留原生 skill 与 propose_action 路径，MCP 加载器、条件工具和宿主路由工具同样保持可用。',
    aboutFeatureModesTitle: '双模式与破甲预设',
    aboutFeatureModes: '兼容 DSH 0.2 / 0.3：原生模式直接调用常驻工具，PTC 模式通过 run_code 使用同一套按需工具；破甲预设支持分层提示词、提示词文件与拒绝重锚。',
    aboutStarTitle: '喜欢这个插件？',
    aboutStarText: '如果 dsh-lazy-tools 帮到了你，欢迎到 GitHub 仓库主页点一个 Star，让更多人发现它。',
    aboutStarRepo: 'github.com/Chsw-CC/dsh-lazy-tools',
    aboutLinksTitle: '更多链接',
    aboutIssues: '问题反馈',
    aboutChangelog: '更新日志',
    aboutMarket: '插件市场',
    aboutQqTitle: 'QQ 交流群',
    aboutQqAlt: 'dsh-lazy-tools QQ 交流群二维码',
    aboutQqLabel: 'QQ 群号',
    aboutQqNumber: '1109770369',
    aboutQqText: '扫码或搜索群号加入交流群，遇到问题、想提建议都欢迎来聊。',
    aboutQqCopy: '复制群号',
    aboutQqCopied: '已复制群号',
    aboutQqCopyFailed: '请手动复制群号',
    aboutQqScan: '打开 QQ 扫一扫加入群聊',
    aboutFooter: '为 DeepSeek Harness 打造 · MIT License · 破甲机制参考 无限N代 (Minglink)',
  }
  const en = {
    title: 'Tool access',
    description: 'Available tools can be called directly. Deferred tools are available through the toolbox. Access changes apply to new sessions.',
    search: 'Search plugins, tools or descriptions',
    loading: 'Loading…',
    empty: 'No matching results',
    failed: 'Could not load tools',
    saveFailed: 'Could not save',
    saving: 'Saving…',
    saved: 'Saved. This session keeps its selection. Start a new session to apply changes without restarting.',
    eager: 'Allow',
    lazy: 'Defer',
    allLazy: 'Defer all',
    quickTidy: 'Quick tidy',
    quickTidyHint: 'Direct when hint share exceeds 50% or deferral is restricted; above 35% follows usage frequency; the rest are deferred.',
    quickTidyDone: 'Quick tidy applied: {lazy} deferred, {eager} kept direct.',
    quickTidyNone: 'No access settings need changing.',
    quickTidyNeedScheme: 'This preset inherits the default scheme. Add a custom scheme before using Quick tidy.',
    reset: 'Reset',
    resetDone: 'Deployment settings restored.',

    denied: 'Panel access expired. Restore access and rescan.',
    unavailable: 'This preset is unavailable. Rescan to update the list.',
    mixedSample: 'Advice covers adjustable tools only',
    whyShare: 'High session share',
    tipsThreshold: 'After 5 turns or 3 sessions, frequent use starts at 25% of turns or 50% of sessions. In one session, a 20% share of at least 5 calls favors direct access. Files, code and session tools have lower thresholds.',
    tools: 'tools',
    stateEager: 'Available',
    stateLazy: 'Deferred',
    statePartial: 'Partially available',
    source: 'source',
    originLocal: 'Local development',
    originBundled: 'Built-in',
    originUnknown: 'Unknown',
    sources: 'Manage plugins',
    groupsTab: 'Tool groups',
    showTools: 'Show tool details',
    hideTools: 'Hide tool details',
    assignGroup: 'Assign group source',
    selectPlugin: 'Select plugin',
    editSource: 'Edit source',
    automaticSource: 'Automatic',
    manualSource: 'Manually assigned',
    inferredSource: 'Inferred from source',
    runtimeSource: 'Matched at runtime',
    dshOfficial: 'Official DSH component',
    unknownSource: 'Unknown source',
    ambiguousSource: 'Conflicting sources',
    allEager: "Allow all",
    noTools: 'No global tools matched',
    installedOnly: 'Installed, outside the current composition',
    sessionTools: 'session-scoped tools',
    toolboxEntry: 'Toolbox entry',
    rescan: 'Rescan',
    lessDescription: "Collapse description",
    moreDescription: "Expand description",
    translated: "Machine translated",
    translationExcerpt: "Machine-translated excerpt",
    showOriginal: "Show original",
    translateChinese: "Translate to Chinese",
    translating: "Translating…",
    translationUnavailable: "Set a default model in DSH first",
    translationForbidden: "Open the panel in an authenticated DSH page",
    translationBusy: "Translations are busy. Try again shortly.",
    translationFailed: "Translation failed. Try again.",
    noTranslationText: "No description to translate",
    noDescription: 'No plugin description available',
    noToolDescription: 'No tool description available',
    protectedTool: 'Protected',
    hostDeferredTool: 'Deferred by DSH',
    notSent: 'Not sent to the model',
    hideUnavailable: 'Hide tools not sent',
    showUnavailable: 'Show tools not sent',
    noDeferral: 'Cannot be deferred',
    notSentHint: 'Agents in this scope do not offer this tool to the model. It adds no discovery hints or estimated prompt tokens.',
    protectedHint: 'Core, UI, image, compression, direct-only and deferLoading tools are host-managed.',
    categoryTab: "Functions",
    category: "Function",
    categoryHint: "Set access by function, then fine-tune individual tools. Protected tools remain direct.",
    cat_files: "Files & editing",
    cat_code: "Code & shell",
    cat_research: "Search & research",
    cat_browser: "Browser & desktop",
    cat_session: "Sessions & agents",
    cat_media: "Images & media",
    cat_interface: "Interactive UI",
    cat_office: "Documents & office",
    cat_host: "Host & extensions",
    cat_data: "Data & analytics",
    cat_other: "Other tools",
    presetLabel: "Agent preset",
    scheme: 'Access scheme',
    globalRules: 'Default scheme',
    allPresets: 'All presets',
    presetInherited: 'Uses defaults',
    presetCustom: 'Custom scheme',
    presetNote: 'Only this preset changes. Unspecified tools inherit the default scheme.',
    schemeDefault: 'Every Agent preset without a custom scheme uses the default scheme.',
    schemeAdd: 'Add scheme',
    schemePick: 'Choose Agent preset',
    schemePending: 'Loading active DSH presets…',
    schemeNoChoices: 'No active presets left to add.',
    schemeSave: 'Add preset',
    schemeRemove: 'Delete scheme',
    schemeConfirm: 'Confirm deletion',
    schemeQuestion: 'Delete the scheme for “{name}”? New sessions will inherit defaults. The DSH preset and usage history are kept.',
    schemeCreated: 'Scheme added. Unspecified tools follow the default scheme.',
    schemeRemoved: 'Scheme deleted. New sessions for this preset will use the default scheme.',
    schemeChanged: 'This preset is unavailable or already configured. Reload the list.',
    schemeError: 'Cannot read DSH presets right now. Try again.',
    schemeReload: 'Reload list',
    schemeCancel: 'Cancel',
    untitled: 'Untitled session',
    presetMismatch: "Could not verify the selected preset. Rescan to refresh.",
    usageTurn: "Turn",
    turnIndex: "Turn {n}",
    recentTurn: "Latest",
    turnRate: "Turn reach",
    sessionRate: "Session reach",
    turnShare: "Turn share",
    sessionShare: "Session share",
    usageVote: "Advice",
    tipKeep: "Keep direct",
    tipLazy: "Defer",
    tipWait: "Observe",
    tipProtected: "Protected",
    whyRisk: "Direct call required",
    whyCost: "High hint cost",
    whyOften: "Frequent use",
    whyBurst: "Heavy use this turn",
    whySparse: "Occasional use",
    whyNew: "Few observations",
    whyMid: "Moderate use",
    whyZero: "No recent calls",
    whyAuto: "Keep direct",
    whyCore: "Frequent core workflow",
    whyUnknown: "Not in inventory",
    tipsGuide: "How to read these numbers",
    tipsHelp: "Across sessions, reach counts turns and sessions using a tool, including quiet turns in the totals. In a session, shares divide tool calls by all calls for the chosen turn or session. A dash means no denominator.",
    tipsRule: "Advice considers function, usage, protection, direct-call risks and hint costs. It never changes access automatically.",
    usageTab: 'Tool calls',
    usageSession: 'Session',
    usageAll: 'All sessions',
    usageEmpty: 'No tool calls yet',
    usageHint: 'Kept across reloads: up to 100 recent sessions and the last 100 turns per session. Choose a session for turn details.',
    usageSearch: 'Search tools or sources',
    usageCount: 'Calls',
    usageSummary: '{tools} tools · {calls} calls',
    usageCalls: 'Calls · {calls}',
    share: 'Hint size',
    scopeShare: 'Of deferrable tools',
    allShare: 'Of all definitions',
    ratioBasis: 'Maximum hint for one matching turn divided by tool definition size. No match adds no hint.',
    hintsOff: 'Automatic hints off',
    noEstimate: 'Estimate unavailable',
    notApplicable: 'Not applicable',
    riskTitle: 'Deferral risk',
    skipTitle: 'Protected',
    riskImage: 'Programs that read only the text field may miss images.',
    riskUi: 'Deferring may prevent the interface or interaction from opening.',
    riskContext: 'Deferring may prevent context compression or recovery.',
    riskSession: 'DSH may not find this tool when calling it by name.',
    skipTool: 'Bulk deferral skips this tool.',
    skipCount: 'Bulk deferral will skip {n} protected.',
    riskCount: 'Keep {n} direct.',
    riskHost: 'Deferring this host-managed entry may prevent DSH from calling it.',
    riskMixed: 'Several features may be affected. Expand for details.',
    keepDirect: 'Keep this tool direct.',
    hintShare: 'Hint vs. tool size',
    hintCost: 'Hint up to ~{hint} tokens · Tool definitions {size} tokens',
    hintBasis: 'One matching turn’s hint divided by the combined schemas of adjustable tools in this scope. No hint is added without a match.',
    overCost: 'The hint is larger. Keep direct.',
    highCost: 'Little saved. Keep direct.',
    mediumCost: 'Keep direct if used often.',
    lowCost: 'Consider deferring occasional tools.',
    riskyCost: 'Keep at-risk tools direct.',
    nativeSkill: 'Native skill loader',
    nativeCard: 'Conditional access via DSH',
    missingSkill: 'No global skill tool',
    missingSkillHint: 'This session needs a native skill loader to activate cards. Reading instructions in the toolbox cannot activate one.',
    nativeSkillHint: 'Call the native skill tool directly so DSH records the load for this turn.',
    nativeCardHint: 'Load the matching skill directly in the main conversation this turn. Reading instructions in the toolbox cannot activate a card.',
    sourceHint: "Allow or defer each plugin as a whole. Protected tools remain available.",
    suggestedTools: 'Tool sources to review',
    confirmSuggestions: 'Confirm these sources',
    repository: 'Project homepage',
    access: 'Tool access setting',
    outputTab: "Output",
    outputHint: "Only long text shown to the model is condensed. Arguments, returned values and exit status stay intact.",
    outputEnabled: "Compress tool output",
    outputMin: "Minimum characters",
    outputInclude: "Include only",
    outputExclude: "Exclude",
    outputDefault: "Leave empty for built-in tools",
    outputNames: "Separate tool names with commas. Exclusions take precedence and can end in * for a prefix match.",
    outputThreshold: "Applies only when the rendered result saves at least 20%. Use the ID in the footer to retrieve the original in this session. Up to 8 results per agent for 15 minutes.",
    outputApply: "Save and apply",
    outputSaved: "Updated for the next tool call.",
    outputReset: "Reset output settings",
    outputLocked: "Output compression is disabled by the deployment.",
    outputStats: "Since startup",
    outputCount: "Compressed outputs",
    outputBefore: "Original tokens",
    outputAfter: "Shown tokens",
    outputSavedTokens: "Est. net saved",
    outputRecall: "Recalls",
    outputEmpty: "No output compressed since startup. Only text shown to the model that meets the savings threshold counts. In run_code, print complete results in separate inspect() calls.",
    outputEstimate: "Each compressed section counts once. Estimates deduct recalled text. Statistics contain only counts, never commands or logs.",
    outputTool: "Tool",
    outputInvalid: "Use a whole number between 256 and 65536.",
    ptcSlimTitle: "PTC SDK output types",
    ptcSlimOff: "Off. Set ptcSlim: dry or on in the deployment config to enable it.",
    ptcSlimDry: "Dry run: counts foldable output types without rewriting the system prompt.",
    ptcSlimOn: "On: folds tools:sdk ToolOutputMap into an unknown mapped type.",
    ptcSlimFoldable: "Foldable renders",
    ptcSlimApplied: "Folded renders",
    ptcSlimSavedChars: "Chars saved (total)",
    ptcSlimHint: "ToolArgsMap, tool descriptions and call signatures stay intact; other prompt sections, tool declarations and runtime behavior are unchanged.",
    adaptiveTitle: "Adaptive resident tuning",
    adaptiveOff: "Off. Set adaptive.enabled: true in the deployment config to enable it (dry run by default).",
    adaptiveDry: "Dry run: shows candidates and reasons without changing resident tools.",
    adaptiveOn: "On: promotes recently used tools and withdraws automatic promotions that went idle.",
    adaptiveRefresh: "Rescan",
    adaptiveClear: "Clear results",
    adaptiveEmpty: "No scan result yet. Rescan reads only local session logs from the last 30 days.",
    adaptivePromote: "Promote",
    adaptiveDemote: "Withdraw",
    adaptiveKeep: "Keep",
    adaptiveInsufficient: "Insufficient samples",
    adaptiveRecent: "recent",
    adaptiveHistory: "history",
    kifuTab: 'Built-in Kifu',
    kifuHint: 'Kifu compresses conversation context. It is off by default. Select the Agent presets that should use it, or clear all selections and save to turn it off.',
    kifuCost: 'Summaries and session closeout may incur model charges. Automatic backfill of archived sessions is off by default.',
    kifuEffect: 'Changes apply to new or reopened Agents. Running Agents keep their settings until reopened.',
    kifuSettings: 'You can also list preset IDs in kifuPresets in the plugin settings.',
    kifuLocked: 'This host does not support editing Kifu settings here.',
    kifuUnavailable: 'Preset unavailable, host unsupported or another compression backend in use',
    kifuInactive: 'Configured, not yet active',
    kifuActive: 'Currently active',
    kifuEmpty: 'No Agent presets available.',
    kifuConflict: 'Presets changed. Discard the draft and select again.',
    kifuApply: 'Save Kifu settings',
    kifuDiscard: 'Discard draft',
    kifuSaved: 'Kifu settings saved.',
    kifuOverview: 'Kifu overview',
    kifuSession: 'View session',
    kifuAll: 'All sessions',
    kifuNoRecords: 'No records found. You can set the directory for existing records in plugin settings.',
    kifuCustom: 'Custom directory',
    kifuDefault: 'Default directory',
    kifuSkipped: 'Skipped',
    kifuPartial: 'Some records are incomplete. Totals may be low.',
    kifuOff: 'No active presets',
    kifuToday: 'Folds today',
    kifuSessions: 'Sessions today',
    kifuShadowed: 'Tokens hidden today',
    kifuUsd: 'Est. today (USD)',
    kifuPriced: 'Priced folds',
    kifuTruncated: 'Truncated outputs',
    kifuClipped: 'Clipped inputs',
    kifuNodes: 'Nodes',
    kifuEdges: 'Edges',
    kifuFailures: 'Failures',
    kifuResolved: 'Resolved',
    kifuFolds: 'Total folds',
    kifuLatest: 'Last updated',
    kifuMarks: 'Recent folds',
    kifuNoMarks: 'No folds yet.',
    kifuPressure: 'Context pressure',
    kifuArchive: 'Archive backfill',
    kifuChars: 'Summary characters',
    kifuTokens: 'Input / output / total tokens',
    kifuParams: 'Compression settings and summary model',
    kifuParamSave: 'Save parameters',
    kifuDefaults: 'Restore defaults',
    kifuUnsaved: 'Unsaved changes.',
    kifuInvalid: 'Check the ranges and keep the retained fraction below the trigger threshold.',
    kifuRouteError: 'Enter both provider and model, or leave both blank.',
    kifuChanged: 'Settings changed. Discard the draft to load the latest settings.',
    kifuRoute: 'Summary model',
    kifuFollow: 'Use the session model',
    kifuProvider: 'Provider ID',
    kifuModel: 'Model ID',
    kifuBackfill: 'Manual backfill',
    kifuOnce: 'Model for this run only',
    kifuConfigured: 'Use the saved summary model or DSH default',
    kifuConfirm: 'I confirm scanning the entire Kifu directory across all sessions. Each run automatically selects at most one session and folds one segment. Model charges may apply.',
    kifuRun: 'Start backfill',
    kifuRunning: 'Backfilling…',
    kifuNoDebt: 'No sessions need backfill.',
    kifuWritten: 'One fold was written.',
    kifuNoWrite: 'No new fold was written.',
    kifuRunFailed: 'Backfill could not be confirmed. Rescan to check the folds.',
    kifuNotStarted: 'The backfill agent did not start.',
    kifuUnavailableBackfill: 'Manual backfill is unavailable.',
    kifuDraftFirst: 'Save or discard the compression draft below before saving presets.',
    kifu_thresholdRatio: 'Trigger threshold (window fraction)',
    kifu_firstFoldRatio: 'First fold (window fraction)',
    kifu_headroomTokens: 'Headroom (tokens)',
    kifu_retainRatio: 'Retained tail fraction',
    kifu_maxTokens: 'Summary output limit (tokens)',
    kifu_auto: 'Automatic compression',
    kifu_autoArchiveBackfill: 'Auto-backfill archived sessions (may incur charges)',
    kifu_summaryMode: 'Summary method',
    kifu_growthFloorTokens: 'Minimum growth (tokens)',
    kifu_minFoldTokens: 'Minimum fold size (tokens)',
    kifu_hotLedger: 'Inject hot ledger',
    kifu_hotLedgerMaxTokens: 'Hot ledger budget (tokens)',
    kifu_hotLedgerReplace: 'Replace previous ledger',
    kifu_transposition: 'Detect repeated states',
    kifu_tier2After: 'Checkpoint merge threshold',
    kifu_closeoutFold: 'Fold on archive',
    kifu_closeoutMinEvents: 'Minimum closeout events',
    kifu_closeoutTimeoutMs: 'Closeout timeout (ms)',
    kifu_closeoutMaxFoldTokens: 'Closeout segment limit (tokens)',
    kifu_queryRecall: 'Recall code by query (experimental)',
    kifu_hybrid: 'Rules and model',
    kifu_hotLedgerMarkers: 'Ledger markers',
    kifu_semantic: 'Semantic',
    kifu_terse: 'Terse',
    kifu_off: 'Off',
    kifuLoadError: 'Could not read Kifu records. Please rescan.',
    kifu_rules: 'Rules only',
    kifu_llm: 'Model only',
    aboutTab: 'About',
    aboutEyebrow: 'DSH plugin',
    aboutTagline: 'Keep core tools at hand, tuck the long tail into a toolbox, and save context for what matters.',
    aboutVersion: 'Version',
    aboutLicense: 'MIT License',
    aboutGithub: 'GitHub repository',
    aboutStarCta: 'Star on GitHub',
    aboutStarBadge: 'Leave a Star',
    aboutIntro: 'dsh-lazy-tools brings on-demand tool loading, a visual access panel, usage insights, workspace rules, local output compression and bundled Kifu to DeepSeek Harness, with a configurable purge preset and refusal re-anchor. Core tools stay directly available while the long tail waits in the toolbox, across native and PTC modes on DSH 0.2 / 0.3.',
    aboutBadgeModes: 'Native + PTC',
    aboutBadgeHost: 'DSH 0.2 / 0.3',
    aboutFeaturesTitle: 'What it does',
    aboutFeatureCoreTitle: 'Core tools stay native',
    aboutFeatureCore: 'Frequently used tools are called directly; the long tail and low-frequency MCP tools stay discoverable through one toolbox entry.',
    aboutFeaturePanelTitle: 'Fine-grained access panel',
    aboutFeaturePanel: 'Adjust access by plugin, category, tool group or agent preset, with prompt-share estimates, risk notes and deferral advice.',
    aboutFeatureStatsTitle: 'Usage stats and advice',
    aboutFeatureStats: 'Track real calls by turn and session, spot tools a session never sends to the model, and get access recommendations.',
    aboutFeatureOutputTitle: 'Output compression and recall',
    aboutFeatureOutput: 'Condense test, build, Git and search output locally; chained and piped commands are supported and the original stays one recall away.',
    aboutFeatureWorkspaceTitle: 'Workspace rules',
    aboutFeatureWorkspace: 'Use projects and noDefer to give each project directory its own rules that apply automatically inside it.',
    aboutFeatureRuntimeTitle: 'Runtime classification',
    aboutFeatureRuntime: 'UI, image and context-compression tools stay available automatically, including plugins installed later.',
    aboutFeatureCompatTitle: 'Skills and action cards',
    aboutFeatureCompat: 'Keep native skill and propose_action paths intact, along with MCP loaders, conditional tools and host-routed tools.',
    aboutFeatureModesTitle: 'Dual mode + purge preset',
    aboutFeatureModes: 'Works on DSH 0.2 / 0.3: native mode calls eager tools directly, while PTC mode reuses the same on-demand tools through run_code; the purge preset adds layered prompts, prompt files and refusal re-anchor.',
    aboutStarTitle: 'Enjoying the plugin?',
    aboutStarText: 'If dsh-lazy-tools saves you tokens, a Star on the GitHub repository helps more people find it.',
    aboutStarRepo: 'github.com/Chsw-CC/dsh-lazy-tools',
    aboutLinksTitle: 'More links',
    aboutIssues: 'Issues',
    aboutChangelog: 'Changelog',
    aboutMarket: 'Plugin market',
    aboutQqTitle: 'QQ group',
    aboutQqAlt: 'dsh-lazy-tools QQ group QR code',
    aboutQqLabel: 'QQ group number',
    aboutQqNumber: '1109770369',
    aboutQqText: 'Scan the code or search the group number to join the chat. Questions and ideas are welcome.',
    aboutQqCopy: 'Copy group number',
    aboutQqCopied: 'Group number copied',
    aboutQqCopyFailed: 'Copy it manually',
    aboutQqScan: 'Scan with QQ to join',
    aboutFooter: 'Made for DeepSeek Harness · MIT License · Purge mechanics inspired by 无限N代 (Minglink)',
  }

  const panelCss = `
      .dsh-lazy-tools {
        height: 100%;
        min-height: 0;
        max-width: 1320px;
        box-sizing: border-box;
        margin-inline: auto;
        padding: clamp(12px, 2vw, 24px);
        display: flex;
        flex-direction: column;
        gap: 12px;
        --lazy-line: color-mix(in srgb, currentColor 19%, transparent);
        --lazy-surface: color-mix(in srgb, Canvas 76%, transparent);
        --lazy-accent: #23695e;
      }

      .dsh-lazy-tools h2, .dsh-lazy-tools h3, .dsh-lazy-tools h4, .dsh-lazy-tools p {
        margin: 0;
      }

      .dsh-lazy-tools .lazy-heading {
        font-size: clamp(21px, 2.3vw, 28px);
        font-weight: 650;
        letter-spacing: -.025em;
      }

      .dsh-lazy-tools .lazy-hint, .dsh-lazy-tools .lazy-meta {
        font-size: 12px;
        line-height: 1.55;
        color: color-mix(in srgb, currentColor 80%, transparent);
        overflow-wrap: anywhere;
      }

      .dsh-lazy-tools .lazy-toolbar, .dsh-lazy-tools .lazy-card-head, .dsh-lazy-tools .lazy-source, .dsh-lazy-tools .lazy-footer {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        min-width: 0;
      }

      .dsh-lazy-tools .lazy-toolbar {
        justify-content: space-between;
        flex: none;
        gap: 10px;
      }

      .dsh-lazy-tools .lazy-search {
        flex: 1 1 235px;
        min-width: 0;
        min-height: 36px;
        border-radius: 9px;
        padding: 5px 11px;
        background: var(--lazy-surface);
        border: 1px solid var(--lazy-line);
        color: inherit;
        font: inherit;
      }

      .dsh-lazy-tools :is(button, select, summary) {
        font: inherit;
        color: inherit;
        cursor: pointer;
      }

      .dsh-lazy-tools :is(button, select, input, summary, a):focus-visible {
        outline: 2px solid #62aa9b;
        outline-offset: 2px;
      }

      .dsh-lazy-tools button:disabled {
        cursor: default;
        opacity: .48;
      }

      .dsh-lazy-tools .lazy-button, .dsh-lazy-tools .lazy-select {
        font-size: 12px;
        padding: 5px 10px;
        min-height: 30px;
        border-radius: 8px;
        border: 1px solid var(--lazy-line);
        background: var(--lazy-surface);
      }

      .dsh-lazy-tools .lazy-select {
        max-width: 100%;
        color-scheme: inherit;
      }

      .dsh-lazy-tools .lazy-segment {
        display: inline-flex;
        flex-wrap: wrap;
        max-width: 100%;
        box-sizing: border-box;
        flex: none;
        padding: 2px;
        gap: 2px;
        border: 1px solid var(--lazy-line);
        border-radius: 10px;
        background: color-mix(in srgb, currentColor 6%, transparent);
      }

      .dsh-lazy-tools .lazy-segment button {
        border: 0;
        background: transparent;
        min-height: 27px;
        padding: 4px 11px;
        border-radius: 7px;
        font-size: 12px;
        white-space: nowrap;
      }

      .dsh-lazy-tools .lazy-segment button[aria-pressed=true] {
        background: var(--lazy-accent);
        color: #fff;
      }

      .dsh-lazy-tools .lazy-grid {
        flex: 1 1 auto;
        min-height: 0;
        overflow: auto;
        overscroll-behavior: contain;
        display: grid;
        align-content: start;
        align-items: start;
        grid-template-columns: repeat(auto-fit, minmax(min(100%, 365px), 1fr));
        gap: 12px;
        padding: 2px 3px 12px;
      }

      .dsh-lazy-tools .lazy-card {
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 10px;
        padding: clamp(12px, 1.55vw, 20px);
        border: 1px solid var(--lazy-line);
        border-radius: 16px;
        background: linear-gradient(155deg, color-mix(in srgb, currentColor 5%, transparent), transparent 65%), var(--lazy-surface);
        backdrop-filter: blur(16px) saturate(135%);
        box-shadow: inset 0 1px 0 rgba(255, 255, 255, .14), 0 5px 18px rgba(0, 0, 0, .08);
      }

      .dsh-lazy-tools .lazy-card-head {
        justify-content: space-between;
      }

      .dsh-lazy-tools .lazy-card-title {
        min-width: 0;
        font-size: 15px;
        line-height: 1.35;
        font-weight: 640;
        overflow-wrap: anywhere;
      }

      .dsh-lazy-tools .lazy-version {
        font: 11px/1.5 ui-monospace, monospace;
        white-space: nowrap;
      }

      .dsh-lazy-tools .lazy-source a {
        color: inherit;
        text-underline-offset: 3px;
      }

      .dsh-lazy-tools .lazy-origin {
        padding: 2px 7px;
        border: 1px solid var(--lazy-line);
        border-radius: 6px;
      }

      .dsh-lazy-tools .lazy-description {
        font-size: 13px;
        line-height: 1.65;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
      }

      .dsh-lazy-tools .lazy-intro {
        display: flex;
        flex-direction: column;
        gap: 6px;
      }

      .dsh-lazy-tools .lazy-footer {
        justify-content: space-between;
        border-top: 1px solid var(--lazy-line);
        padding-top: 10px;
      }

      .dsh-lazy-tools .lazy-tool-list {
        display: grid;
        gap: 8px;
        min-width: 0;
      }

      .dsh-lazy-tools .lazy-tool {
        padding: 10px 12px;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 8px;
        border: 1px solid var(--lazy-line);
        border-radius: 11px;
        background: color-mix(in srgb, currentColor 4%, transparent);
      }

      .dsh-lazy-tools .lazy-tool-title {
        font: 600 12px/1.55 ui-monospace, monospace;
        overflow-wrap: anywhere;
        min-width: 0;
      }
      .dsh-lazy-tools .lazy-unavailable {
        flex: none;
        font: 600 11px/1.6 system-ui, sans-serif;
        border: 1px solid var(--lazy-line);
        border-radius: 6px;
        padding: 1px 7px;
        background: color-mix(in srgb, currentColor 7%, transparent);
      }


      .dsh-lazy-tools .lazy-tool .lazy-footer {
        padding-top: 8px;
      }

      .dsh-lazy-tools .lazy-advice {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        gap: 2px 8px;
        padding: 6px 9px;
        border-inline-start: 3px solid;
        border-radius: 4px;
        background: color-mix(in srgb, currentColor 7%, transparent);
        font-size: 12px;
        line-height: 1.5;
        overflow-wrap: anywhere;
        font-variant-numeric: tabular-nums;
        text-wrap: balance;
      }
      .dsh-lazy-tools .lazy-advice > strong { flex-basis: 100%; }
      .dsh-lazy-tools :is(.lazy-advice, .lazy-share)[data-tone=red] { color: light-dark(#b11e30, #ff9ca5); }
      .dsh-lazy-tools :is(.lazy-advice, .lazy-share)[data-tone=purple] { color: light-dark(#7533ab, #d5adff); }
      .dsh-lazy-tools :is(.lazy-advice, .lazy-share)[data-tone=orange] { color: light-dark(#a04700, #ffb575); }
      .dsh-lazy-tools :is(.lazy-advice, .lazy-share)[data-tone=green] { color: light-dark(#107043, #7fdfad); }

      .dsh-lazy-tools .lazy-review[open] summary {
        margin-bottom: 5px;
      }

      .dsh-lazy-tools .lazy-review .lazy-button {
        margin-top: 6px;
      }

      .dsh-lazy-tools .lazy-message {
        font-size: 12px;
        min-height: 1.4em;
        overflow-wrap: anywhere;
      }

      .dsh-lazy-tools .lazy-error {
        color: var(--text-error, #c54f51);
      }

      .dsh-lazy-tools .lazy-description-preview {
        display: -webkit-box;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 3;
        overflow: hidden;
      }

      .dsh-lazy-tools .lazy-description-actions {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 3px 12px;
        min-width: 0;
      }

      .dsh-lazy-tools .lazy-text-button {
        padding: 3px 0;
        border: 0;
        background: none;
        text-decoration: underline;
        text-underline-offset: 3px;
        font-size: 12px;
        color: inherit;
      }

      .dsh-lazy-tools .lazy-tool-rows {
        display: grid;
        min-width: 0;
        gap: 8px;
        max-height: 420px;
        overflow: auto;
      }

      .dsh-lazy-tools [hidden] { display: none !important; }
      .dsh-lazy-tools .lazy-output {
        overflow: auto;
        min-height: 0;
        display: grid;
        grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
        align-items: start;
        gap: 14px;
        padding: 2px 3px 12px;
        container-type: inline-size;
      }
      .dsh-lazy-tools .lazy-output label {
        display: grid;
        gap: 5px;
        font-size: 13px;
        font-weight: 550;
      }
      .dsh-lazy-tools .lazy-output label.lazy-check { display: flex; align-items: center; font-size: 15px; }
      .dsh-lazy-tools .lazy-output input[type=checkbox] { accent-color: var(--lazy-accent); width: 18px; height: 18px; }
      .dsh-lazy-tools .lazy-output input.lazy-search { width: 100%; box-sizing: border-box; font-weight: 400; }
      .dsh-lazy-tools .lazy-output .lazy-button:is([data-action=save-output], [data-action=save-kifu]) { color: #fff; background: var(--lazy-accent); }
      .dsh-lazy-tools .lazy-kifu label { padding-block: 8px; border-bottom: 1px solid var(--lazy-line); overflow-wrap: anywhere; }
      .dsh-lazy-tools .lazy-kifu input { flex: none; }
      .dsh-lazy-tools .lazy-kifu .lazy-hint { display: block; font-weight: 400; }
      .dsh-lazy-tools [data-control=kifu] { align-content: start; overflow-wrap: anywhere; }
      .dsh-lazy-tools [data-control=kifu] :is(label, input, select) { min-width: 0; }
      .dsh-lazy-tools [data-control=kifu] input[type=checkbox] { flex: none; }
      .dsh-lazy-tools [data-control=kifu] summary { padding-block: 4px; font-weight: 600; }
      .dsh-lazy-tools [data-control=kifu] progress { width: 100%; height: 6px; accent-color: var(--lazy-accent); }
      .dsh-lazy-tools .lazy-kifu-stack { display: grid; grid-template-columns: minmax(0,1fr); gap: 10px; }
      .dsh-lazy-tools details > .lazy-kifu-stack { margin-top: 10px; }
      .dsh-lazy-tools .lazy-kifu-fields { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,220px),1fr)); align-items: center; gap: 14px; }
      .dsh-lazy-tools .lazy-kifu-fields .lazy-select { width: 100%; min-height: 36px; }
      .dsh-lazy-tools .lazy-kifu-fields label.lazy-check { font-size: 13px; }
      .dsh-lazy-tools [data-control=kifu] .lazy-metrics { grid-template-columns: repeat(auto-fit,minmax(min(100%,125px),1fr)); }
      .dsh-lazy-tools [data-control=kifu] .lazy-metrics strong { font-variant-numeric: tabular-nums; }
      .dsh-lazy-tools [data-control=kifu-marks] { max-height: 40vh; overflow: auto; }
      .dsh-lazy-tools [data-control=kifu-marks] article { padding-block: 8px; border-top: 1px solid var(--lazy-line); font-size: 13px; line-height: 1.6; }
      .dsh-lazy-tools .lazy-metrics { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 10px; }
      .dsh-lazy-tools .lazy-metrics strong { font-size: clamp(18px, 4cqw, 26px); display: block; overflow-wrap: anywhere; }
      .dsh-lazy-tools .lazy-output table { width: 100%; font-size: 12px; border-collapse: collapse; font-variant-numeric: tabular-nums; }
      .dsh-lazy-tools .lazy-output :is(td,th) { padding: 8px 6px; border-bottom: 1px solid var(--lazy-line); text-align: end; }
      .dsh-lazy-tools .lazy-output :is(td,th):first-child { text-align: start; overflow-wrap: anywhere; }
      .dsh-lazy-tools .lazy-output .lazy-scroll { overflow-x: auto; }
      @container (max-width: 770px) {
        .dsh-lazy-tools .lazy-output > .lazy-card { grid-column: 1 / -1; }
      }

      .dsh-lazy-tools .lazy-sessions { display: flex; gap: 6px 12px; align-items: center; flex-wrap: wrap; }
      .dsh-lazy-tools .lazy-sessions label { display: flex; align-items: center; gap: 8px; min-width: 0; white-space: nowrap; }
      .dsh-lazy-tools .lazy-sessions select { min-width: 0; max-width: min(34em, 64vw); text-overflow: ellipsis; }
      .dsh-lazy-tools .lazy-sessions strong, .dsh-lazy-tools .lazy-figures { font-variant-numeric: tabular-nums; }
      .dsh-lazy-tools .lazy-figures { display: flex; gap: 3px 10px; flex-wrap: wrap; align-items: baseline; }
      .dsh-lazy-tools .lazy-count { margin-inline-start: auto; }
      .dsh-lazy-tools .lazy-guide { margin: -3px 0 0; max-height: 22vh; overflow: auto; flex: none; }
      .dsh-lazy-tools .lazy-guide summary { width: fit-content; cursor: pointer; }
      .dsh-lazy-tools .lazy-guide p { max-width: 88ch; margin: 4px 0; }
      .dsh-lazy-tools .lazy-usage-line { display: flex; flex-wrap: wrap; gap: 4px 12px; font-variant-numeric: tabular-nums; }
      .dsh-lazy-tools .lazy-usage-line > span:not(.lazy-vote) > span { font-weight: 650; }
      .dsh-lazy-tools .lazy-vote { font-size: 12px; }
      .dsh-lazy-tools .lazy-vote[data-vote=tipKeep] b { color: light-dark(#88420b, #ffc38d); }
      .dsh-lazy-tools .lazy-vote[data-vote=tipLazy] b { color: light-dark(#117250, #80e3bf); }
      .dsh-lazy-tools .lazy-sessions label { max-width: 100%; }
      .dsh-lazy-tools .lazy-sessions [data-control=session] { max-width: min(26em, 60vw); }
      .dsh-lazy-tools .lazy-sessions [data-control=preset] { max-width: min(21em, 56vw); }
      .dsh-lazy-tools .lazy-scheme-edit {
        padding: 10px 12px;
        border: 1px solid var(--lazy-line);
        background: color-mix(in srgb, currentColor 4%, transparent);
        border-radius: 10px;
        max-height: 27vh;
        overflow: auto;
        flex-shrink: 0;
      }
      .dsh-lazy-tools .lazy-scheme-edit .lazy-hint { flex: 1 1 22em; }
      .dsh-lazy-tools .lazy-scheme-actions { display: inline-flex; flex-wrap: wrap; gap: 6px; }
      .dsh-lazy-tools .lazy-scheme-edit .lazy-scheme-actions { margin-inline-start: auto; }
      .dsh-lazy-tools [data-action=scheme-save] { background: var(--lazy-accent); color: white; }
      .dsh-lazy-tools [data-action=scheme-remove] { color: light-dark(#a32831, #ffacaf); }
      .dsh-lazy-tools [data-action=scheme-confirm] { background: #ac303b; color: white; }
      .dsh-lazy-tools [data-control=scheme-pick] { max-width: min(25em, 48vw); }
      .dsh-lazy-tools .lazy-output.lazy-calls { grid-template-columns: minmax(0, 1fr); }
      .dsh-lazy-tools .lazy-calls table { table-layout: fixed; font-size: 13px; }
      .dsh-lazy-tools .lazy-calls :is(th, td) { overflow-wrap: anywhere; }
      .dsh-lazy-tools .lazy-calls :is(th, td):first-child { width: 29%; }
      .dsh-lazy-tools .lazy-calls :is(th, td):nth-child(4) { width: 23%; text-align: start; padding-inline-start: 18px; }
      .dsh-lazy-tools .lazy-calls td:first-child span { display: block; margin-top: 2px; }
      .dsh-lazy-tools .lazy-calls thead { position: sticky; top: 0; background: Canvas; }
      .dsh-lazy-tools .lazy-calls tbody tr:hover { background: color-mix(in srgb, currentColor 5%, transparent); }
      @container (max-width: 715px) {
        .dsh-lazy-tools .lazy-calls > .lazy-card { padding: 4px 12px; }
        .dsh-lazy-tools .lazy-calls table, .dsh-lazy-tools .lazy-calls tbody { display: block; }
        .dsh-lazy-tools .lazy-calls thead { position: absolute; clip-path: inset(100%); height: 1px; overflow: hidden; }
        .dsh-lazy-tools .lazy-calls tr { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); align-items: center; gap: 7px; padding: 12px 0; }
        .dsh-lazy-tools .lazy-calls tr + tr { border-top: 1px solid var(--lazy-line); }
        .dsh-lazy-tools .lazy-calls tr td:nth-child(n) { width: auto; padding: 0; text-align: start; border: 0; }
        .dsh-lazy-tools .lazy-calls td:first-child { grid-column: 1 / 3; }
        .dsh-lazy-tools .lazy-calls .lazy-decision { grid-row: 3; grid-column: 1 / -1; }
        .dsh-lazy-tools .lazy-calls .lazy-tally { grid-row: 1; grid-column: 3; }
        .dsh-lazy-tools .lazy-calls td[data-label]::before { content: attr(data-label); display: block; color: CanvasText; opacity: .73; font-size: 11px; }
      }


      /* ---------- shared polish ---------- */
      .dsh-lazy-tools .lazy-hero {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 10px 14px;
      }
      .dsh-lazy-tools .lazy-brand {
        display: flex;
        align-items: center;
        gap: 12px;
        min-width: 0;
      }
      .dsh-lazy-tools .lazy-brand-mark {
        display: grid;
        place-items: center;
        flex: none;
        width: 44px;
        height: 44px;
        border-radius: 13px;
        color: #fff;
        background: linear-gradient(140deg, #338f80, var(--lazy-accent) 55%, #16463f);
        box-shadow: 0 7px 18px color-mix(in srgb, var(--lazy-accent) 28%, transparent);
      }
      .dsh-lazy-tools .lazy-brand-copy { display: grid; gap: 3px; min-width: 0; }
      .dsh-lazy-tools .lazy-brand-badge {
        flex: none;
        padding: 4px 9px;
        border-radius: 999px;
        border: 1px solid var(--lazy-line);
        background: var(--lazy-surface);
        font-size: 11px;
        font-weight: 600;
        letter-spacing: .02em;
        font-variant-numeric: tabular-nums;
        color: color-mix(in srgb, currentColor 72%, transparent);
      }
      .dsh-lazy-tools .lazy-button {
        transition: background-color .16s ease, border-color .16s ease, color .16s ease, box-shadow .16s ease, transform .16s ease;
      }
      .dsh-lazy-tools .lazy-button:hover:not(:disabled) {
        border-color: color-mix(in srgb, var(--lazy-accent) 45%, var(--lazy-line));
        background: color-mix(in srgb, var(--lazy-accent) 8%, var(--lazy-surface));
      }
      .dsh-lazy-tools .lazy-button:active:not(:disabled) { transform: translateY(1px); }
      .dsh-lazy-tools .lazy-segment button {
        transition: background-color .16s ease, color .16s ease, box-shadow .16s ease;
      }
      .dsh-lazy-tools .lazy-segment button:hover:not([aria-pressed=true]) {
        background: color-mix(in srgb, currentColor 8%, transparent);
      }
      .dsh-lazy-tools .lazy-segment button[aria-pressed=true] {
        box-shadow: 0 3px 10px color-mix(in srgb, var(--lazy-accent) 28%, transparent);
      }
      .dsh-lazy-tools .lazy-search { transition: border-color .16s ease, box-shadow .16s ease; }
      .dsh-lazy-tools .lazy-search:focus {
        outline: none;
        border-color: color-mix(in srgb, var(--lazy-accent) 55%, var(--lazy-line));
        box-shadow: 0 0 0 3px color-mix(in srgb, var(--lazy-accent) 14%, transparent);
      }
      .dsh-lazy-tools .lazy-card { transition: border-color .16s ease, box-shadow .16s ease; }

      /* ---------- about page ---------- */
      .dsh-lazy-tools .lazy-about {
        flex: 1 1 auto;
        min-height: 0;
        overflow: auto;
        padding: 2px 3px 16px;
        container-type: inline-size;
      }
      .dsh-lazy-tools .lazy-about-inner {
        display: grid;
        grid-template-columns: minmax(0, 1.45fr) minmax(250px, 1fr);
        gap: 14px;
        align-items: start;
      }
      .dsh-lazy-tools .lazy-about-hero {
        grid-column: 1 / -1;
        position: relative;
        display: grid;
        gap: 14px;
        padding: clamp(18px, 3cqw, 28px);
        overflow: hidden;
        background:
          radial-gradient(120% 140% at 100% 0%, color-mix(in srgb, var(--lazy-accent) 18%, transparent), transparent 55%),
          linear-gradient(150deg, color-mix(in srgb, var(--lazy-accent) 8%, var(--lazy-surface)), var(--lazy-surface));
      }
      .dsh-lazy-tools .lazy-about-brand {
        display: flex;
        align-items: center;
        gap: 16px;
        flex-wrap: wrap;
      }
      .dsh-lazy-tools .lazy-about-logo {
        display: grid;
        place-items: center;
        flex: none;
        width: 58px;
        height: 58px;
        border-radius: 17px;
        color: #fff;
        background: linear-gradient(140deg, #338f80, var(--lazy-accent) 55%, #16463f);
        box-shadow: 0 12px 26px color-mix(in srgb, var(--lazy-accent) 32%, transparent);
      }
      .dsh-lazy-tools .lazy-about-headline { display: grid; gap: 5px; min-width: 0; }
      .dsh-lazy-tools .lazy-about-eyebrow {
        font-size: 11px;
        font-weight: 650;
        letter-spacing: .06em;
        color: var(--lazy-accent);
      }
      .dsh-lazy-tools .lazy-about-name {
        font-size: clamp(22px, 3.4cqw, 32px);
        line-height: 1.1;
        font-weight: 700;
        letter-spacing: -.03em;
      }
      .dsh-lazy-tools .lazy-about-tagline {
        max-width: 46em;
        font-size: clamp(13px, 1.6cqw, 15px);
        line-height: 1.6;
        color: color-mix(in srgb, currentColor 82%, transparent);
      }
      .dsh-lazy-tools .lazy-about-intro {
        max-width: 64em;
        font-size: 13px;
        line-height: 1.75;
        color: color-mix(in srgb, currentColor 86%, transparent);
      }
      .dsh-lazy-tools .lazy-about-badges {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }
      .dsh-lazy-tools .lazy-about-badge {
        display: inline-flex;
        align-items: center;
        padding: 4px 9px;
        border: 1px solid color-mix(in srgb, var(--lazy-accent) 24%, var(--lazy-line));
        border-radius: 999px;
        background: color-mix(in srgb, var(--lazy-accent) 6%, var(--lazy-surface));
        color: color-mix(in srgb, currentColor 78%, transparent);
        font-size: 11px;
        font-weight: 600;
        line-height: 1.2;
      }
      .dsh-lazy-tools .lazy-about-actions {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
      }
      .dsh-lazy-tools a.lazy-about-star {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 7px;
        min-height: 38px;
        padding: 9px 16px;
        border: 1px solid transparent;
        border-radius: 10px;
        color: #fff;
        font-size: 13px;
        font-weight: 650;
        text-decoration: none;
        background: linear-gradient(135deg, #2c8577, var(--lazy-accent));
        box-shadow: 0 8px 20px color-mix(in srgb, var(--lazy-accent) 28%, transparent);
        transition: transform .16s ease, box-shadow .16s ease, filter .16s ease;
      }
      .dsh-lazy-tools a.lazy-about-star:hover {
        transform: translateY(-1px);
        filter: saturate(1.08);
        text-decoration: none;
        box-shadow: 0 12px 26px color-mix(in srgb, var(--lazy-accent) 34%, transparent);
      }
      .dsh-lazy-tools .lazy-about-link {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 7px 11px;
        border: 1px solid var(--lazy-line);
        border-radius: 8px;
        background: var(--lazy-surface);
        color: inherit;
        font-size: 12px;
        font-weight: 550;
        text-decoration: none;
        transition: background-color .16s ease, border-color .16s ease;
      }
      .dsh-lazy-tools .lazy-about-link:hover {
        border-color: color-mix(in srgb, var(--lazy-accent) 45%, var(--lazy-line));
        background: color-mix(in srgb, var(--lazy-accent) 8%, var(--lazy-surface));
        text-decoration: none;
      }
      .dsh-lazy-tools .lazy-about-repo {
        padding: 4px 8px;
        border-radius: 6px;
        background: color-mix(in srgb, currentColor 6%, transparent);
        color: color-mix(in srgb, currentColor 72%, transparent);
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 11.5px;
        overflow-wrap: anywhere;
      }
      .dsh-lazy-tools .lazy-about-features { display: grid; gap: 14px; align-content: start; }
      .dsh-lazy-tools .lazy-feature-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 10px;
      }
      .dsh-lazy-tools .lazy-feature {
        display: grid;
        gap: 6px;
        padding: 12px;
        border: 1px solid var(--lazy-line);
        border-radius: 11px;
        background: color-mix(in srgb, currentColor 2.5%, transparent);
        transition: border-color .16s ease, background-color .16s ease;
      }
      .dsh-lazy-tools .lazy-feature:hover {
        border-color: color-mix(in srgb, var(--lazy-accent) 39%, var(--lazy-line));
        background: color-mix(in srgb, var(--lazy-accent) 5%, transparent);
      }
      .dsh-lazy-tools .lazy-feature-index {
        color: var(--lazy-accent);
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 11px;
        font-weight: 650;
        line-height: 1;
        letter-spacing: .04em;
      }
      .dsh-lazy-tools .lazy-feature h4 { font-size: 13px; font-weight: 650; }
      .dsh-lazy-tools .lazy-feature p {
        font-size: 12px;
        line-height: 1.6;
        color: color-mix(in srgb, currentColor 78%, transparent);
      }
      .dsh-lazy-tools .lazy-about-qq {
        display: grid;
        gap: 12px;
        align-content: start;
        justify-items: center;
        text-align: center;
      }
      .dsh-lazy-tools .lazy-about-qq .lazy-card-head { width: 100%; justify-content: space-between; }
      .dsh-lazy-tools .lazy-qq-frame {
        width: min(224px, 100%);
        padding: 10px;
        border-radius: 16px;
        border: 1px solid color-mix(in srgb, var(--lazy-accent) 18%, var(--lazy-line));
        background: #fff;
        box-shadow: 0 10px 26px color-mix(in srgb, #0b3f37 12%, transparent);
      }
      .dsh-lazy-tools .lazy-qq-frame img { display: block; width: 100%; height: auto; border-radius: 8px; }
      .dsh-lazy-tools .lazy-qq-label {
        font-size: 11px;
        font-weight: 650;
        letter-spacing: .08em;
        text-transform: uppercase;
        color: var(--lazy-accent);
      }
      .dsh-lazy-tools .lazy-qq-number {
        font-size: clamp(24px, 4cqw, 32px);
        font-weight: 700;
        line-height: 1.15;
        letter-spacing: .04em;
        font-variant-numeric: tabular-nums;
      }
      .dsh-lazy-tools .lazy-qq-copy { min-height: 34px; padding: 6px 14px; }
      .dsh-lazy-tools .lazy-qq-feedback { min-height: 18px; transition: color .16s ease; }
      .dsh-lazy-tools .lazy-qq-feedback[data-copied=true] {
        color: var(--lazy-accent);
        font-weight: 600;
      }
      .dsh-lazy-tools .lazy-about-footer {
        grid-column: 1 / -1;
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        gap: 8px;
        padding: 2px 4px;
        font-size: 12px;
        color: color-mix(in srgb, currentColor 72%, transparent);
      }
      .dsh-lazy-tools .lazy-about-footer a { color: inherit; text-underline-offset: 3px; }
      @container (max-width: 820px) {
        .dsh-lazy-tools .lazy-about-inner { grid-template-columns: minmax(0, 1fr); }
        .dsh-lazy-tools .lazy-about-hero { padding: 18px; }
      }
      @container (max-width: 520px) {
        .dsh-lazy-tools .lazy-feature-grid { grid-template-columns: minmax(0, 1fr); }
      }
      @media (prefers-reduced-motion: reduce) {
        .dsh-lazy-tools *, .dsh-lazy-tools *::before, .dsh-lazy-tools *::after {
          transition: none !important;
          animation: none !important;
        }
      }

      .dsh-lazy-tools .lazy-message:empty {
        display: none;
      }

  `

  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]))
  const safeHref = value => typeof value === 'string' && /^https?:\/\//i.test(value) ? value : ''
  const terms = (...parts) => parts.join(' ').toLowerCase()
  const translationErrors = new Set(['translationUnavailable', 'translationForbidden', 'translationBusy', 'translationFailed', 'noDescription'])
  const modeLabels = { eager: 'stateEager', lazy: 'stateLazy', partial: 'statePartial', unavailable: 'notSent' }

  function mountPanel(root, api, t) {
    const events = new AbortController()
    const { signal } = events
    const state = { groups: [], plugins: [], editing: '', saving: false, ready: false, message: t('loading'), error: false }
    const expanded = new Map()
    const translations = new Map()
    const cards = new Map()
    const template = root.ownerDocument.createElement('template')
    let query = ''
    let hideUnavailable = false
    let pluginOptions = ''
    const calls = new Map()
    let sessionId
    let tab = 'plugins', outputDirty = false

    const button = (action, text, attrs = '') => '<button type="button" class="lazy-button" data-action="' + action + '" ' + attrs + '>' + escape(text) + '</button>'
    const qrSrc = api.replace(/\/api\/?$/, '') + '/assets/qq-group.webp'
    root.innerHTML = '<style>' + panelCss + '</style><section class="dsh-lazy-tools">'
      + '<header class="lazy-hero"><div class="lazy-brand"><span class="lazy-brand-mark" aria-hidden="true">'
      + '<svg viewBox="0 0 24 24" width="22" height="22" fill="none"><path d="M5 7h14M5 12h8M5 17h5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="17.5" cy="16.5" r="3.2" stroke="currentColor" stroke-width="1.8"/><path d="M17.5 18.9v2.3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'
      + '</span><div class="lazy-brand-copy"><h2 class="lazy-heading">' + escape(t('title')) + '</h2><p class="lazy-hint">' + escape(t('description')) + '</p></div></div>'
      + '<span class="lazy-brand-badge">v' + PLUGIN_VERSION + '</span></header>'
      + '<div class="lazy-toolbar"><span class="lazy-segment">'
      + button('plugins', t('sources'), 'data-control="tab-plugins" aria-pressed="true"')
      + button('categories', t('categoryTab'), 'data-control="tab-categories" aria-pressed="false" hidden')
      + button('groups', t('groupsTab'), 'data-control="tab-groups" aria-pressed="false"')
      + button('usage', t('usageTab'), 'data-control="tab-usage" aria-pressed="false" hidden')
      + button('output', t('outputTab'), 'data-control="tab-output" aria-pressed="false" hidden')
      + button('kifu', t('kifuTab'), 'data-control="tab-kifu" aria-pressed="false" hidden')
      + button('about', t('aboutTab'), 'data-control="tab-about" aria-pressed="false"')
      + '</span><input type="search" data-control="query" class="lazy-search" placeholder="' + escape(t('search')) + '" aria-label="' + escape(t('search')) + '">'
      + button('toggle-unavailable', t('hideUnavailable'), 'data-control="unavailable" disabled')
      + button('refresh', t('rescan'), 'data-control="refresh"')
      + button('all-lazy', t('allLazy'), 'data-control="all" hidden')
      + button('reset', t('reset'), 'data-control="reset" disabled')
      + '</div><p class="lazy-hint" data-control="hint"></p><p class="lazy-message" role="status" aria-live="polite" data-control="message"></p>'
      + '<div class="lazy-sessions lazy-meta" data-control="sessions" hidden>'
      + '<label data-control="preset-wrap" hidden><span data-control="preset-label"></span><select class="lazy-select" data-control="preset"></select></label>'
      + '<span class="lazy-scheme-actions" data-control="scheme-actions" hidden>'
      + button('scheme-add', t('schemeAdd'), 'data-control="scheme-add" hidden')
      + button('scheme-remove', t('schemeRemove'), 'data-control="scheme-remove" hidden') + '</span>'
      + '<label>' + escape(t('usageSession')) + '<select class="lazy-select" data-control="session"></select></label>'
      + '<label data-control="turn-wrap" hidden>' + escape(t('usageTurn')) + '<select class="lazy-select" data-control="turn"></select></label>'
      + '<strong data-control="usage-summary"></strong></div>'
      + '<div class="lazy-sessions lazy-scheme-edit lazy-meta" data-control="scheme-edit" role="group" aria-label="' + escape(t('scheme')) + '" hidden>'
      + '<span class="lazy-hint" role="status" data-control="scheme-detail"></span>'
      + '<label data-control="scheme-choices">' + escape(t('presetLabel')) + '<select class="lazy-select" data-control="scheme-pick"></select></label>'
      + '<span class="lazy-scheme-actions">'
      + button('scheme-reload', t('schemeReload'), 'data-control="scheme-reload"')
      + button('scheme-save', t('schemeSave'), 'data-control="scheme-save"')
      + button('scheme-confirm', t('schemeConfirm'), 'data-control="scheme-confirm"')
      + button('scheme-cancel', t('schemeCancel'), 'data-control="scheme-cancel"') + '</span></div>'
      + '<details class="lazy-guide lazy-meta" data-control="usage-guide" hidden><summary>' + escape(t('tipsGuide')) + '</summary>'
      + '<p>' + escape(t('tipsHelp')) + '</p><p>' + escape(t('tipsRule')) + '</p>'
      + '<p>' + escape(t('tipsThreshold')) + '</p></details>'
      + '<div class="lazy-footer" data-control="quick-tidy" hidden>' + button('quick-tidy', t('quickTidy'))
      + '<span class="lazy-hint">' + escape(t('quickTidyHint')) + '</span>'
      + '<span class="lazy-hint" data-control="quick-tidy-note" hidden></span></div>'
      + '<div class="lazy-output lazy-calls" data-control="usage" hidden></div>'
      + '<section class="lazy-card" data-control="adaptive" hidden><h3 class="lazy-card-title">' + escape(t('adaptiveTitle')) + '</h3>'
      + '<p class="lazy-hint" data-control="adaptive-mode"></p><div data-control="adaptive-body"></div>'
      + '<div class="lazy-footer">' + button('adaptive-refresh', t('adaptiveRefresh')) + button('adaptive-clear', t('adaptiveClear')) + '</div></section>'
      + '<div class="lazy-grid" data-control="cards"></div>'
      + '<div class="lazy-output" data-control="output" hidden>'
      + '<section class="lazy-card"><h3 class="lazy-card-title">' + escape(t('outputStats')) + '</h3>'
      + '<div data-control="output-stats"></div><p class="lazy-hint">' + escape(t('outputEstimate')) + '</p></section>'
      + '<section class="lazy-card" data-control="ptc-slim" hidden><h3 class="lazy-card-title">' + escape(t('ptcSlimTitle')) + '</h3>'
      + '<p class="lazy-hint" data-control="ptc-slim-mode"></p><div data-control="ptc-slim-stats"></div>'
      + '<p class="lazy-hint">' + escape(t('ptcSlimHint')) + '</p></section>'
      + '<section class="lazy-card" data-control="output-form">'
      + '<label class="lazy-check"><input type="checkbox" data-control="out-enabled">' + escape(t('outputEnabled')) + '</label>'
      + '<p class="lazy-hint" data-control="out-note"></p>'
      + '<label>' + escape(t('outputMin')) + '<input type="number" min="256" max="65536" step="1" class="lazy-search" data-control="out-min"></label>'
      + '<label>' + escape(t('outputInclude')) + '<input class="lazy-search" data-control="out-include" placeholder="' + escape(t('outputDefault')) + '"></label>'
      + '<p class="lazy-hint" data-control="out-defaults"></p>'
      + '<label>' + escape(t('outputExclude')) + '<input class="lazy-search" data-control="out-exclude" placeholder="git_*, ops_bash"></label>'
      + '<p class="lazy-hint">' + escape(t('outputNames')) + '</p><div class="lazy-footer">'
      + button('save-output', t('outputApply')) + button('reset-output', t('outputReset')) + '</div></section></div>'
      + '<div class="lazy-output lazy-calls" data-control="kifu" hidden>'
      + '<section class="lazy-card" data-control="kifu-overview" hidden><h3 class="lazy-card-title">' + escape(t('kifuOverview')) + '</h3>'
      + '<p role="status" class="lazy-hint" data-control="kifu-read" hidden></p><div data-control="kifu-history" class="lazy-kifu-stack" hidden>'
      + '<label>' + escape(t('kifuSession')) + '<select class="lazy-select" data-control="kifu-session"></select></label>'
      + '<div data-control="kifu-stats" class="lazy-kifu-stack"></div><details><summary data-control="kifu-mark-count"></summary>'
      + '<div data-control="kifu-marks"></div></details></div></section>'
      + '<section class="lazy-card">'
      + '<h3 class="lazy-card-title">' + escape(t('presetLabel')) + '</h3>'
      + '<p class="lazy-hint">' + escape(t('kifuCost')) + '</p><p class="lazy-hint">' + escape(t('kifuEffect')) + '</p>'
      + '<p class="lazy-error" role="status" data-control="kifu-note" hidden></p>'
      + '<div class="lazy-kifu" data-control="kifu-presets"></div><div class="lazy-footer">'
      + button('save-kifu', t('kifuApply'), 'data-control="kifu-save" disabled')
      + button('discard-kifu', t('kifuDiscard'), 'data-control="kifu-discard" hidden')
      + '</div><p class="lazy-hint">' + escape(t('kifuSettings')) + '</p></section>'
      + '<section class="lazy-card" data-control="kifu-params" hidden><details><summary>' + escape(t('kifuParams')) + '</summary>'
      + '<div class="lazy-kifu-stack"><div class="lazy-kifu-fields" data-control="kifu-fields"></div>'
      + '<div class="lazy-footer">' + button('kifu-param-save', t('kifuParamSave'), 'data-control="kifu-param-save" disabled')
      + button('kifu-defaults', t('kifuDefaults'), 'data-control="kifu-defaults"')
      + button('kifu-param-discard', t('kifuDiscard'), 'data-control="kifu-param-discard" hidden')
      + '</div><p role="status" class="lazy-hint" data-control="kifu-param-note" hidden></p></div></details></section>'
      + '<section class="lazy-card" data-control="kifu-backfill" hidden><h3 class="lazy-card-title">' + escape(t('kifuBackfill')) + '</h3>'
      + '<div class="lazy-kifu-stack" data-control="kifu-backfill-options"><div class="lazy-kifu-fields" data-control="kifu-once"></div>'
      + '<label class="lazy-check"><input type="checkbox" data-control="kifu-confirm">' + escape(t('kifuConfirm')) + '</label>'
      + '<div>' + button('kifu-run', t('kifuRun'), 'data-control="kifu-run" disabled') + '</div></div>'
      + '<p class="lazy-hint" data-control="kifu-unavailable">' + escape(t('kifuUnavailableBackfill')) + '</p>'
      + '<progress data-control="kifu-progress" aria-label="' + escape(t('kifuRunning')) + '" hidden></progress>'
      + '<p role="status" class="lazy-description" data-control="kifu-report" hidden></p></section></div>'
      + aboutHtml() + '</section>'
    const control = name => root.querySelector('[data-control="' + name + '"]')
    const grid = control('cards')
    const search = control('query')
    const message = control('message')
    const stateLabel = mode => t(Object.hasOwn(modeLabels, mode) ? modeLabels[mode] : 'stateLazy')

    function aboutHtml() {
      const feature = (index, title, body) => '<article class="lazy-feature"><span class="lazy-feature-index">' + index + '</span>'
        + '<h4>' + escape(t(title)) + '</h4><p>' + escape(t(body)) + '</p></article>'
      const link = (href, text) => '<a class="lazy-about-link" href="' + escape(href) + '" target="_blank" rel="noopener noreferrer">' + escape(t(text)) + '</a>'
      const logo = '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" aria-hidden="true">'
        + '<path d="M5 7h14M5 12h8M5 17h5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'
        + '<circle cx="17.5" cy="16.5" r="3.2" stroke="currentColor" stroke-width="1.8"/>'
        + '<path d="M17.5 18.9v2.3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'
      return '<section class="lazy-about" data-control="about" hidden><div class="lazy-about-inner">'
        + '<section class="lazy-card lazy-about-hero">'
        + '<div class="lazy-about-brand"><span class="lazy-about-logo" aria-hidden="true">' + logo + '</span>'
        + '<div class="lazy-about-headline"><span class="lazy-about-eyebrow">' + escape(t('aboutEyebrow') + ' · ' + t('aboutVersion') + ' v' + PLUGIN_VERSION) + '</span>'
        + '<h3 class="lazy-about-name">dsh-lazy-tools</h3>'
        + '<p class="lazy-about-tagline">' + escape(t('aboutTagline')) + '</p></div></div>'
        + '<p class="lazy-about-intro">' + escape(t('aboutIntro')) + '</p>'
        + '<div class="lazy-about-badges">'
        + '<span class="lazy-about-badge">' + escape(t('aboutBadgeModes')) + '</span>'
        + '<span class="lazy-about-badge">' + escape(t('aboutBadgeHost')) + '</span>'
        + '<span class="lazy-about-badge">' + escape(t('aboutLicense')) + '</span>'
        + '</div>'
        + '<div class="lazy-about-actions">'
        + '<a class="lazy-about-star" href="' + REPO_URL + '" target="_blank" rel="noopener noreferrer">★ ' + escape(t('aboutStarCta')) + '</a>'
        + link(REPO_URL, 'aboutGithub')
        + link(REPO_URL + '/issues', 'aboutIssues')
        + link(REPO_URL + '/blob/main/CHANGELOG.md', 'aboutChangelog')
        + link('https://awesome-dsh-plugin.com/p/Chsw-CC/dsh-lazy-tools/', 'aboutMarket')
        + '</div>'
        + '<div class="lazy-about-actions"><code class="lazy-about-repo">' + escape(t('aboutStarRepo')) + '</code></div>'
        + '</section>'
        + '<section class="lazy-card lazy-about-features"><h3 class="lazy-card-title">' + escape(t('aboutFeaturesTitle')) + '</h3>'
        + '<div class="lazy-feature-grid">'
        + feature('01', 'aboutFeatureCoreTitle', 'aboutFeatureCore')
        + feature('02', 'aboutFeaturePanelTitle', 'aboutFeaturePanel')
        + feature('03', 'aboutFeatureStatsTitle', 'aboutFeatureStats')
        + feature('04', 'aboutFeatureOutputTitle', 'aboutFeatureOutput')
        + feature('05', 'aboutFeatureWorkspaceTitle', 'aboutFeatureWorkspace')
        + feature('06', 'aboutFeatureRuntimeTitle', 'aboutFeatureRuntime')
        + feature('07', 'aboutFeatureCompatTitle', 'aboutFeatureCompat')
        + feature('08', 'aboutFeatureModesTitle', 'aboutFeatureModes')
        + '</div></section>'
        + '<section class="lazy-card lazy-about-qq"><div class="lazy-card-head"><h3 class="lazy-card-title">' + escape(t('aboutQqTitle')) + '</h3>'
        + '<span class="lazy-meta">' + QQ_GROUP + '</span></div>'
        + '<div class="lazy-qq-frame"><img class="lazy-qq-image" src="' + escape(qrSrc) + '" alt="' + escape(t('aboutQqAlt')) + '" width="760" height="958" decoding="async"></div>'
        + '<span class="lazy-qq-label">' + escape(t('aboutQqLabel')) + '</span>'
        + '<strong class="lazy-qq-number">' + QQ_GROUP + '</strong>'
        + '<p class="lazy-hint">' + escape(t('aboutQqText')) + '</p>'
        + '<div class="lazy-about-actions"><button type="button" class="lazy-button lazy-qq-copy" data-action="copy-qq" data-control="qq-copy">' + escape(t('aboutQqCopy')) + '</button></div>'
        + '<p class="lazy-hint lazy-qq-feedback" data-control="qq-feedback" role="status" aria-live="polite"></p>'
        + '<p class="lazy-meta">' + escape(t('aboutQqScan')) + '</p>'
        + '</section>'
        + '<footer class="lazy-about-footer"><span>' + escape(t('aboutFooter')) + '</span>'
        + '<span>' + escape(t('aboutQqLabel') + ' ' + QQ_GROUP) + ' · v' + PLUGIN_VERSION + '</span></footer>'
        + '</div></section>'
    }

    function originLabel(origin) {
      if (origin?.kind === 'local') return t('originLocal')
      if (origin?.kind === 'bundled') return t('originBundled')
      return origin?.label || origin?.kind || t('originUnknown')
    }

    function ownerLabel(owner) {
      if (owner?.kind === 'plugin') {
        const label = { manual: 'manualSource', runtime: 'runtimeSource' }[owner.evidence] ?? 'inferredSource'
        return [owner.firstParty ? t('dshOfficial') : '', owner.title || owner.module, t(label)].filter(Boolean).join(' · ')
      }
      if (owner?.kind === 'mcp') {
        const conflict = owner.candidates?.length > 1 ? t('ambiguousSource') : ''
        return [owner.title || owner.module, 'MCP', owner.server, conflict].filter(Boolean).join(' · ')
      }
      return t(owner?.kind === 'ambiguous' ? 'ambiguousSource' : 'unknownSource')
    }

    function access(kind, id, mode, available, canDefer = true) {
      const bulk = kind === 'plugin' || kind === 'category'
      const choice = (want, label, enabled) => button('mode', t(label), 'data-kind="' + kind + '" data-id="' + escape(id)
        + '" data-mode="' + want + '" aria-pressed="' + (mode === want) + '"'
        + (!enabled ? ' disabled' : ''))
      return '<span class="lazy-segment" role="group" aria-label="' + escape(t('access') + ' · ' + id) + '">'
        + choice('eager', bulk ? 'allEager' : 'eager', available)
        + choice('lazy', bulk ? 'allLazy' : 'lazy', available && canDefer) + '</span>'
    }

    function actionText(action, text, attrs) {
      return '<button type="button" class="lazy-text-button" data-action="' + action + '" ' + attrs + '>' + escape(text) + '</button>'
    }

    function expandButton(key, open, text, subtle = false) {
      const attrs = 'data-id="' + escape(key) + '" aria-expanded="' + open + '"'
      return subtle ? actionText('expand', text, attrs) : button('expand', text, attrs)
    }

    function description(kind, id, primary, canTranslate, detail = []) {
      const key = kind + ':' + id
      const saved = translations.get(key)
      const translated = saved?.text && !saved.showOriginal
      const text = translated ? saved.text : primary
      const open = expanded.get('description:' + key) === true
      const more = !translated && detail.length > 0
      const collapse = more || text.length > 72 || text.includes('\n')
      const cls = collapse && !open ? ' lazy-description-preview' : ''
      const paragraphs = open && more ? detail.map(p => '<p class="lazy-description">' + escape(p) + '</p>').join('') : ''
      const expand = collapse ? expandButton('description:' + key, open, t(open ? 'lessDescription' : 'moreDescription'), true) : ''
      const translate = canTranslate ? actionText('translate', t(saved?.loading ? 'translating' : translated ? 'showOriginal' : 'translateChinese'),
        'data-kind="' + kind + '" data-id="' + escape(id) + '"' + (saved?.loading ? ' disabled' : '')) : ''
      const status = translated ? '<span class="lazy-meta">' + escape(t(saved.truncated ? 'translationExcerpt' : 'translated')) + '</span>' : ''
      const error = saved?.error ? '<span class="lazy-meta lazy-error" role="status">' + escape(t(saved.error === 'noDescription' ? 'noTranslationText' : saved.error)) + '</span>' : ''
      return '<div class="lazy-intro"><p class="lazy-description' + cls + '">' + escape(text) + '</p>' + paragraphs
        + (expand || translate || status || error ? '<div class="lazy-description-actions">' + expand + translate + status + error + '</div>' : '') + '</div>'
    }

    function selectSource(kind, id, label) {
      return '<select class="lazy-select" data-action="assign" data-kind="' + kind + '" data-id="' + escape(id)
        + '" aria-label="' + escape(label) + '">' + pluginOptions + '</select>'
    }

    function toolMatches(tool) {
      return !query || terms(tool.name, tool.description, tool.category && categoryLabel(tool.category),
        !sent(tool) ? t('notSent') : '',
        tool.owner?.title, tool.owner?.module, tool.owner?.server,
        translations.get('tool:' + tool.name)?.text).includes(query)
    }

    const paragraph = value => '<p class="lazy-meta">' + escape(value) + '</p>'
    const footer = (text, controls) => '<div class="lazy-footer"><span class="lazy-meta">' + escape(text) + '</span>' + controls + '</div>'
    const head = (title, note) => '<div class="lazy-card-head"><h3 class="lazy-card-title">' + escape(title) + '</h3>'
      + (note ? '<span class="lazy-meta lazy-version">' + escape(note) + '</span>' : '') + '</div>'

    function nativeLabel(tool) {
      if (tool.name === 'skill') return 'nativeSkill'
      return tool.globalSkill === false ? 'missingSkill' : 'nativeCard'
    }

    const sent = tool => tool.mode !== 'unavailable'
    const canChange = tool => sent(tool) && !tool.readOnly && !tool.nativeOnly && !tool.hostDeferred

    function accessLabel(tools, mode) {
      const active = tools.filter(sent)
      if (!active.length && tools.length) return t('notSent')
      const label = active.length === 1 && active[0].nativeOnly ? t(nativeLabel(active[0])) : stateLabel(mode)
      return active.length === tools.length ? label : label + ' · ' + t('notSent') + ' ' + (tools.length - active.length)
    }

    function notice(tone, label, detail, title = '') {
      return '<div class="lazy-advice" role="note" data-tone="' + tone + '"'
        + (title ? ' title="' + escape(title) + '"' : '') + '><strong>' + escape(label) + '</strong>'
        + '<span>' + escape(detail) + '</span></div>'
    }

    function percentOf(hint, size) {
      if (!Number.isFinite(hint) || hint < 0 || !Number.isFinite(size) || size <= 0) return
      return hint * 100 / size
    }

    function formatShare(percent) {
      // Never round a reading into a different recommendation band.
      if (percent > 0 && percent < 0.1) return '<0.1%'
      if (percent > 100 && percent < 100.1) return '>100%'
      return Math.floor(percent * 10) / 10 + '%'
    }

    function ratio(item, tools) {
      const locked = tools ? tools.every(tool => tool.protected) : item.protected
      if (locked) return { text: '—', note: t('notApplicable') }
      const cost = item.deferCost
      const size = tools ? item.tokens : item.tokens ?? cost?.schemaTokens
      const hint = state.hintsEnabled === false ? 0 : cost?.hintTokens
      const percent = percentOf(hint, size)
      if (percent === undefined) return { text: '—', note: t('noEstimate') }
      const mixed = size > cost?.schemaTokens
      const note = state.hintsEnabled === false ? t('hintsOff') : hint + ' / ' + size + ' tok'
      return { text: formatShare(percent), percent, mixed, note }
    }

    function figures(item, tools) {
      if (tools && !tools.length) return ''
      const { text, percent, mixed, note } = ratio(item, tools)
      const parts = []
      // Large ratios already appear in the coloured advice. A mixed plugin also
      // needs the share of *all* definitions, including its protected entries.
      if (mixed || percent === undefined || percent < 35) {
        parts.push('<span class="lazy-ratio" title="' + escape(t('ratioBasis')) + '">'
          + escape(t(mixed ? 'allShare' : 'share')) + ' <b>' + escape(text) + '</b> · ' + escape(note) + '</span>')
      }
      if (state.usage) {
        const total = (tools ?? [item]).reduce((n, tool) => n + (calls.get(tool.name) ?? 0), 0)
        parts.push('<strong class="lazy-count">' + escape(t('usageCalls').replace('{calls}', total.toLocaleString())) + '</strong>')
      }
      return parts.length ? '<div class="lazy-figures lazy-meta">' + parts.join('') + '</div>' : ''
    }

    function shareBand(percent) {
      if (percent > 100) return ['red', 'overCost']
      if (percent >= 75) return ['purple', 'highCost']
      if (percent >= 50) return ['orange', 'mediumCost']
      if (percent >= 35) return ['green', 'lowCost']
      return []
    }

    function costNotice(item, risky) {
      const { hintTokens, schemaTokens } = item.deferCost ?? {}
      const percent = percentOf(hintTokens, schemaTokens)
      const [tone, tip] = shareBand(percent)
      if (state.hintsEnabled === false || !tone) return ''
      const share = formatShare(percent)
      const amount = t('hintCost').replace('{hint}', hintTokens).replace('{size}', schemaTokens)
      const suggestion = t(risky && percent < 75 ? 'riskyCost' : tip)
      const label = t(item.tokens > schemaTokens || (item.tools && item.tokens == null) ? 'scopeShare' : 'hintShare')
      return notice(tone, label + ' ' + share + ' · ' + suggestion, amount, t('hintBasis'))
    }

    const riskLabels = new Map([
      ['image', 'riskImage'], ['ui', 'riskUi'], ['context', 'riskContext'], ['session', 'riskSession'], ['host', 'riskHost'],
    ])

    function advice(item, tools) {
      if (tools) tools = tools.filter(sent)
      if (tools ? !tools.length : !sent(item)) return ''
      const affected = (tools ?? [item]).filter(tool => riskLabels.has(tool.risk))
      const metrics = figures(item, tools) + adviceStats(item, tools ?? [item])
      if (!affected.length) return metrics + costNotice(item, false)
      const risky = affected.filter(tool => !tool.protected).length
      const reasons = new Set(affected.map(tool => tool.risk))
      const reason = t(reasons.size === 1 ? riskLabels.get(affected[0].risk) : 'riskMixed')
      const actions = []
      if (tools) {
        const skipped = tools.filter(tool => tool.protected).length
        if (risky) actions.push(t('riskCount').replace('{n}', risky))
        if (skipped) actions.push(t('skipCount').replace('{n}', skipped))
      } else actions.push(t(item.protected ? 'skipTool' : 'keepDirect'))
      const title = t(risky ? 'riskTitle' : 'skipTitle') + ' · ' + actions.join(' ')
      return metrics + notice('red', title, reason) + costNotice(item, risky)
    }

    function toolCard(tool) {
      const inactive = !sent(tool)
      const source = inactive || tool.readOnly ? '' : state.editing === tool.name ? selectSource('tool', tool.name, t('editSource') + ' · ' + tool.name)
        : actionText('edit', t('editSource'), 'data-id="' + escape(tool.name) + '"')
      return '<article class="lazy-tool" data-tool="' + escape(tool.name) + '">'
        + '<div class="lazy-card-head"><h4 class="lazy-tool-title">' + escape(tool.name) + '</h4>'
        + (inactive ? '<span class="lazy-unavailable">' + escape(t('notSent')) + '</span>'
          : tool.protected ? '<span class="lazy-meta">' + escape(t(tool.hostDeferred ? 'hostDeferredTool' : 'protectedTool')) + '</span>' : '') + '</div>'
        + '<div class="lazy-source lazy-meta"><span>' + escape(ownerLabel(tool.owner))
        + (tool.category ? ' · ' + escape(categoryLabel(tool.category)) : '') + '</span>' + source + '</div>'
        + description('tool', tool.name, tool.description || t('noToolDescription'), tool.canTranslate)
        + (inactive ? paragraph(t('notSentHint')) : tool.nativeOnly ? paragraph(t(nativeLabel(tool) + 'Hint')) : '')
        + advice(tool)
        + footer(inactive ? t('noDeferral') : accessLabel([tool], tool.mode),
          access('tool', tool.name, tool.mode, canChange(tool), !tool.protected)) + '</article>'
    }

    function toolList(key, tools, initial, before = '') {
      if (!tools.length) return ''
      const open = expanded.get(key) ?? initial
      return '<div class="lazy-tool-list">' + expandButton(key, open, t(open ? 'hideTools' : 'showTools') + ' · ' + tools.length + ' ' + t('tools'))
        + (open ? before + '<div class="lazy-tool-rows">' + tools.map(toolCard).join('') + '</div>' : '') + '</div>'
    }

    const categoryLabel = key => t('cat_' + (key || 'other'))
    function categoryCard(row) {
      const name = categoryLabel(row.key)
      const visible = terms(name, row.key).includes(query) ? row.tools : row.tools.filter(toolMatches)
      if (!visible.length) return ''
      const adjustable = row.tools.filter(tool => !tool.protected)
      const members = adjustable.length ? adjustable : row.tools.filter(sent)
      const mode = !members.length ? 'unavailable' : members.every(tool => tool.mode === members[0].mode) ? members[0].mode : 'partial'
      return '<article class="lazy-card" data-category="' + escape(row.key) + '">'
        + head(name, row.tools.length + ' ' + t('tools') + (row.tokens == null ? '' : ' · ' + row.tokens + ' tok'))
        + advice(row, row.tools)
        + footer(accessLabel(row.tools, mode), access('category', row.key, mode, row.tools.some(canChange), adjustable.length > 0))
        + toolList('category:' + row.key, visible, Boolean(query)) + '</article>'
    }

    function organizeCategories(rows) {
      const byType = new Map((rows ?? []).map(row => [row.key, { ...row, tools: [] }]))
      for (const group of state.groups) {
        for (const tool of group.tools ?? []) byType.get(tool.category)?.tools.push(tool)
      }
      return [...byType.values()].filter(row => row.tools.length).sort((a, b) => b.tools.length - a.tools.length)
    }

    function groupCard(row) {
      const tools = Array.isArray(row.tools) ? row.tools : [
        ...(row.eager || []).map(name => ({ name, mode: 'eager' })),
        ...(row.lazy || []).map(name => ({ name, mode: 'lazy' })),
      ]
      const matched = row.key.toLowerCase().includes(query)
      const visible = matched ? tools : tools.filter(toolMatches)
      if (!matched && !visible.length) return ''
      const owners = [...new Set(visible.map(tool => ownerLabel(tool.owner)))]
      const picker = !tools.some(tool => sent(tool) && !tool.readOnly) ? '' : '<label class="lazy-source lazy-meta">' + escape(t('assignGroup')) + ' '
        + selectSource('group', row.key, t('assignGroup') + ' · ' + row.key) + '</label>'
      return '<article class="lazy-card" data-group="' + escape(row.key) + '">'
        + head(row.key, row.count + ' ' + t('tools') + (row.tokens == null ? '' : ' · ' + row.tokens + ' tok'))
        + paragraph(owners.slice(0, 4).join(' / ') + (owners.length > 4 ? ' …' : ''))
        + advice(row, tools)
        + footer(accessLabel(tools, row.mode), access('group', row.key, row.mode, tools.some(canChange), tools.some(tool => !tool.protected)))
        + toolList('group:' + row.key, visible, visible.length <= 4 || visible.length < tools.length, picker) + '</article>'
    }

    function pluginCard(plugin) {
      const id = plugin.module
      const tools = Array.isArray(plugin.tools) ? plugin.tools : []
      const intro = [...new Set([plugin.summary, plugin.description, plugin.introZh, plugin.intro].filter(Boolean).map(text => text.trim()))]
      const matched = terms(id, plugin.title, plugin.author, ...intro, translations.get('plugin:' + id)?.text).includes(query)
      const visible = matched ? tools : tools.filter(toolMatches)
      if (!matched && !visible.length) return ''
      const count = plugin.toolCount ?? tools.length
      const adjustable = plugin.adjustableCount ?? tools.filter(tool => !tool.protected).length
      const protectedCount = plugin.protectedCount ?? tools.filter(tool => sent(tool) && tool.protected).length
      const href = [plugin.repository, plugin.origin?.href, plugin.homepage].map(safeHref).find(Boolean)
      const link = (url, text, cls = '') => '<a class="' + cls + '" href="' + escape(url) + '" target="_blank" rel="noreferrer">' + escape(text) + '</a>'
      const source = plugin.firstParty ? t('dshOfficial') : t('source') + ' · ' + originLabel(plugin.origin)
      const origin = plugin.origin?.kind === 'npm'
        ? link('https://www.npmjs.com/package/' + encodeURIComponent(id), source, 'lazy-origin')
        : '<span class="lazy-origin" title="' + escape(plugin.origin?.kind === 'local' ? plugin.origin.detail : '') + '">' + escape(source) + '</span>'
      const suggested = plugin.suggestedTools ?? []
      const review = suggested.length ? '<details class="lazy-review lazy-meta"><summary>' + escape(t('suggestedTools')) + ' · ' + suggested.length + '</summary>'
        + paragraph(suggested.join(', ')) + actionText('confirm', t('confirmSuggestions'), 'data-id="' + escape(id) + '"') + '</details>' : ''
      const counts = []
      if (count) counts.push(count + ' ' + t('tools'), accessLabel(tools, plugin.mode))
      if (protectedCount) counts.push(t('protectedTool') + ' ' + protectedCount)
      if (plugin.sessionToolCount) counts.push(plugin.sessionToolCount + ' ' + t('sessionTools'))
      if (plugin.toolbox) counts.push(t('toolboxEntry'), plugin.toolbox)
      const status = counts.join(' · ') || t(plugin.configured === false ? 'installedOnly' : 'noTools')
      return '<article class="lazy-card" data-plugin="' + escape(id) + '">'
        + head(plugin.title || id, plugin.version ? 'v' + plugin.version : '')
        + '<div class="lazy-source lazy-meta">' + origin + (href ? link(href, t('repository')) : '') + '</div>'
        + description('plugin', id, intro[0] || t('noDescription'), plugin.canTranslate, intro.slice(1))
        + advice(plugin, tools)
        + footer(status, access('plugin', id, plugin.mode, count > 0 && (!tools.length || tools.some(canChange)), adjustable > 0))
        + toolList('plugin:' + id, visible, Boolean(query && !matched), review) + '</article>'
    }

    // Filter before matching a parent title, so search cannot bring hidden
    // children back. Leave the original rows intact for access and refresh.
    function displayRows(rows) {
      if (!hideUnavailable) return rows
      return rows.flatMap(row => {
        if (!row.tools?.length) return [row]
        const tools = row.tools.filter(sent)
        if (tools.length === row.tools.length) return [row]
        if (!tools.length && !row.sessionToolCount && !row.toolbox) return []
        return [{ ...row, tools, count: tools.length, toolCount: tools.length }]
      })
    }

    function renderCards() {
      const visible = []
      if (tab === 'plugins') {
        for (const plugin of displayRows(state.plugins)) {
          const markup = pluginCard(plugin)
          if (markup) visible.push(['plugin:' + plugin.module, markup])
        }
      } else if (tab === 'categories') {
        for (const category of displayRows(state.categories)) {
          const markup = categoryCard(category)
          if (markup) visible.push(['category:' + category.key, markup])
        }
      } else {
        for (const group of displayRows(state.groups)) {
          const markup = groupCard(group)
          if (markup) visible.push(['group:' + group.key, markup])
        }
      }
      if (!visible.length && state.ready) visible.push(['empty', paragraph(t('empty'))])

      const active = root.ownerDocument.activeElement
      const focus = grid.contains(active) ? active.dataset : null
      const scroll = grid.scrollTop
      let anchor = grid.firstElementChild
      for (const [key, markup] of visible) {
        const previous = cards.get(key)
        let node = previous?.node
        let toolScroll = 0
        if (previous?.markup !== markup) {
          const details = node?.querySelector('.lazy-review')
          toolScroll = node?.querySelector('.lazy-tool-rows')?.scrollTop ?? 0
          template.innerHTML = markup
          const replacement = template.content.firstElementChild
          const nextDetails = replacement.querySelector('.lazy-review')
          if (details?.open && nextDetails) nextDetails.open = true
          if (node === anchor) anchor = node.nextElementSibling
          node?.remove()
          node = replacement
          cards.set(key, { markup, node })
        }
        if (node !== anchor) grid.insertBefore(node, anchor)
        const tools = toolScroll && node.querySelector('.lazy-tool-rows')
        if (tools) tools.scrollTop = toolScroll
        anchor = node.nextElementSibling
      }
      const kept = new Set(visible.map(([key]) => key))
      for (const [key, { node }] of cards) {
        if (kept.has(key)) continue
        node.remove()
        cards.delete(key)
      }
      grid.scrollTop = scroll
      if (focus?.action && !grid.contains(active)) {
        const match = [...grid.querySelectorAll('[data-action]')].find(el =>
          ['action', 'id', 'kind', 'mode'].every(field => el.dataset[field] === focus[field]))
        if (match && !match.disabled) match.focus({ preventScroll: true })
      }
    }

    const preset = control('preset')
    let presetId = '', switching = false
    const selectedOption = (input, value) => {
      if (input.value === value) return
      const option = [...input.options].find(item => item.value === value)
      if (option) option.selected = true
    }
    const optionLists = new WeakMap()
    function optionsFor(input, options, value) {
      if (optionLists.get(input) !== options) {
        input.innerHTML = options
        optionLists.set(input, options)
      }
      selectedOption(input, value)
    }
    const option = (value, text) => '<option value="' + escape(value) + '">' + escape(text) + '</option>'
    function setPreset(id, rows) {
      if (presetId !== id) {
        sessionId = undefined
        state.turn = ''
        state.editing = ''
        grid.scrollTop = 0
      }
      presetId = id
      state.presets = new Map((rows ?? []).map(row => [row.id, row]))
      state.hasSchemes = Array.isArray(rows)
    }

    const pick = control('scheme-pick')
    const presetLabel = row => row.name && row.name !== row.id ? row.name + ' (' + row.id + ')' : row.id
    let editor = ''
    function editScheme(kind = '', choices = [], notice = '') {
      editor = kind
      const adding = kind === 'add'
      const selecting = adding && choices.length > 0
      control('scheme-edit').hidden = !kind
      control('scheme-choices').hidden = !selecting
      control('scheme-reload').hidden = !adding
      control('scheme-save').hidden = !selecting
      control('scheme-confirm').hidden = kind !== 'remove'
      control('scheme-save').disabled = true
      const items = selecting ? option('', t('schemePick')) + choices.map(row => option(row.id, presetLabel(row))).join('') : ''
      optionsFor(pick, items, '')
      const detail = control('scheme-detail')
      detail.textContent = kind === 'remove'
        ? t('schemeQuestion').replace('{name}', () => presetLabel(state.presets.get(presetId)))
        : notice || (adding && !selecting ? t('schemeNoChoices') : '')
      detail.hidden = !detail.textContent
      if (kind) state.message = ''
    }

    function renderSchemeControls(usageTab, hidden = false) {
      const show = state.hasSchemes && state.ready && !hidden
      const rows = [...(state.presets?.values() ?? [])].filter(row => usageTab || row.custom)
      const list = show ? option('', t(usageTab ? 'allPresets' : 'globalRules')) + rows.map(row => {
        const status = usageTab ? ' · ' + t(row.custom ? 'presetCustom' : 'presetInherited') : ''
        return option(row.id, presetLabel(row) + status)
      }).join('') : ''
      optionsFor(preset, list, presetId)
      control('preset-wrap').hidden = !show
      control('preset-label').textContent = t(usageTab ? 'presetLabel' : 'scheme')
      control('scheme-actions').hidden = !show || usageTab
      control('scheme-add').hidden = !show || usageTab
      control('scheme-remove').hidden = !show || usageTab || !state.presets.get(presetId)?.custom
      const busy = switching || state.saving
      preset.disabled = control('scheme-add').disabled = control('scheme-remove').disabled = busy || !!editor
      grid.inert = !!editor || switching
      pick.disabled = busy
      control('scheme-reload').disabled = control('scheme-cancel').disabled = busy
      control('scheme-save').disabled = busy || !pick.value
      control('scheme-confirm').disabled = busy || editor !== 'remove'
    }
    pick.addEventListener('change', () => {
      control('scheme-save').disabled = !pick.value || state.saving || switching
    }, { signal })
    preset.addEventListener('change', () => {
      const target = preset.value || ''
      if (target === presetId) return
      if (state.saving || switching || editor) return selectedOption(preset, presetId)
      void request('GET', undefined, { target })
    }, { signal })

    const session = control('session')
    const sessionTime = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    const turnSelect = control('turn')
    const rowKey = row => row.preset ? JSON.stringify([row.preset, row.id]) : row.id
    const totalOf = entries => entries.reduce((n, [, count]) => n + count, 0)
    const fraction = (value, total) => total ? value * 100 / total : undefined
    const asPercent = value => value == null ? '—' : formatShare(value)
    let stats

    // Use a set for each tool so multiple calls, or two members of one plugin,
    // occupy only one slot in the parent card's turn and session coverage.
    function computeStats(rows, selected, current) {
      const turns = new Map(), sessions = new Map()
      const capture = (map, entries, offset) => {
        for (const [name, count] of entries) {
          if (!count) continue
          if (!map.has(name)) map.set(name, new Set())
          map.get(name).add(offset)
        }
      }
      let turnCount = 0, total = 0
      for (const [index, row] of rows.entries()) {
        capture(sessions, row.calls, index)
        for (const [, entries] of row.turns ?? []) capture(turns, entries, turnCount++)
        for (const [name, count] of row.calls) {
          calls.set(name, (calls.get(name) ?? 0) + count)
          total += count
        }
      }
      return { turns, sessions, turnCount, sessionCount: rows.length, selected, total,
        current: new Map(current), currentTotal: totalOf(current),
        labels: selected ? ['turnShare', 'sessionShare'] : ['turnRate', 'sessionRate'] }
    }

    function updateUsage(rows) {
      state.usage = Array.isArray(rows) ? rows : undefined
      calls.clear()
      stats = undefined
      if (!state.usage) {
        sessionId = undefined
        state.turn = session.title = ''
        optionsFor(session, '', '')
        optionsFor(turnSelect, '', '')
        control('usage-summary').textContent = ''
        control('usage').replaceChildren()
        return
      }
      const selected = rows.find(row => rowKey(row) === sessionId)
      if (!selected) sessionId = undefined
      const turns = [...(selected?.turns ?? [])].reverse()
      const label = ([n, entries]) => t('turnIndex').replace('{n}', n) + ' · ' + t('usageCalls').replace('{calls}', totalOf(entries))
      let current = turns.find(([n]) => String(n) === state.turn)
      if (!current) { state.turn = ''; current = turns[0] }
      control('turn-wrap').hidden = !current
      const choices = current ? option('', t('recentTurn') + ' · ' + label(turns[0]))
        + turns.map(turn => option(turn[0], label(turn))).join('') : ''
      optionsFor(turnSelect, choices, state.turn)
      stats = computeStats(selected ? [selected] : rows, !!selected, current?.[1] ?? [])
      control('usage-summary').textContent = t('usageSummary').replace('{tools}', calls.size).replace('{calls}', stats.total.toLocaleString())
      const sessionName = row => {
        const title = typeof row.title === 'string' ? row.title.trim() : ''
        return title && title !== row.id ? title : t('untitled')
      }
      const labels = new Map()
      const options = option('', t('usageAll') + ' (' + rows.length + ')') + rows.map(row => {
        const tag = !presetId && row.preset ? state.presets.get(row.preset)?.name || row.preset : ''
        const label = [sessionName(row), tag, sessionTime.format(row.lastAt), t('usageCalls').replace('{calls}', totalOf(row.calls))]
          .filter(Boolean).join(' · ')
        const n = (labels.get(label) ?? 0) + 1
        labels.set(label, n)
        return option(rowKey(row), n > 1 ? label + ' (' + n + ')' : label)
      }).join('')
      optionsFor(session, options, sessionId ?? '')
      session.title = selected ? sessionName(selected) : t('usageAll')
      session.disabled = !rows.length
    }

    function usedSlots(map, tools) {
      if (tools.length === 1) return map.get(tools[0].name)?.size ?? 0
      const slots = new Set()
      for (const tool of tools) for (const i of map.get(tool.name) ?? []) slots.add(i)
      return slots.size
    }

    function rates(tools) {
      const sum = map => tools.reduce((n, tool) => n + (map.get(tool.name) || 0), 0)
      const pairs = stats.selected ? [[sum(stats.current), stats.currentTotal], [sum(calls), stats.total]]
        : [[usedSlots(stats.turns, tools), stats.turnCount], [usedSlots(stats.sessions, tools), stats.sessionCount]]
      return pairs.map(([n, total], index) => ({ n, total, label: t(stats.labels[index]), value: fraction(n, total) }))
    }

    // Require enough evidence before recommending changes. A single busy turn
    // should not outweigh many quiet sessions, or a direct-call warning.
    function recommendation(item, tools, data) {
      if (!tools.some(sent)) return ['notSent', 'noDeferral']
      const eligible = tools.filter(tool => !tool.protected)
      if (!eligible.length) return ['tipProtected', 'whyAuto']
      if (eligible.some(tool => tool.risk)) return ['tipKeep', 'whyRisk']
      const cost = item.deferCost
      if (state.hintsEnabled !== false && percentOf(cost?.hintTokens, cost?.schemaTokens) >= 75) return ['tipKeep', 'whyCost']
      const [turn, sessionRate] = eligible.length === tools.length ? data : rates(eligible)
      const core = eligible.every(tool => ['files', 'code', 'session'].includes(tool.category))
      const frequent = core ? 'whyCore' : 'whyOften'
      if (stats.selected) {
        if (sessionRate.total >= 5 && sessionRate.value >= (core ? 10 : 20)) return ['tipKeep', core ? 'whyCore' : 'whyShare']
        if (turn.total >= 3 && turn.value >= 35 && sessionRate.value >= 5) return ['tipKeep', 'whyBurst']
        if (sessionRate.total < 5) return ['tipWait', 'whyNew']
        if (sessionRate.value < 5 && !(turn.value >= 10)) return ['tipLazy', sessionRate.n ? 'whySparse' : 'whyZero']
      } else {
        if ((turn.total >= 5 && turn.value >= (core ? 15 : 25))
          || (sessionRate.total >= 3 && sessionRate.value >= (core ? 35 : 50))) return ['tipKeep', frequent]
        if (turn.total < 5 && sessionRate.total < 3) return ['tipWait', 'whyNew']
        if ((!turn.total || turn.value < 10) && sessionRate.value < 25) return ['tipLazy', sessionRate.n ? 'whySparse' : 'whyZero']
      }
      return ['tipWait', 'whyMid']
    }

    function quickTidyPlan() {
      const eager = [], lazy = []
      const seen = new Set()
      for (const group of state.groups) for (const tool of group.tools ?? []) {
        if (seen.has(tool.name) || !sent(tool)) continue
        seen.add(tool.name)
        // 收纳受限（受保护、有直接调用风险、不能改）直接放行。
        if (tool.protected || tool.risk || !canChange(tool)) {
          if (canChange(tool) && tool.mode !== 'eager') eager.push(tool.name)
          continue
        }
        const share = state.hintsEnabled === false ? 0 : percentOf(tool.deferCost?.hintTokens, tool.deferCost?.schemaTokens)
        const frequent = recommendation(tool, [tool], rates([tool]))[0] === 'tipKeep'
        const target = share > 50 || (share > 35 && frequent) ? 'eager' : 'lazy'
        if (target === 'eager' ? tool.mode !== 'eager' : tool.mode !== 'lazy') (target === 'eager' ? eager : lazy).push(tool.name)
      }
      return { eager, lazy }
    }

    function rateText(rate) {
      const detail = rate.label + ' · ' + rate.n + ' / ' + rate.total
      return '<span title="' + escape(detail) + '">' + escape(asPercent(rate.value)) + '</span>'
    }

    function verdict([label, reason]) {
      return '<span class="lazy-vote" data-vote="' + label + '"><b>' + escape(t(label)) + '</b> · ' + escape(t(reason)) + '</span>'
    }

    function adviceStats(item, members) {
      if (!stats || !members.length) return ''
      const data = rates(members)
      return '<div class="lazy-usage-line lazy-meta">' + data.map(rate => '<span>' + escape(rate.label) + ' ' + rateText(rate) + '</span>').join('')
        + verdict(recommendation(item, members, data))
        + (members.some(tool => tool.protected) && members.some(tool => !tool.protected)
          ? '<span>· ' + escape(t('mixedSample')) + '</span>' : '') + '</div>'
    }

    function renderUsage() {
      const index = new Map(state.groups.flatMap(row => row.tools ?? []).map(tool => [tool.name, tool]))
      const rows = [...calls].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name, count]) => {
        const tool = index.get(name)
        if (hideUnavailable && tool && !sent(tool)) return ''
        const owner = tool ? ownerLabel(tool.owner) : '—'
        const category = tool?.category ? categoryLabel(tool.category) : ''
        if (query && !terms(name, owner, category, tool?.description).includes(query)) return ''
        const source = [category, owner].filter(Boolean).join(' · ')
        const share = tool ? ratio(tool) : { text: '—', note: t('notApplicable') }
        const [tone] = shareBand(share.percent)
        const members = [tool ?? { name }]
        const data = rates(members)
        const vote = tool ? recommendation(tool, members, data) : ['tipWait', 'whyUnknown']
        return '<tr><td><b>' + escape(name) + '</b><span class="lazy-meta">' + escape(source) + '</span></td>'
          + data.map(rate => '<td class="lazy-rate" data-label="' + escape(rate.label) + '">' + rateText(rate) + '</td>').join('')
          + '<td class="lazy-decision">' + verdict(vote) + '</td>'
          + '<td class="lazy-share" data-label="' + escape(t('share')) + '" data-tone="' + (tone || '') + '" title="' + escape(share.note) + '">'
          + escape(share.text) + '</td><td class="lazy-tally" data-label="' + escape(t('usageCount')) + '"><strong>' + count.toLocaleString() + '</strong></td></tr>'
      }).join('')
      const heads = ['outputTool', ...stats.labels, 'usageVote', 'share', 'usageCount']
      control('usage').innerHTML = rows ? '<section class="lazy-card"><table><thead><tr>'
        + heads.map(key => '<th scope="col">' + escape(t(key)) + '</th>').join('')
        + '</tr></thead><tbody>' + rows + '</tbody></table></section>'
        : paragraph(t(calls.size ? 'empty' : 'usageEmpty'))
    }
    function renderAdaptive() {
      const data = state.adaptive
      if (!data) return
      control('adaptive-mode').textContent = t(data.mode === 'on' ? 'adaptiveOn' : data.mode === 'dry' ? 'adaptiveDry' : 'adaptiveOff')
      const projects = Array.isArray(data.projects) ? data.projects : []
      const parts = []
      for (const project of projects) {
        const decisions = Array.isArray(project.decisions) ? project.decisions : []
        const lines = decisions.map(d => {
          const label = t(d.action === 'promote' ? 'adaptivePromote' : d.action === 'demote' ? 'adaptiveDemote' : 'adaptiveKeep')
          return '<p class="lazy-hint"><strong>' + escape(label) + '</strong> ' + escape(d.tool)
            + ' · ' + escape(t('adaptiveRecent')) + ' ' + Number(d.recent ?? 0) + ' / ' + Number(d.recentSessions ?? 0)
            + ' · ' + escape(t('adaptiveHistory')) + ' ' + Number(d.history ?? 0) + ' / ' + Number(d.historySessions ?? 0) + '</p>'
        }).join('')
        parts.push('<details class="lazy-review lazy-meta"><summary>' + escape(project.cwd || project.key)
          + ' · ' + Number(project.sessions?.history ?? 0) + ' / ' + Number(project.calls?.history ?? 0)
          + (project.eligible === false ? ' · ' + escape(t('adaptiveInsufficient')) : '') + '</summary>' + lines + '</details>')
      }
      control('adaptive-body').innerHTML = parts.join('') || '<p class="lazy-hint">' + escape(t('adaptiveEmpty')) + '</p>'
    }

    function refreshStats() {
      updateUsage(state.usage)
      control('usage').scrollTop = 0
      render()
    }
    session.addEventListener('change', () => {
      sessionId = session.value || undefined
      state.turn = ''
      refreshStats()
    }, { signal })
    turnSelect.addEventListener('change', () => {
      state.turn = turnSelect.value || ''
      refreshStats()
    }, { signal })

    const outputForm = control('output-form')
    outputForm.addEventListener('input', () => { outputDirty = true }, { signal })
    function renderOutput() {
      const settings = state.compression
      if (!outputDirty) {
        control('out-enabled').checked = settings.enabled
        control('out-min').value = String(settings.minChars)
        control('out-include').value = settings.include.join(', ')
        control('out-exclude').value = settings.exclude.join(', ')
      }
      control('out-note').textContent = t(settings.locked ? 'outputLocked' : 'outputThreshold')
      control('out-defaults').textContent = settings.builtins.join(', ')
      for (const node of outputForm.querySelectorAll('input, button')) node.disabled = state.saving || settings.locked
      const fmt = n => n.toLocaleString()
      const net = row => row.input - row.output - row.recovered
      const rows = [...settings.rows].sort((a, b) => net(b) - net(a))
      const sum = key => rows.reduce((total, row) => total + row[key], 0)
      const metrics = [['outputSavedTokens', rows.reduce((total, row) => total + net(row), 0)],
        ['outputCount', sum('count')], ['outputBefore', sum('input')], ['outputAfter', sum('output')]]
      const heads = ['outputTool', 'outputCount', 'outputRecall', 'outputSavedTokens']
      control('output-stats').innerHTML = '<div class="lazy-metrics">' + metrics.map(([key, value]) =>
        '<div><span class="lazy-hint">' + escape(t(key)) + '</span><strong>' + fmt(value) + '</strong></div>').join('')
        + '</div>' + (rows.length ? '<div class="lazy-scroll"><table><thead><tr>'
          + heads.map(key => '<th scope="col">' + escape(t(key)) + '</th>').join('') + '</tr></thead><tbody>'
          + rows.map(row => '<tr><td>' + escape(row.tool) + '</td><td>' + fmt(row.count) + '</td><td>'
            + fmt(row.recalls) + '</td><td>' + fmt(net(row)) + '</td></tr>').join('') + '</tbody></table></div>'
          : '<p class="lazy-hint">' + escape(t('outputEmpty')) + '</p>')
      const slim = state.ptcSlim
      control('ptc-slim').hidden = !slim
      if (slim) {
        const on = slim.mode === 'on', dry = slim.mode === 'dry'
        control('ptc-slim-mode').textContent = t(on ? 'ptcSlimOn' : dry ? 'ptcSlimDry' : 'ptcSlimOff')
        const items = on ? [['ptcSlimApplied', slim.applied ?? 0], ['ptcSlimSavedChars', slim.savedChars ?? 0]]
          : dry ? [['ptcSlimFoldable', slim.foldable ?? 0], ['ptcSlimSavedChars', slim.savedChars ?? 0]] : []
        control('ptc-slim-stats').innerHTML = items.length
          ? '<div class="lazy-metrics">' + items.map(([key, value]) =>
            '<div><span class="lazy-hint">' + escape(t(key)) + '</span><strong>' + fmt(value) + '</strong></div>').join('') + '</div>'
          : ''
      }
    }
    function saveOutput() {
      const minChars = Number(control('out-min').value)
      if (!Number.isInteger(minChars) || minChars < 256 || minChars > 65536) {
        state.error = true
        state.message = t('outputInvalid')
        render()
        return
      }
      const list = field => control(field).value.split(/[,，\s]+/).filter(Boolean)
      void request('POST', { compression: { enabled: control('out-enabled').checked, minChars,
        include: list('out-include'), exclude: list('out-exclude') } })
    }

    const kifuSession = control('kifu-session')
    const kifuFields = control('kifu-fields')
    const kifuOnce = control('kifu-once')
    const kifuConfirm = control('kifu-confirm')
    const kifuOption = (value, label, selected) => '<option value="' + escape(value) + '"'
      + (value === selected ? ' selected' : '') + '>' + escape(label) + '</option>'
    const kifuNumber = n => Number.isFinite(n) ? n.toLocaleString() : '—'
    const kifuTime = at => at != null && Number.isFinite(new Date(at).getTime()) ? new Date(at).toLocaleString() : '—'
    const kifuHint = text => '<p class="lazy-hint">' + escape(text) + '</p>'
    function kifuNotice(name, text = '', error = false) {
      const el = control('kifu-' + name)
      el.textContent = text
      el.hidden = !text
      el.classList.toggle('lazy-error', error)
    }

    function showKifuHistory(data) {
      const { sessions, selected, latest, today, foldMarks, activePresets } = data
      const rows = selected ? sessions.filter(row => row.id === selected) : sessions
      const sum = key => kifuNumber(rows.reduce((total, row) => total + row[key], 0))
      const pair = (key, value) => t(key) + ' ' + value
      const price = today.costKnown > 0 && Number.isFinite(today.costUsd)
        ? '$' + today.costUsd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 6 }) : '—'
      const metrics = [['kifuToday', kifuNumber(today.folds)], ['kifuSessions', kifuNumber(today.sessions)],
        ['kifuShadowed', kifuNumber(today.shadowed)], ['kifuUsd', price]]
      kifuSession.innerHTML = kifuOption('', t('kifuAll') + ' (' + sessions.length + ')', selected)
        + sessions.map(row => kifuOption(row.id, row.id + ' · ' + kifuTime(row.updatedAt), selected)).join('')
      const status = [activePresets.length ? pair('kifuActive', activePresets.join(', ')) : t('kifuOff'),
        t(data.customDir ? 'kifuCustom' : 'kifuDefault')]
      if (data.skipped) status.push(pair('kifuSkipped', data.skipped))
      if (rows.some(row => row.incomplete)) status.push(t('kifuPartial'))
      const usage = latest?.lastUsage
      const route = usage?.model === 'rules' || usage?.provider === 'chess-context'
        ? t('kifu_rules') : [usage?.provider, usage?.model].filter(Boolean).join(' / ')
      control('kifu-stats').innerHTML = kifuHint(status.join(' · ')) + (rows.length
        ? '<div class="lazy-metrics">' + metrics.map(([key, value]) => '<div><span class="lazy-hint">' + escape(t(key))
          + '</span><strong>' + escape(value) + '</strong></div>').join('') + '</div>'
          + kifuHint([pair('kifuPriced', kifuNumber(today.costKnown) + ' / ' + kifuNumber(today.folds)),
            pair('kifuTruncated', kifuNumber(today.truncated)), pair('kifuClipped', kifuNumber(today.inputTruncated))].join(' · '))
          + kifuHint([pair('kifuFolds', sum('foldCount')), pair('kifuNodes', sum('nodes')), pair('kifuEdges', sum('edges')),
            pair('kifuFailures', sum('failures')), pair('kifuResolved', sum('resolvedFailures'))].join(' · '))
          + (latest ? kifuHint([pair('kifuLatest', kifuTime(latest.updatedAt)), latest.session, route].filter(Boolean).join(' · ')) : '')
        : kifuHint(t('kifuNoRecords')))
      control('kifu-mark-count').textContent = t('kifuMarks') + ' (' + foldMarks.length + ')'
      const marks = control('kifu-marks')
      marks.innerHTML = foldMarks.map(mark => {
        const trigger = mark.trigger === 'pressure' ? t('kifuPressure') : mark.trigger === 'archive-offline' ? t('kifuArchive') : ''
        const heading = [kifuTime(mark.at), 'seq ' + (mark.seqStart ?? '—') + '–' + (mark.seqEnd ?? '—'), trigger, mark.trigger]
        const tokens = [mark.usage?.inputTokens, mark.usage?.outputTokens, mark.usage?.totalTokens].map(kifuNumber).join(' / ')
        const detail = [mark.session, pair('kifuChars', kifuNumber(mark.summaryChars)), pair('kifuTokens', tokens),
          mark.truncated && t('kifuTruncated'), mark.finishReason]
        return '<article>' + escape(heading.filter(Boolean).join(' · ')) + kifuHint(detail.filter(Boolean).join(' · ')) + '</article>'
      }).join('') || kifuHint(t('kifuNoMarks'))
      marks.scrollTop = 0
      control('kifu-history').hidden = false
    }

    // A catalog option identifies a whole route. Model IDs may contain slashes or be shared across providers.
    function kifuRoutePicker(models, values, once) {
      const { summarizationProvider: provider = '', summarizationModel: model = '' } = values
      const label = t(once ? 'kifuOnce' : 'kifuRoute')
      const follow = t(once ? 'kifuConfigured' : 'kifuFollow')
      const routes = (models?.providers || []).flatMap(group => group.models.map(item => ({
        id: JSON.stringify([group.provider, item.id]),
        text: (group.name || group.provider) + ' / ' + (item.name || item.id)
          + (item.contextWindow ? ' · ' + kifuNumber(item.contextWindow) + ' tok' : ''),
      })))
      if (!routes.length) {
        return '<div class="lazy-kifu-stack">' + escape(label) + kifuHint(follow)
          + '<label>' + escape(t('kifuProvider')) + '<input class="lazy-search" data-provider value="' + escape(provider) + '"></label>'
          + '<label>' + escape(t('kifuModel')) + '<input class="lazy-search" data-model value="' + escape(model) + '"></label></div>'
      }
      const current = JSON.stringify([provider, model])
      if ((provider || model) && !routes.some(row => row.id === current)) routes.unshift({ id: current, text: provider + ' / ' + model })
      return '<label>' + escape(label) + '<select class="lazy-select" data-route>'
        + kifuOption('["",""]', follow, current) + routes.map(row => kifuOption(row.id, row.text, current)).join('') + '</select></label>'
    }
    function kifuRoute(container) {
      const picker = container.querySelector('[data-route]')
      const [summarizationProvider, summarizationModel] = picker ? JSON.parse(picker.value)
        : [container.querySelector('[data-provider]').value.trim(), container.querySelector('[data-model]').value.trim()]
      return { summarizationProvider, summarizationModel }
    }

    let kifuData, kifuBase, kifuBusy = '', kifuVisible = false, kifuGeneration = 0
    let kifuPatch = {}, kifuIssue = '', kifuSaved = false
    const hasKifuDraft = () => !!kifuIssue || Object.keys(kifuPatch).length > 0
    function showKifuFields(values) {
      kifuBase = kifuData
      kifuFields.innerHTML = kifuBase.fields.map(({ key, type, options, range }) => {
        if (key === 'summarizationProvider') return kifuRoutePicker(kifuBase.models, values, false)
        if (!Object.hasOwn(zh, 'kifu_' + key)) return ''
        const label = escape(t('kifu_' + key))
        const attrs = ' data-param="' + escape(key) + '"'
        if (type === 'boolean') return '<label class="lazy-check"><input type="checkbox"' + attrs + '>' + label + '</label>'
        if (type === 'enum') return '<label>' + label + '<select class="lazy-select"' + attrs + '>'
          + options.map(id => kifuOption(id, t('kifu_' + id), values[key])).join('') + '</select></label>'
        if (type !== 'number') return ''
        const [min, max] = range || []
        const bounds = (min != null ? ' min="' + escape(min) + '"' : '') + (max != null ? ' max="' + escape(max) + '"' : '')
        return '<label>' + label + '<input class="lazy-search" type="number" required step="' + (key.endsWith('Ratio') ? 'any' : '1')
          + '"' + attrs + bounds + ' value="' + escape(values[key]) + '"></label>'
      }).join('')
      for (const input of kifuFields.querySelectorAll('[type=checkbox]')) input.checked = values[input.dataset.param] === true
      readKifuDraft()
    }
    function readKifuDraft() {
      const values = kifuFields.querySelector('[data-route], [data-provider]') ? kifuRoute(kifuFields) : {}
      kifuIssue = !!values.summarizationProvider !== !!values.summarizationModel ? 'kifuRouteError' : ''
      for (const el of kifuFields.querySelectorAll('[data-param]')) {
        let value = el.type === 'checkbox' ? el.checked : el.value
        if (el.type === 'number') {
          value = el.value === '' ? NaN : Number(el.value)
          if (!Number.isFinite(value) || (el.hasAttribute('min') && value < Number(el.getAttribute('min')))
            || (el.hasAttribute('max') && value > Number(el.getAttribute('max')))
            || (el.getAttribute('step') === '1' && !Number.isInteger(value))) kifuIssue = 'kifuInvalid'
        }
        values[el.dataset.param] = value
      }
      if (values.retainRatio >= values.thresholdRatio) kifuIssue = 'kifuInvalid'
      kifuPatch = Object.fromEntries(Object.entries(values).filter(([key, value]) => value !== kifuBase.config[key]))
      const saved = kifuSaved ? t('kifuSaved') + ' ' + t('kifuEffect') : ''
      kifuNotice('param-note', kifuIssue ? t(kifuIssue) : hasKifuDraft() ? t('kifuUnsaved') : saved, !!kifuIssue)
      if (kifuDraft && tab === 'kifu') renderKifu()
    }

    function lockKifuControls() {
      const busy = !!kifuBusy || state.saving || switching
      const conflict = kifuData?.revision !== kifuBase?.revision
      const locked = busy || !kifuData?.editable || conflict
      if (conflict) kifuNotice('param-note', t('kifuChanged'), true)
      kifuSession.disabled = busy || !kifuData?.sessions.length
      for (const input of kifuFields.querySelectorAll('input, select')) input.disabled = locked
      control('kifu-defaults').disabled = locked
      control('kifu-param-save').disabled = locked || !hasKifuDraft() || !!kifuIssue
      control('kifu-param-discard').hidden = !hasKifuDraft() && !conflict
      control('kifu-param-discard').disabled = busy
      const noRoute = !kifuData?.canBackfill
      control('kifu-backfill-options').hidden = noRoute
      control('kifu-unavailable').hidden = !noRoute
      for (const input of kifuOnce.querySelectorAll('input, select')) input.disabled = busy || noRoute
      kifuConfirm.disabled = busy || noRoute
      control('kifu-run').disabled = busy || noRoute || !kifuConfirm.checked
      control('kifu-progress').hidden = kifuBusy !== 'backfill-subagent'
    }
    function clearKifuPanel() {
      ++kifuGeneration
      kifuVisible = kifuSaved = kifuConfirm.checked = false
      kifuData = kifuBase = undefined
      kifuBusy = kifuIssue = ''
      kifuPatch = {}
      for (const key of ['stats', 'marks', 'mark-count', 'fields', 'once', 'session']) control('kifu-' + key).replaceChildren()
      for (const key of ['read', 'param-note', 'report']) kifuNotice(key)
      for (const key of ['overview', 'history', 'params', 'backfill']) control('kifu-' + key).hidden = true
    }
    function showBackfillReport(report) {
      const result = report.ok !== true ? (report.dispatched === false ? 'kifuNotStarted' : 'kifuRunFailed')
        : report.persisted && report.segments > 0 ? 'kifuWritten'
          : report.due === 0 ? 'kifuNoDebt' : 'kifuNoWrite'
      kifuNotice('report', t(result), report.ok !== true)
    }

    // History is separate from the 15 s roster refresh. Serialize explicit panel actions,
    // and invalidate their replies if the host withdraws access while a request is pending.
    async function requestKifuPanel(payload = { action: 'state', sessionId: kifuData?.selected || '' }) {
      if (tab !== 'kifu' || !state.kifu?.panel || kifuBusy || state.saving || switching) return
      const { action } = payload
      const generation = ++kifuGeneration
      const note = action === 'state' ? 'read' : action === 'save' ? 'param-note' : 'report'
      kifuBusy = action
      kifuConfirm.checked = false
      if (action === 'backfill-subagent') kifuOnce.innerHTML = kifuRoutePicker(kifuData.models, {}, true)
      kifuNotice(note, t(action === 'state' ? 'loading' : action === 'save' ? 'saving' : 'kifuRunning'))
      lockKifuControls()
      renderKifu()
      let reload = false
      try {
        const response = await fetch(api + '/kifu/panel', post(payload))
        if (signal.aborted || generation !== kifuGeneration) return
        if (response.status === 401 || response.status === 403) {
          ++requestNumber
          switching = reading = state.saving = false
          forgetAccess('denied')
          render()
          return
        }
        const out = await response.json()
        if (signal.aborted || generation !== kifuGeneration) return
        if (response.status !== 200 || out?.ok !== true) throw new Error(out?.error || t(action === 'state' ? 'kifuLoadError' : 'saveFailed'))
        if (action === 'state') {
          if (!Array.isArray(out.sessions) || !Array.isArray(out.fields) || !Array.isArray(out.foldMarks) || !Array.isArray(out.activePresets)
            || !out.today || !out.config || !out.defaults || !out.revision) throw new Error(t('kifuLoadError'))
          showKifuHistory(out)
          const once = kifuOnce.childElementCount ? kifuRoute(kifuOnce) : {}
          kifuOnce.innerHTML = kifuRoutePicker(out.models, once, true)
          kifuData = out
          if (!hasKifuDraft()) showKifuFields(out.config)
          control('kifu-params').hidden = !out.fields.length
          control('kifu-backfill').hidden = false
          kifuNotice('read', out.editable ? '' : t('kifuLocked'))
        } else {
          if (action === 'save') {
            kifuPatch = {}
            kifuSaved = true
            kifuNotice(note, t('kifuSaved') + ' ' + t('kifuEffect'))
          } else {
            if (!out.report || typeof out.report !== 'object') throw new Error(t('saveFailed'))
            showBackfillReport(out.report)
          }
          reload = true
        }
      } catch (error) {
        if (signal.aborted || generation !== kifuGeneration) return
        kifuNotice(note, error.message || String(error), true)
        if (action === 'state' && kifuData) {
          for (const option of kifuSession.options) option.selected = option.value === kifuData.selected
        }
      } finally {
        if (!signal.aborted && generation === kifuGeneration) {
          kifuBusy = ''
          if (reload && tab === 'kifu') void requestKifuPanel()
          else {
            lockKifuControls()
            if (tab === 'kifu') renderKifu()
          }
        }
      }
    }
    function updateKifuPanel(visible) {
      if (!state.kifu?.panel) {
        if (kifuVisible || kifuBusy || kifuData) clearKifuPanel()
        return
      }
      if (!visible) kifuConfirm.checked = false
      if (visible && !kifuVisible) {
        control('kifu-overview').hidden = false
        void requestKifuPanel()
      }
      kifuVisible = visible
    }
    kifuSession.addEventListener('change', () => {
      if (!kifuSession.disabled) void requestKifuPanel({ action: 'state', sessionId: kifuSession.value })
    }, { signal })
    for (const type of ['input', 'change']) {
      kifuFields.addEventListener(type, () => {
        if (!kifuBusy && kifuData?.editable && kifuBase?.revision === kifuData.revision) {
          kifuSaved = false
          readKifuDraft()
          lockKifuControls()
        }
      }, { signal })
      kifuOnce.addEventListener(type, () => {
        kifuConfirm.checked = false
        lockKifuControls()
      }, { signal })
    }
    kifuConfirm.addEventListener('change', lockKifuControls, { signal })

    const kifuList = control('kifu-presets')
    let kifuDraft, kifuMarkup
    const enabledIds = rows => rows.filter(row => row.enabled).map(row => row.id)
    const sameIds = (ids, selection) => ids.length === selection.size && ids.every(id => selection.has(id))
    function renderKifu() {
      const { presets, editable, error } = state.kifu
      const selectable = new Set()
      const markup = presets.map(row => {
        if (row.available || row.enabled) selectable.add(row.id)
        const status = !row.available ? 'kifuUnavailable' : row.active ? 'kifuActive' : row.enabled ? 'kifuInactive' : ''
        return '<label class="lazy-check"><input type="checkbox" value="' + escape(row.id) + '"><span>'
          + escape(presetLabel(row)) + (status ? '<span class="lazy-hint">' + escape(t(status)) + '</span>' : '') + '</span></label>'
      }).join('') || '<p class="lazy-hint">' + escape(t('kifuEmpty')) + '</p>'
      if (markup !== kifuMarkup) {
        kifuList.innerHTML = markup
        kifuMarkup = markup
      }
      // Keep the original enabled IDs across background refreshes. A changed
      // roster must never silently drop a checked preset from the next write.
      const conflict = !!kifuDraft && (!sameIds(kifuDraft.previous, new Set(enabledIds(presets))) ||
        [...kifuDraft.selected].some(id => !selectable.has(id)))
      const note = control('kifu-note')
      const draftFirst = kifuDraft && hasKifuDraft()
      note.textContent = error || (!editable ? t('kifuLocked') : conflict ? t('kifuConflict') : draftFirst ? t('kifuDraftFirst') : '')
      note.hidden = !note.textContent
      const locked = !editable || state.saving || switching || conflict || !!kifuBusy
      kifuList.querySelectorAll('input').forEach((input, index) => {
        const row = presets[index]
        input.checked = kifuDraft ? kifuDraft.selected.has(row.id) : row.enabled
        input.disabled = locked || !selectable.has(row.id)
      })
      control('kifu-save').disabled = locked || !kifuDraft || !!draftFirst
      control('kifu-discard').hidden = !kifuDraft
      control('kifu-discard').disabled = state.saving || switching
    }
    kifuList.addEventListener('change', ({ target }) => {
      if (tab !== 'kifu' || target.disabled || state.saving || switching || !state.kifu?.editable) return
      const previous = kifuDraft?.previous ?? enabledIds(state.kifu.presets)
      const selected = kifuDraft?.selected ?? new Set(previous)
      if (target.checked) selected.add(target.value)
      else selected.delete(target.value)
      kifuDraft = sameIds(previous, selected) ? undefined : { previous, selected }
      state.message = ''
      state.error = false
      render()
    }, { signal })

    function render() {
      if (tab === 'kifu' && !state.kifu) tab = 'plugins'
      if ((tab === 'output' && !state.compression) || (tab === 'usage' && !state.usage)) tab = 'plugins'
      const outputTab = tab === 'output', usageTab = tab === 'usage', aboutTab = tab === 'about'
      const kifuTab = tab === 'kifu', hideFilters = outputTab || aboutTab || kifuTab
      control('tab-kifu').hidden = !state.kifu
      control('tab-output').hidden = !state.compression
      control('tab-usage').hidden = !state.usage
      control('tab-categories').hidden = !state.categories?.length
      if (tab === 'categories' && !state.categories?.length) tab = 'plugins'
      for (const key of ['output', 'usage', 'plugins', 'groups', 'categories', 'kifu', 'about']) {
        control('tab-' + key).setAttribute('aria-pressed', String(tab === key))
      }
      control('hint').hidden = aboutTab
      if (!aboutTab) {
        control('hint').textContent = t(kifuTab ? 'kifuHint' : outputTab ? 'outputHint' : usageTab ? 'usageHint' : tab === 'categories' ? 'categoryHint'
          : tab === 'plugins' ? 'sourceHint' : 'protectedHint')
          + (state.hasSchemes && !hideFilters && !usageTab ? ' ' + t(presetId ? 'presetNote' : 'schemeDefault') : '')
      }
      renderSchemeControls(usageTab, aboutTab || kifuTab)
      control('kifu').hidden = !kifuTab
      control('about').hidden = !aboutTab
      control('output').hidden = !outputTab
      control('usage').hidden = !usageTab
      control('adaptive').hidden = !usageTab || !state.adaptive
      control('sessions').hidden = hideFilters || !state.usage
      control('usage-guide').hidden = hideFilters || !state.usage
      const quickTidy = control('quick-tidy')
      quickTidy.hidden = tab !== 'usage' || !state.usage
      const inheritedScheme = !!presetId && !state.presets?.get(presetId)?.custom
      quickTidy.querySelector('button').disabled = inheritedScheme || state.saving || switching
      control('quick-tidy-note').textContent = inheritedScheme ? t('quickTidyNeedScheme') : ''
      control('quick-tidy-note').hidden = !inheritedScheme
      grid.hidden = hideFilters || usageTab
      control('reset').hidden = grid.hidden || !!presetId
      search.hidden = hideFilters
      search.placeholder = t(usageTab ? 'usageSearch' : 'search')
      search.setAttribute('aria-label', search.placeholder)
      const toggle = control('unavailable')
      const unavailable = state.groups.reduce((n, row) => n + (row.tools?.filter(tool => !sent(tool)).length ?? 0), 0)
      toggle.hidden = hideFilters
      toggle.disabled = !unavailable || state.saving || switching
      toggle.textContent = t(hideUnavailable ? 'showUnavailable' : 'hideUnavailable') + ' · ' + unavailable
      toggle.setAttribute('aria-pressed', String(hideUnavailable))
      control('all').hidden = tab !== 'groups' && tab !== 'categories'
      control('reset').disabled = state.saving || switching || !!editor || !state.ready
      control('all').disabled = control('reset').disabled || !state.groups.some(row =>
        row.tools ? row.tools.some(tool => sent(tool) && !tool.protected) : row.count > 0)
      control('refresh').hidden = aboutTab
      control('refresh').disabled = state.saving || reading || !!editor
      message.hidden = aboutTab
      message.className = 'lazy-message' + (state.error ? ' lazy-error' : '')
      message.textContent = state.message
      updateKifuPanel(kifuTab)
      if (kifuTab) {
        renderKifu()
        lockKifuControls()
      } else if (outputTab) renderOutput()
      else if (usageTab) renderUsage()
      else if (!aboutTab) renderCards()
      if (usageTab) renderAdaptive()
    }

    const post = payload => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), signal })

    async function adaptiveAction(action) {
      if (state.saving || switching) return
      state.saving = true
      try {
        const response = await fetch(api + '/adaptive', post({ action }))
        const out = await response.json()
        if (out?.ok === true && out.adaptive) state.adaptive = out.adaptive
        else throw new Error(out?.error || t('saveFailed'))
        state.error = false
        state.message = ''
      } catch (error) {
        state.error = true
        state.message = error.message || String(error)
      } finally {
        state.saving = false
        render()
      }
    }

    function forgetAccess(reason) {
      editScheme()
      setPreset('', undefined)
      updateUsage(undefined)
      state.groups = state.plugins = state.categories = []
      state.compression = undefined
      state.ptcSlim = undefined
      state.adaptive = undefined
      state.kifu = kifuDraft = kifuMarkup = undefined
      clearKifuPanel()
      kifuList.replaceChildren()
      control('kifu-note').textContent = ''
      state.ready = false
      state.error = true
      state.message = t(reason)
      state.editing = ''
      outputDirty = false
      pluginOptions = ''
      translations.clear()
    }

    let requestNumber = 0
    let reading = false
    async function request(method, payload, { quiet = false, refresh = false, target = presetId, picker = false, nextTab, kifu = false, notice } = {}) {
      const saving = method !== 'GET'
      const removing = method === 'DELETE' && !!target
      if (state.saving || switching || (quiet && editor) || (!saving && !picker && reading && target === presetId)) return
      switching = picker || removing || target !== presetId
      if (picker) editScheme('add', [], t('schemePending'))
      const number = ++requestNumber
      if (!saving) reading = true
      state.saving = saving
      renderSchemeControls(tab === 'usage', tab === 'about' || tab === 'kifu')
      if (kifu) {
        renderKifu()
        lockKifuControls()
      }
      if (tab === 'output' && saving) renderOutput()
      control('refresh').disabled = true
      if (!quiet) {
        state.error = false
        state.message = picker ? '' : t(saving ? 'saving' : 'loading')
        message.className = 'lazy-message'
        message.textContent = state.message
      }
      try {
        const params = []
        if (refresh) params.push('refresh=1')
        if (picker) params.push('presets=available')
        else if (target) params.push('preset=' + encodeURIComponent(target))
        const url = kifu ? api + '/kifu' : params.length ? api + (api.includes('?') ? '&' : '?') + params.join('&') : api
        const response = await fetch(url, method === 'POST' ? post(payload) : { method, signal })
        if (response.status === 401 || (response.status === 403 && !kifu && !Object.hasOwn(payload ?? {}, 'compression'))) {
          if (!signal.aborted && number === requestNumber) forgetAccess('denied')
          return
        }
        const out = await response.json()
        if (signal.aborted || number !== requestNumber) return
        if (kifu) {
          if (response.status !== 200 || out?.ok !== true || !Array.isArray(out.kifu?.presets)) {
            throw new Error(out?.error || t('saveFailed'))
          }
          state.kifu = out.kifu
          kifuDraft = undefined
          kifuVisible = false
          state.message = t('kifuSaved')
          return
        }
        if (out.code === 'accessDenied') {
          return forgetAccess('denied')
        }
        if (out.code === 'unknownPreset' && target === presetId) return forgetAccess('unavailable')
        if (out.code === 'rosterUnavailable' || out.code === 'presetChanged') {
          state.message = ''
          return editScheme('add', [], t(out.code === 'presetChanged' ? 'schemeChanged' : 'schemeError'))
        }
        if (!out.ok) throw new Error(out.message || t(saving ? 'saveFailed' : 'failed'))
        if (picker) {
          state.message = ''
          if (!Array.isArray(out.choices)) return editScheme('add', [], t('schemeError'))
          return editScheme('add', out.choices)
        }
        const expected = removing ? '' : target
        if ((out.preset ?? '') !== expected) throw new Error(t('presetMismatch'))
        if (expected && (nextTab ?? tab) !== 'usage' && !out.presets?.some(row => row.id === expected && row.custom)) {
          return forgetAccess('unavailable')
        }
        if (nextTab) tab = nextTab
        if (refresh && tab === 'kifu') kifuVisible = false
        if (editor) editScheme()
        setPreset(expected, out.presets)
        if (!saving || out.kifu) {
          state.kifu = Array.isArray(out.kifu?.presets) ? out.kifu : undefined
          if (!state.kifu) kifuDraft = undefined
        }
        state.compression = out.compression
        state.ptcSlim = out.ptcSlim
        state.adaptive = out.adaptive
        state.hintsEnabled = out.hintsEnabled
        updateUsage(out.usage)
        const outputChange = payload && Object.hasOwn(payload, 'compression')
        if (outputChange) outputDirty = false
        state.groups = Array.isArray(out.groups) ? out.groups : []
        state.categories = organizeCategories(out.categories)
        const plugins = Array.isArray(out.plugins) ? out.plugins : []
        const hasTools = plugin => Boolean((plugin.toolCount ?? plugin.tools?.length) || plugin.sessionToolCount)
        state.plugins = [...plugins].sort((a, b) => Number(hasTools(b)) - Number(hasTools(a)) || a.module.localeCompare(b.module))
        pluginOptions = '<option value="-" selected disabled>' + escape(t('selectPlugin')) + '</option><option value="">'
          + escape(t('automaticSource')) + '</option>' + plugins.map(p => '<option value="' + escape(p.module) + '">' + escape(p.title || p.module) + '</option>').join('')
        state.ready = true
        if (!quiet && saving) {
          const saved = payload?.createPreset ? 'schemeCreated' : removing ? 'schemeRemoved' : 'saved'
          state.message = notice || t(outputChange ? 'outputSaved' : method === 'DELETE' && !removing ? 'resetDone' : saved)
        } else if (!quiet) state.message = ''
      } catch (error) {
        if (signal.aborted || number !== requestNumber || quiet) return
        if (picker) return editScheme('add', [], t('schemeError'))
        state.error = true
        state.message = error.message || String(error)
      } finally {
        if (!signal.aborted && number === requestNumber) {
          switching = reading = false
          state.saving = false
          render()
          if (picker && editor === 'add') (pick.options.length ? pick : control('scheme-reload')).focus()
        }
      }
    }

    async function translate(kind, id) {
      const key = kind + ':' + id
      const saved = translations.get(key)
      if (saved?.loading) return
      if (saved?.text) {
        saved.showOriginal = !saved.showOriginal
        render()
        return
      }
      translations.set(key, { loading: true })
      render()
      try {
        const response = await fetch(api + '/translate', post({ [kind]: id }))
        const out = await response.json()
        if (out.ok && typeof out.text === 'string') translations.set(key, { text: out.text, truncated: out.truncated })
        else translations.set(key, { error: translationErrors.has(out.code) ? out.code : 'translationFailed' })
      } catch { translations.set(key, { error: 'translationFailed' }) }
      if (!signal.aborted) render()
    }

    let copyTimer
    async function copyQq() {
      const feedback = control('qq-feedback')
      const copyButton = control('qq-copy')
      if (!feedback) return
      let ok = false
      try {
        const win = root.ownerDocument.defaultView || (typeof window !== 'undefined' ? window : undefined)
        if (win?.navigator?.clipboard?.writeText) {
          await win.navigator.clipboard.writeText(QQ_GROUP)
          ok = true
        }
      } catch { ok = false }
      if (!ok) {
        try {
          const area = root.ownerDocument.createElement('textarea')
          area.value = QQ_GROUP
          area.setAttribute('readonly', '')
          area.style.position = 'fixed'
          area.style.opacity = '0'
          root.ownerDocument.body.appendChild(area)
          area.select?.()
          ok = typeof root.ownerDocument.execCommand === 'function' && root.ownerDocument.execCommand('copy')
          area.remove()
        } catch { ok = false }
      }
      feedback.textContent = t(ok ? 'aboutQqCopied' : 'aboutQqCopyFailed')
      feedback.dataset.copied = String(ok)
      if (copyButton) copyButton.textContent = t(ok ? 'aboutQqCopied' : 'aboutQqCopy')
      clearTimeout(copyTimer)
      copyTimer = setTimeout(() => {
        if (signal.aborted) return
        feedback.textContent = ''
        delete feedback.dataset.copied
        if (copyButton) copyButton.textContent = t('aboutQqCopy')
      }, 2000)
    }

    root.addEventListener('click', event => {
      const target = event.target.closest?.('button[data-action]')
      if (!target || target.disabled || target.hidden || switching || state.saving) return
      const { action, id, kind, mode } = target.dataset
      switch (action) {
        case 'kifu-param-save':
          if (kifuData?.editable && hasKifuDraft() && !kifuIssue && kifuData.revision === kifuBase.revision) {
            void requestKifuPanel({ action: 'save', revision: kifuBase.revision, patch: kifuPatch })
          }
          break
        case 'kifu-defaults':
        case 'kifu-param-discard':
          if (kifuData && !kifuBusy) {
            kifuSaved = false
            showKifuFields(action === 'kifu-defaults' ? kifuData.defaults : kifuData.config)
            lockKifuControls()
          }
          break
        case 'kifu-run':
          if (kifuData?.canBackfill && kifuConfirm.checked) {
            const route = kifuRoute(kifuOnce)
            if (!!route.summarizationProvider !== !!route.summarizationModel) {
              kifuNotice('report', t('kifuRouteError'), true)
            } else void requestKifuPanel({ action: 'backfill-subagent', confirm: true, revision: kifuData.revision, ...route })
          }
          break
        case 'save-kifu':
          if (tab === 'kifu' && state.kifu?.editable && kifuDraft) {
            void request('POST', { presets: [...kifuDraft.selected], previous: kifuDraft.previous }, { kifu: true })
          }
          break
        case 'discard-kifu':
          kifuDraft = undefined
          state.message = ''
          state.error = false
          render()
          break
        case 'save-output': saveOutput(); break
        case 'reset-output': void request('POST', { compression: null }); break
        case 'quick-tidy': {
          if (presetId && !state.presets?.get(presetId)?.custom) { state.error = true; state.message = t('quickTidyNeedScheme'); render(); break }
          const plan = quickTidyPlan()
          if (!plan.eager.length && !plan.lazy.length) { state.error = false; state.message = t('quickTidyNone'); render(); break }
          const notice = t('quickTidyDone').replace('{lazy}', String(plan.lazy.length)).replace('{eager}', String(plan.eager.length))
          void request('POST', { quickTidy: plan }, { notice })
          break
        }
        case 'adaptive-refresh': void adaptiveAction('refresh'); break
        case 'adaptive-clear': void adaptiveAction('clear'); break
        case 'about':
          if (editor) editScheme()
          tab = 'about'
          state.editing = ''
          render()
          break
        case 'copy-qq': void copyQq(); break
        case 'kifu':
        case 'output':
        case 'usage':
        case 'categories':
        case 'plugins':
        case 'groups':
          if (editor) editScheme()
          if (!state.error) state.message = ''
          // A usage filter is not permission to create a scheme or edit global rules.
          if (action !== 'usage' && presetId && !state.presets.get(presetId)?.custom) {
            void request('GET', undefined, { target: '', nextTab: action })
            break
          }
          tab = action
          state.editing = ''
          grid.scrollTop = 0
          render()
          break
        case 'toggle-unavailable':
          hideUnavailable = !hideUnavailable
          render()
          break
        case 'expand':
          expanded.set(id, target.getAttribute('aria-expanded') !== 'true')
          render()
          break
        case 'edit':
          if (state.saving) break
          state.editing = id
          render()
          break
        case 'translate': void translate(kind, id); break
        case 'mode': void request('POST', { [kind]: id, mode }); break
        case 'confirm': void request('POST', { acceptPlugin: id }); break
        case 'all-lazy': void request('POST', { all: 'lazy' }); break
        case 'scheme-add':
        case 'scheme-reload':
          if (state.ready && state.hasSchemes && tab !== 'usage') void request('GET', undefined, { picker: true })
          break
        case 'scheme-save':
          if (editor === 'add' && pick.value) void request('POST', { createPreset: true }, { target: pick.value })
          break
        case 'scheme-cancel':
          editScheme()
          render()
          break
        case 'scheme-remove':
          if (presetId && state.presets.get(presetId)?.custom) {
            editScheme('remove')
            render()
            control('scheme-cancel').focus()
          }
          break
        case 'scheme-confirm':
          if (editor === 'remove' && presetId) void request('DELETE')
          break
        case 'reset': if (!presetId && !editor) void request('DELETE'); break
        case 'refresh': void request('GET', undefined, { refresh: true }); break
      }
    }, { signal })
    root.addEventListener('change', event => {
      const target = event.target
      if (target.dataset?.action !== 'assign' || state.saving) return
      const field = target.dataset.kind === 'group' ? 'assignGroup' : 'assignTool'
      state.editing = ''
      void request('POST', { [field]: target.dataset.id, plugin: target.value || null })
    }, { signal })
    search.addEventListener('input', () => {
      query = search.value.trim().toLowerCase()
      grid.scrollTop = 0
      render()
    }, { signal })
    void request('GET')
    const doc = root.ownerDocument
    const refreshVisible = () => {
      if (doc.visibilityState === 'visible') void request('GET', undefined, { quiet: state.ready })
    }
    const timer = typeof doc.visibilityState === 'string' ? setInterval(refreshVisible, 15_000) : undefined
    doc.addEventListener('visibilitychange', refreshVisible, { signal })
    return () => {
      clearInterval(timer)
      clearTimeout(copyTimer)
      events.abort()
      root.replaceChildren()
    }
  }

  // --- copy a Session into another mode -----------------------------------
  // The menu only reads cached roster state, so opening it never blocks on a
  // stalled remote. A roster update triggers the host's context-menu resolver
  // again through the observable below.
  const modeStrings = {
    zh: {
      menu: '复制到模式…',
      loading: '正在读取模式…',
      empty: '当前没有可用模式',
      failed: '读取模式失败：{reason}',
      retry: '重试',
      broken: '不可用',
      working: '正在把本会话复制到「{mode}」…',
      created: '已复制到「{mode}」',
      copied: '带过 {count} 条历史',
      archived: '原会话已归档',
      kept: '原会话保留',
      archiveFailed: '归档未完成：{reason}',
      attachFailed: '副本 {id} 未挂回工作区，原会话已保留',
      copyFailed: '复制失败：{reason}',
      copyUnknown: '复制请求超时，结果未知。请先检查会话列表，避免重复复制。',
      archiveUnknown: '归档请求超时，请检查原会话状态。',
      openFailed: '复制体已建好，但自动跳转失败：{id}',
    },
    en: {
      menu: 'Copy into mode…',
      loading: 'Loading modes…',
      empty: 'No modes available',
      failed: 'Could not load modes: {reason}',
      retry: 'Retry',
      broken: 'unavailable',
      working: 'Copying this chat into “{mode}”…',
      created: 'Copied into “{mode}”',
      copied: '{count} events carried over',
      archived: 'Original session archived',
      kept: 'Original session kept',
      archiveFailed: 'Archive did not finish: {reason}',
      attachFailed: 'Copy {id} was not attached to the workspace. The source was kept.',
      copyFailed: 'Copy failed: {reason}',
      copyUnknown: 'Copy timed out. Check the session list before retrying to avoid duplicates.',
      archiveUnknown: 'Archive timed out. Check the original session.',
      openFailed: 'Copy created, but the view did not switch to {id}',
    },
  }

  function installModeMenu(ctx, h, rootLocale) {
    const get = name => {
      try {
        const value = typeof ctx?.get === 'function' ? ctx.get(name) : undefined
        if (value !== undefined && value !== null) return value
      } catch { /* Unavailable service on this host. */ }
      try {
        const value = ctx?.[name]
        if (value !== undefined && value !== null) return value
      } catch { /* Unavailable service on this host. */ }
      return undefined
    }
    const menus = get('contextMenus')
    if (menus === undefined || typeof menus.register !== 'function') return false
    const loc = get('locale') || rootLocale

    let state = { status: 'idle', modes: [], error: '' }
    let loadedAt = 0
    let loading = null
    let busy = null
    const listeners = new Set()

    function errorMessage(error) {
      return error && typeof error.message === 'string' ? error.message : String(error)
    }

    function clip(text, limit) {
      const value = String(text === undefined || text === null ? '' : text)
      return value.length <= limit ? value : value.slice(0, limit) + '…'
    }

    function t(key, vars) {
      let locale = 'zh'
      try {
        const current = loc && typeof loc.getSnapshot === 'function' ? loc.getSnapshot() : null
        if (current && typeof current.locale === 'string' && current.locale.toLowerCase().startsWith('en')) locale = 'en'
      } catch { /* Fall back to Chinese. */ }
      let text = (modeStrings[locale] && modeStrings[locale][key]) || modeStrings.zh[key] || key
      for (const [name, value] of Object.entries(vars || {})) text = text.split('{' + name + '}').join(String(value))
      return text
    }

    const stateSource = {
      getSnapshot: () => state,
      subscribe(listener) {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
    }

    function setState(patch) {
      state = { ...state, ...patch }
      for (const listener of [...listeners]) {
        try { listener(state) } catch { /* A closed menu view must not break its siblings. */ }
      }
    }

    function notify(text, success) {
      try {
        if (typeof menus.notify === 'function') menus.notify(text, success === true)
      } catch { /* Feedback is best effort. */ }
    }

    function bounded(start, ms, label, timeoutError) {
      let timer
      return Promise.race([
        Promise.resolve().then(start),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(timeoutError ?? new Error(label + ' 超时')), ms)
        }),
      ]).finally(() => clearTimeout(timer))
    }

    function validMode(id) {
      return typeof id === 'string' && id.length > 0 && id.length < 200 && id.trim() === id
    }

    function normalizeModes(rows) {
      if (!Array.isArray(rows)) return []
      const unique = new Map()
      for (const row of rows) {
        if (!row || typeof row !== 'object' || !validMode(row.id)) continue
        const name = typeof row.name === 'string' && row.name.trim().length > 0 ? row.name.trim() : row.id
        const mode = {
          id: row.id,
          name,
          description: typeof row.description === 'string' ? row.description : '',
          ...(typeof row.broken === 'string' && row.broken.length > 0 ? { broken: row.broken } : {}),
        }
        unique.set(row.id, mode)
      }
      return [...unique.values()]
    }

    async function remoteModes() {
      try {
        const remote = get('remote')
        const namespace = remote && remote.agentPresets
        if (!namespace || typeof namespace.list !== 'function') return null
        const result = await bounded(() => namespace.list(), 1200, 'remote')
        if (!result || result.ok !== true) return null
        const rows = result.value && Array.isArray(result.value.presets) ? result.value.presets : null
        return rows === null ? null : normalizeModes(rows)
      } catch {
        return null
      }
    }

    async function httpModes() {
      const answer = await bounded(async () => {
        const response = await fetch('/lazy-tools/api/modes', {
          method: 'GET',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { accept: 'application/json' },
        })
        let body
        try { body = await response.json() } catch { body = undefined }
        return { response, body }
      }, 1800, 'HTTP')
      const { response, body } = answer
      if (!response.ok) {
        const detail = body && body.error && typeof body.error.message === 'string' ? ' ' + body.error.message : ''
        throw new Error('HTTP ' + response.status + detail)
      }
      if (!body || body.ok !== true || !body.value || !Array.isArray(body.value.items)) {
        const detail = body && body.error && typeof body.error.message === 'string' ? body.error.message : '响应格式不符'
        throw new Error(detail)
      }
      return normalizeModes(body.value.items)
    }

    function loadModes(force) {
      if (loading !== null) return loading
      if (force !== true && state.status === 'error') return Promise.resolve()
      if (force !== true && state.status === 'ready' && Date.now() - loadedAt < 15_000) return Promise.resolve()
      setState({ status: 'loading', error: '' })
      loading = (async () => {
        const remote = await remoteModes()
        if (remote !== null && remote.length > 0) {
          setState({ status: 'ready', modes: remote, error: '' })
          loadedAt = Date.now()
          return
        }
        try {
          const modes = await httpModes()
          setState({ status: 'ready', modes, error: '' })
          loadedAt = Date.now()
        } catch (error) {
          setState({ status: 'error', modes: [], error: errorMessage(error) })
        }
      })().finally(() => { loading = null })
      return loading
    }

    async function postMode(payload, timeoutError) {
      const controller = new AbortController()
      try {
        return await bounded(async () => {
          const response = await fetch('/lazy-tools/api/mode-copy', {
            method: 'POST', credentials: 'same-origin', cache: 'no-store',
            headers: { 'content-type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify(payload),
          })
          let body
          try { body = await response.json() } catch { body = undefined }
          const detail = typeof body?.error?.message === 'string' ? body.error.message : ''
          if (!response.ok) throw new Error(('HTTP ' + response.status + ' ' + detail).trim())
          if (body?.ok !== true || !body.value) throw new Error(detail || '响应格式不符')
          return body.value
        }, 30_000, 'HTTP', timeoutError)
      } finally {
        controller.abort()
      }
    }

    // DSH switches mainView synchronously. A resolved ready promise can still
    // describe a failed history read, and another navigation can supersede it.
    async function confirmMainView(id) {
      const sessions = get('sessions')
      if (typeof sessions?.retain !== 'function' || typeof sessions.retainInfo !== 'function') return false
      const reference = sessions.retain(id, { source: 'lazyToolsModeCopy' })
      try {
        const binding = await bounded(() => reference.ready, 15_000, 'history')
        const snapshot = binding?.session?.getSnapshot?.() ?? binding?.session
        return binding?.sessionId === id && snapshot?.openState === 'open' && !snapshot.removed
          && sessions.retainInfo(id).getSnapshot().retainedBy.mainView > 0
      } finally {
        reference.release()
      }
    }

    async function copyTarget(target, mode) {
      const sessionId = target && typeof target.sessionId === 'string' ? target.sessionId : ''
      if (sessionId.length === 0) {
        notify(t('copyFailed', { reason: '缺少会话 id' }), false)
        return
      }
      if (busy !== null) return
      busy = mode.name
      setState({})
      notify(t('working', { mode: mode.name }), true)
      const timeout = new Error(t('copyUnknown'))
      try {
        const result = await postMode({ sessionId, mode: mode.id }, timeout)
        if (typeof result.sessionId !== 'string' || !result.sessionId || result.sessionId === sessionId) throw new Error('副本标识无效')
        const modeName = typeof result.modeName === 'string' && result.modeName.length > 0 ? result.modeName : mode.name
        const inherited = Number(result.inheritedEventCount ?? result.importedEventCount)
        const count = Number.isFinite(inherited) ? inherited : 0
        let text = t('created', { mode: modeName }) + '；' + t('copied', { count })
        if (result.attached === false) {
          notify(t('attachFailed', { id: result.sessionId }), false)
          return
        }
        let archive = { archived: result.archived, reason: result.archiveReason }
        if (result.openNew !== false) {
          const workspace = get('uiWorkspace')
          try {
            const opened = await bounded(() => workspace.openSession(result.sessionId), 15_000, 'openSession')
            if (opened === false || opened?.ok === false) throw new Error('openSession')
            if (result.archiveAfterOpen === true && !await confirmMainView(result.sessionId)) throw new Error('history')
          } catch {
            notify(t('openFailed', { id: result.sessionId }) + '；' + t(result.archived ? 'archived' : 'kept'), false)
            return
          }
          if (result.archiveAfterOpen === true) {
            try {
              archive = await postMode({ sessionId, openedId: result.sessionId }, new Error(t('archiveUnknown')))
            } catch (error) {
              archive = { archived: false, reason: errorMessage(error) }
            }
          }
        }
        if (archive.archived === true) text += '；' + t('archived')
        else if (archive.reason) text += '；' + t('archiveFailed', { reason: clip(archive.reason, 120) })
        else if (result.archiveSkipped === true) text += '；' + t('kept')
        notify(text, !archive.reason)
      } catch (error) {
        notify(error === timeout ? timeout.message : t('copyFailed', { reason: clip(errorMessage(error), 160) }), false)
      } finally {
        busy = null
        setState({})
      }
    }

    function resolve(target) {
      if (state.status === 'idle') {
        void loadModes(false)
        return [{ id: 'loading', label: t('loading'), disabled: true }]
      }
      if (state.status === 'ready' && Date.now() - loadedAt >= 15_000) void loadModes(true)
      if (state.status === 'loading') return [{ id: 'loading', label: t('loading'), disabled: true }]
      if (state.status === 'error') {
        return [{
          id: 'failed',
          label: t('failed', { reason: clip(state.error, 120) }),
          children: [{
            id: 'retry',
            label: t('retry'),
            run: () => { void loadModes(true) },
          }],
        }]
      }
      if (busy !== null) return [{ id: 'working', label: t('working', { mode: busy }), disabled: true }]
      if (state.modes.length === 0) return [{ id: 'empty', label: t('empty'), disabled: true }]
      return [{
        id: 'copy-to-mode',
        label: t('menu'),
        children: state.modes.map(mode => ({
          id: 'mode:' + mode.id,
          label: mode.broken === undefined ? mode.name : mode.name + ' · ' + t('broken'),
          disabled: mode.broken !== undefined || busy !== null,
          ...(mode.broken === undefined ? { run: () => copyTarget(target, mode) } : {}),
        })),
      }]
    }

    const observe = () => {
      const sources = [stateSource]
      if (loc && typeof loc.subscribe === 'function' && typeof loc.getSnapshot === 'function') sources.push(loc)
      return sources
    }
    const seat = target => {
      const register = () => menus.register({
        id: 'lazy-tools.modeCopy',
        target,
        order: 356,
        observe,
        resolve: value => resolve(value),
      })
      try {
        if (typeof ctx?.effect === 'function') ctx.effect(register, 'lazy-tools: mode-copy menu ' + target)
        else register()
      } catch (error) {
        notify(t('copyFailed', { reason: clip(errorMessage(error), 160) }), false)
      }
    }
    seat('session')
    seat('sessionHeader')
    return true
  }

  const standalone = typeof document !== 'undefined' ? document.getElementById('lazy-tools-root') : null
  if (standalone?.dataset.lazyToolsApi) {
    mountPanel(standalone, standalone.dataset.lazyToolsApi, key => zh[key] || key)
    return
  }

  if (typeof window === 'undefined' || typeof window.__ModuleLoader__?.load !== 'function') return
  window.__ModuleLoader__.load({
    id: '@chsw/dsh-lazy-tools',
    factory: require => {
      const { createElement: h, useEffect, useRef } = require('react')
      const NS = 'settings.lazyTools'
      const inject = ['slots', 'locale']

      function apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'lazy-tools: dictionaries')
        const translate = ctx.locale.bind(NS)
        function Panel(props) {
          const t = typeof props?.t === 'function' ? props.t : translate
          const locale = t('title')
          const root = useRef(null)
          useEffect(() => mountPanel(root.current, '/lazy-tools/api', t), [locale])
          return h('div', { ref: root, style: { height: '100%', minHeight: 0 } })
        }
        const Icon = () => h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
          h('path', { d: 'M4 7h16M4 12h10M4 17h7', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' }))
        const seat = (slot, options, component) => ctx.effect(
          () => ctx.slots.inject(slot, () => ctx.slots.register({ name: slot, ...options }, component)), 'lazy-tools: ' + slot,
        )
        seat('main', { key: 'lazy-tools', locale: NS }, Panel)
        seat('sidebar.panellist', { id: 'lazy-tools', order: 45, label: () => translate('title') }, Icon)
        // Optional on older DSH clients: the tools panel stays available even
        // when this host has no contextMenus service.
        if (typeof ctx.inject === 'function') {
          try {
            ctx.inject(['contextMenus'], scope => {
              try { installModeMenu(scope, h, ctx.locale) } catch (error) {
                try { console.warn('[dsh-lazy-tools] mode menu:', error) } catch { /* ignored */ }
              }
            })
          } catch (error) {
            try { console.warn('[dsh-lazy-tools] mode menu:', error) } catch { /* ignored */ }
          }
        }
      }
      return { NS, apply, inject }
    },
  })
})()
