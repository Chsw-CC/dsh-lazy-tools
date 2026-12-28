/** On-demand tool and skill access for DeepSeek Harness. */

export interface Config {
  /** Model-facing tool name (default "toolbox"). */
  toolName?: string
  /**
   * Tools kept directly callable in the native registry or PTC SDK. `*` is the only wildcard.
   * Defaults to read, write, edit, apply_patch, glob, grep, bash, pwsh, ops_bash, ops_inspect_local_file,
   * todo_write and run_code when available. Pass false to clear the explicit list.
   * Host-managed paths stay protected.
   */
  eager?: string[] | false
  /** The earlier name for `eager`; both are read. */
  keep?: string[] | false
  /**
   * Keep session entry points (Timeline, goals, team tasks, subagents, user prompts, plan exit, OPS loader, host
   * selection and computer use), UI, image and context-compression tools direct by default.
   * Disabling this still preserves conditional tools, run_code, skill, propose_action,
   * MCP loaders, non-deferred guidance and host routing.
   */
  autoEager?: boolean
  /** Characters of each description kept in a catalog line (default 96). */
  catalogDescriptionChars?: number
  /** Token budget for one listing; the listing degrades instead of overrunning it (default 1200). */
  catalogTokenBudget?: number
  /** Narrow the visible tool surface per agent (default true). */
  hideOthers?: boolean
  /** Suggest up to three matching deferred tools in the current turn (default true). */
  toolHints?: boolean
  /** Enable live tool-tree discovery and the optional compaction bridge (default false). */
  kifuTools?: boolean
  /** Replace basic compaction in the named presets. Empty by default. Enables the tree with hideOthers. */
  kifuPresets?: string[]
  /** Existing GOkifu root containing sessions. Empty uses the current DSH home. */
  kifuGraphDir?: string
  /** Shared overrides for the opted-in Kifu presets. */
  kifuConfig?: Record<string, boolean | number | string>
  /** Permit local compression of long model-facing CLI output. Default true. */
  compressOutputs?: boolean
  /** Minimum text length, in UTF-16 code units. Default 1200, range 256–65536. */
  compressionMinChars?: number
  /** Exact tool names. An empty list selects the built-in CLI adapters. */
  compressionTools?: string[]
  /** Exclusions override inclusion. A trailing * matches names by prefix. */
  compressionExclude?: string[]
  /**
   * Include the Windows `pwsh` tool in the built-in CLI adapters (default false).
   * Only a single plain command whose output matches an existing formatter is
   * compressed; PowerShell syntax is always left untouched.
   */
  compressionPwsh?: boolean
  /**
   * Fold `tools:sdk`'s generated `ToolOutputMap` to an `unknown` mapped type
   * while keeping tool arguments and call signatures (default "off").
   * `dry` counts potential savings in the panel without rewriting the prompt.
   */
  ptcSlim?: 'off' | 'dry' | 'on'
  /** Allow fallback skill discovery and reading when the native loader is absent (default true). */
  skills?: boolean
  /**
   * Loader entry ids of plugins whose tools stay eager, written by the
   * Settings “Plugin inclusion” panel. Volatile: committed without a remount,
   * applied to the next session's view.
   */
  includePlugins?: string[]
  /** Try to archive an inactive source after a verified copy (default false). */
  archiveOld?: boolean
  /** Let the context menu switch to the copied Session after success (default true). */
  openNew?: boolean
  /** Register the bundled purge Agent preset (default true). */
  purgePreset?: boolean
  /** Preset id for the bundled purge mode (default "purge"). */
  purgePresetId?: string
  /** Display name for the bundled purge mode (default "破甲模式"). */
  purgePresetName?: string
  /** Preset roster order (default 30). */
  purgePresetOrder?: number
  /**
   * Make the purge persona the sole system-prompt section. `auto` (default) keeps
   * complete isolation in native compositions and disables it under a PTC root so
   * `tools:sdk` and `tools:ptc-only` remain visible.
   */
  purgeComplete?: boolean | 'auto'
  /**
   * Mount the DSH 0.3 PTC root inside the purge preset, exposing `run_code` with
   * the generated TypeScript SDK instead of direct tool entries (default false).
   */
  purgePtc?: boolean
  /** Keep DSH runtime-context snapshots in the purge preset (default true). */
  purgeRuntimeContext?: boolean
  /** Include the bundled capability protocol layer (default true). */
  purgeProtocol?: boolean
  /** Include the bundled boost layer (default true). */
  purgeBoost?: boolean
  /** Include the bundled post layer (default true). */
  purgePost?: boolean
  /** Replace the main layer with custom text when non-empty. */
  purgePrompt?: string
  /** Append a runtime tail after all shipped layers when non-empty. */
  purgePostPrompt?: string
  /**
   * Operator prompt file used as the main layer when `purgePrompt` is empty.
   * Relative paths resolve under DSH_HOME (default "prompt-inject.md"); an empty
   * string disables it.
   */
  purgePromptFile?: string
  /** Append a re-anchor notice after a purge-mode refusal or thin partial reply (default true). */
  purgeReanchor?: boolean
  /**
   * Adapt DSH Timeline for the purge preset. `auto` (default) appends the
   * bundled Timeline layer to the sole persona only when complete isolation is
   * active and Timeline tools are detected; joined host prompts already show
   * DSH's own timeline:planning section. `true` forces the layer under complete
   * isolation even if detection missed; `false` disables the compensation layer.
   */
  purgeTimeline?: boolean | 'auto'
  /**
   * Append the bundled DSH platform and dsh-lazy-tools compatibility layer while
   * complete persona isolation hides official tool guidance and this plugin's
   * toolbox guide (default true). Has no effect in joined prompts
   * (`purgeComplete: false` / PTC auto), where the host sections are visible.
   */
  purgeCompat?: boolean
  /** Opt-in adaptive resident tuning from local session logs (default false, dry run by default). */
  adaptive?: {
    enabled?: boolean
    dryRun?: boolean
    /**
     * Scan local session logs once at plugin startup (default false). When
     * false, the profile is only refreshed from the panel or the /adaptive API.
     */
    autoScan?: boolean
    /** [recentDays, historyDays] (default [7, 30]). */
    windows?: number[]
    minSamples?: number
    promoteMinCalls?: number
    demoteIdleDays?: number
    minSessions?: number
    promoteMinSessions?: number
    maxPromoted?: number
    neverPromote?: string[]
  }
}

export declare const Config: unknown
export declare const name: string
export declare const inject: string[]
export declare function apply(ctx: unknown, config?: Config): void | Promise<void>
