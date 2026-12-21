// DSH emits its durable workspace change before archiveSession resolves. The
// embedded engine must wait for both history and workspace verification.
const pending = new Map()

export function pendingArchive(id) {
  return pending.get(id)
}

// The mode-copy queue serializes operations on each source session.
//
// The decision passed to the embedded engine has three states:
//   - true  : archive verified (host committed and post-check confirmed it);
//   - false : not committed / reversed / rejected (never trigger closeout);
//   - { committed: true, verified: false, reason } : the host archive call
//     returned successfully, but the copy flow could not verify the source
//     afterwards. The engine still checks its own archivedIds before closing
//     out, and marks the closeout as pending review instead of losing it.
export async function confirmArchive(id, operation) {
  let finish
  const decision = new Promise(resolve => { finish = resolve })
  pending.set(id, decision)
  let outcome = false
  try {
    const result = await operation()
    if (result?.archived === true) outcome = true
    else if (result?.committed === true) {
      outcome = Object.freeze({
        committed: true,
        verified: false,
        ...(typeof result.reason === 'string' && result.reason.length > 0 ? { reason: result.reason } : {}),
      })
    }
    return result
  } finally {
    pending.delete(id)
    finish(outcome)
  }
}
