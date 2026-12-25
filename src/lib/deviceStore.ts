/** One IndexedDB store in a database of its own. */
export interface DeviceStore {
  /** Resolves to null when the device keeps nothing, as in some private windows. */
  run<T>(mode: IDBTransactionMode, requests: (store: IDBObjectStore) => { readonly result: T }[]): Promise<T[] | null>;
}

export function deviceStore(databaseName: string, storeName: string, options?: IDBObjectStoreParameters): DeviceStore {
  const open = () =>
    new Promise<IDBDatabase | null>((resolve) => {
      try {
        const request = indexedDB.open(databaseName, 1);
        request.onupgradeneeded = () => request.result.createObjectStore(storeName, options);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });

  return {
    async run<T>(mode: IDBTransactionMode, requests: (store: IDBObjectStore) => { readonly result: T }[]) {
      const database = await open();
      if (!database) return null;
      return new Promise<T[] | null>((resolve) => {
        try {
          const tx = database.transaction(storeName, mode);
          const made = requests(tx.objectStore(storeName));
          tx.oncomplete = () => resolve(made.map((r) => r.result));
          tx.onerror = tx.onabort = () => resolve(null);
        } catch {
          resolve(null);
        } finally {
          database.close();
        }
      });
    },
  };
}
