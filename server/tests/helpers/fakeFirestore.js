/** Minimal in-memory Firestore double: just the calls knowledgeStore uses. */
const DELETE = { __delete: true }
const TS = { __ts: true }
export const FakeFieldValue = { delete: () => DELETE, serverTimestamp: () => TS }

export function createFakeDb() {
  const store = new Map() // collection -> Map(id -> data)
  const col = (name) => { if (!store.has(name)) store.set(name, new Map()); return store.get(name) }
  const apply = (target, update) => {
    for (const [k, v] of Object.entries(update)) {
      if (v === DELETE) delete target[k]
      else target[k] = v === TS ? new Date().toISOString() : v
    }
    return target
  }
  const docRef = (name, id) => ({
    id,
    async get() { const d = col(name).get(id); return { id, exists: d !== undefined, data: () => (d ? structuredClone(d) : undefined) } },
    async update(u) { if (!col(name).has(id)) throw new Error('NOT_FOUND'); apply(col(name).get(id), u) },
    async set(d) { col(name).set(id, apply({}, d)) },
    async delete() { col(name).delete(id) },
    __name: name,
  })
  const query = (name, filters = [], max = Infinity) => ({
    where(field, op, value) { if (op !== '==') throw new Error('only ==') ; return query(name, [...filters, [field, value]], max) },
    limit(n) { return query(name, filters, n) },
    orderBy() { return this },
    async get() {
      const docs = [...col(name)].filter(([, d]) => filters.every(([f, v]) => d[f] === v)).slice(0, max)
        .map(([id, d]) => ({ id, exists: true, data: () => structuredClone(d) }))
      return { docs, size: docs.length }
    },
    count() { return { get: async () => ({ data: () => ({ count: [...col(name)].filter(([, d]) => filters.every(([f, v]) => d[f] === v)).length }) }) } },
  })
  return {
    _store: store,
    collection: (name) => ({ doc: (id) => docRef(name, id), ...query(name), async add(d) { const id = `auto${col(name).size}`; col(name).set(id, apply({}, d)); return docRef(name, id) } }),
    getAll: (...refs) => Promise.all(refs.map((r) => r.get())),
    batch() {
      const ops = []
      return {
        set: (ref, d) => ops.push(() => ref.set(d)),
        update: (ref, d) => ops.push(() => ref.update(d)),
        commit: async () => { for (const op of ops) await op() },
      }
    },
  }
}
