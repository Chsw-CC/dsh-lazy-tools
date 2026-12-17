// DSH emits its durable workspace change before archiveSession resolves. The
// embedded engine must wait for the source history check, including any undo.
const pending = new Map()

export function pendingArchive(id) {
  return pending.get(id)
}

// The mode-copy queue serializes operations on each source session.
export async function confirmArchive(id, operation) {
  let finish
  const decision = new Promise(resolve => { finish = resolve })
  pending.set(id, decision)
  let accepted = false
  try {
    const result = await operation()
    // A failed rollback can leave a durable archive even though the copy
    // could not be verified. Only the former controls engine closeout.
    accepted = (result.hostArchived ?? result.archived) === true
    return result
  } finally {
    pending.delete(id)
    finish(accepted)
  }
}
