type Asked<T> = Pick<IDBRequest, 'addEventListener'> & { readonly result: T };

/** One IndexedDB store in a database of its own. */
export interface DeviceStore {
  /** Resolves to null when the device keeps nothing, as in some private windows. */
  run<T>(mode: IDBTransactionMode, requests: (store: IDBObjectStore) => Asked<T>[]): Promise<T[] | null>;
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
    async run<T>(mode: IDBTransactionMode, requests: (store: IDBObjectStore) => Asked<T>[]) {
      const database = await open();
      if (!database) return null;
      return new Promise<T[] | null>((resolve) => {
        try {
          const tx = database.transaction(storeName, mode);
          // Unpacking a value takes time, so each has its own turn. All of them at the end would stop the page.
          const results: T[] = [];
          requests(tx.objectStore(storeName)).forEach((r, i) => r.addEventListener('success', () => (results[i] = r.result)));
          tx.oncomplete = () => resolve(results);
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
