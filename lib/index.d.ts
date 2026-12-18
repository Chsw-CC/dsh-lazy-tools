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
}

export declare const Config: unknown
export declare const name: string
export declare const inject: string[]
export declare function apply(ctx: unknown, config?: Config): void | Promise<void>
