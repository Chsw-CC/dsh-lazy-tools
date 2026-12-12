/** On-demand tool and skill access for DeepSeek Harness. */

export interface Config {
  /** Model-facing tool name (default "toolbox"). */
  toolName?: string
  /**
   * Tools that stay eager and native beside the toolbox. `*` is the only wildcard.
   * Defaults to the core set (read, write, edit, apply_patch, glob, grep, bash, todo_write),
   * plus run_code when the PTC composition provides it, filtered to what the registry actually provides.
   * Pass false to clear the default set. DSH retains control of skill and propose_action.
   */
  eager?: string[] | false
  /** The earlier name for `eager`; both are read. */
  keep?: string[] | false
  /**
   * Also keep structural plugin tools eager by classifying them at runtime:
   * UI tools, context-compression tools, and tools whose result is an image
   * (the toolbox answers in text, so an image handed back through it is lost).
   * Default true. Disabling classification preserves the two native DSH call paths.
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
}

export declare const Config: unknown
export declare const name: string
export declare const inject: string[]
export declare function apply(ctx: unknown, config?: Config): void
