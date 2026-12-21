// Insertion order is the eviction order. Both indexes contain only opaque
// IDs, scalar metadata and original text, never host objects or tool arguments.
export function createRecallStore({ maxPerAgent, maxBytes, ttl }) {
  const records = new Map()
  const byAgent = new Map()
  let bytes = 0
  let timer

  function remove(id) {
    const record = records.get(id)
    const own = byAgent.get(record.agent)
    own.delete(id)
    if (!own.size) byAgent.delete(record.agent)
    bytes -= record.original.length * 2
    records.delete(id)
  }

  function stop() {
    clearInterval(timer)
    timer = undefined
  }

  function sweep() {
    const now = Date.now()
    for (const [id, record] of records) if (record.expires <= now) remove(id)
    if (!records.size) stop()
  }

  return {
    save(id, row) {
      const size = row.original.length * 2
      if (size > maxBytes || records.has(id)) return false
      const now = Date.now()
      // All entries get the same TTL. Normally only the oldest can expire
      // first. The timer and get() also handle wall-clock adjustments.
      for (const [key, record] of records) {
        if (record.expires > now) break
        remove(key)
      }
      const own = byAgent.get(row.agent)
      if (own?.size >= maxPerAgent) remove(own.values().next().value)
      while (records.size >= 64 || bytes + size > maxBytes) remove(records.keys().next().value)
      // A byte eviction may have removed this agent's last remaining ID.
      const ids = byAgent.get(row.agent) ?? new Set()
      ids.add(id)
      byAgent.set(row.agent, ids)
      records.set(id, { ...row, expires: now + ttl })
      bytes += size
      if (!timer) {
        timer = setInterval(sweep, 60_000)
        timer.unref?.()
      }
      return true
    },
    get(id) {
      const record = records.get(id)
      if (!record || record.expires > Date.now()) return record
      remove(id)
      if (!records.size) stop()
    },
    clear() {
      records.clear()
      byAgent.clear()
      bytes = 0
      stop()
    },
  }
}
