// Lightweight runtime fixture. Chromium tests verify persistence, transaction isolation,
// durability and crash recovery; this fixture deliberately permits legacy store reuse.
export function createFakeIndexedDb() {
  const databases = new Map()
  const clone = (value) => value === undefined ? undefined : structuredClone(value)
  const request = () => ({ result: undefined, error: null, onsuccess: null, onerror: null })

  function createTransaction(state, storeNames) {
    let pending = 0
    let revision = 0
    let aborted = false
    const snapshots = new Map()
    const transaction = {
      error: null, oncomplete: null, onabort: null, onerror: null,
      abort() {
        if (aborted) return
        aborted = true
        for (const [store, records] of snapshots) store.records = records
        queueMicrotask(() => transaction.onabort?.({ target: transaction }))
      },
      objectStore(name = Array.isArray(storeNames) ? storeNames[0] : storeNames) {
        const store = state.stores.get(name)
        if (!store) throw new Error(`Missing store: ${name}`)
        return wrapStore(store, transaction, enqueue)
      },
    }
    function completeWhenIdle() {
      const expected = ++revision
      queueMicrotask(() => {
        if (!aborted && pending === 0 && revision === expected) {
          snapshots.clear()
          transaction.oncomplete?.({ target: transaction })
        }
      })
    }
    function enqueue(operation, changedStore) {
      const req = request()
      req.transaction = transaction
      pending++
      revision++
      queueMicrotask(() => {
        if (aborted) return
        try {
          if (changedStore && !snapshots.has(changedStore)) {
            snapshots.set(changedStore, new Map(changedStore.records))
          }
          req.result = operation()
        } catch (error) {
          req.error = error
          transaction.error = error
          req.onerror?.({ target: req })
          transaction.onerror?.({ target: transaction })
          transaction.abort()
          return
        }
        req.onsuccess?.({ target: req })
        pending--
        if (pending === 0) completeWhenIdle()
      })
      return req
    }
    completeWhenIdle()
    return transaction
  }

  function wrapStore(store, transaction, enqueue) {
    const write = (value, addOnly) => {
      const stored = clone(value)
      return enqueue(() => {
        const key = stored[store.keyPath]
        if (addOnly && store.records.has(key)) {
          throw new DOMException('Key already exists', 'ConstraintError')
        }
        store.records.set(key, stored)
        return key
      }, store)
    }
    return {
      keyPath: store.keyPath,
      transaction,
      indexNames: { contains: (name) => store.indexes.has(name) },
      createIndex(name, keyPath) {
        store.indexes.set(name, keyPath)
        return { name, keyPath }
      },
      add: (value) => write(value, true),
      put: (value) => write(value, false),
      getKey: (key) => enqueue(() => store.records.has(key) ? key : undefined),
      get: (key) => enqueue(() => clone(store.records.get(key))),
      getAll: () => enqueue(() => Array.from(store.records.values(), clone)),
      delete: (key) => enqueue(() => { store.records.delete(key) }, store),
      index(name) {
        if (!store.indexes.has(name)) throw new Error(`Missing index: ${name}`)
        const keyPath = store.indexes.get(name)
        return {
          getKey: (filter) => enqueue(() => Array.from(store.records.values()).find(row => row[keyPath] === filter)?.[store.keyPath]),
          getAll: (filter) => enqueue(() => Array.from(store.records.values())
            .filter((item) => filter === undefined || item[keyPath] === filter).map(clone)),
        }
      },
    }
  }

  return {
    databases: async () => Array.from(databases, ([name, db]) => ({ name, version: db.version })),
    open(name, version) {
      const req = { ...request(), onupgradeneeded: null, transaction: null }
      queueMicrotask(() => {
        let state = databases.get(name)
        const requestedVersion = version ?? state?.version ?? 1
        if (state && requestedVersion < state.version) {
          req.error = new DOMException('Database version is newer', 'VersionError')
          req.onerror?.({ target: req })
          return
        }
        const upgrade = !state || state.version < requestedVersion
        if (!state) {
          state = { version: requestedVersion, stores: new Map() }
          databases.set(name, state)
        }
        req.result = {
          name,
          get version() { return state.version },
          objectStoreNames: { contains: (storeName) => state.stores.has(storeName) },
          createObjectStore(storeName, { keyPath }) {
            const store = { keyPath, indexes: new Map(), records: new Map() }
            state.stores.set(storeName, store)
            return req.transaction.objectStore(storeName)
          },
          transaction: (storeNames) => createTransaction(state, storeNames),
          close() {},
        }
        if (upgrade) {
          state.version = requestedVersion
          req.transaction = createTransaction(state)
          req.onupgradeneeded?.({ target: req })
        }
        req.onsuccess?.({ target: req })
      })
      return req
    },
  }
}
