// What an app keeps in this browser, and nowhere else: a small key-value store in
// IndexedDB, one database for each app. Key pairs are kept as CryptoKeys (the private half
// can sign but can't be read out); big integers are kept as they are.

const STORE = "kv";

export type Storage = {
  read<T>(key: string): Promise<T | undefined>;
  write(key: string, value: unknown): Promise<void>; // done once it is on disk
  wipe(): Promise<void>;
};

export function openStorage(name: string): Storage {
  let opened: Promise<IDBDatabase> | null = null;

  const database = () =>
    (opened ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }));

  // The phone relies on a write being kept once it resolves: QueryGuard's record of an
  // answer has to be there before the answer is sent.
  async function inStore<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest): Promise<T> {
    const db = await database();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, mode, { durability: mode === "readwrite" ? "strict" : "default" });
      const request = work(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result as T);
      transaction.onabort = () => reject(transaction.error ?? request.error);
    });
  }

  return {
    read: <T>(key: string) => inStore<T | undefined>("readonly", (store) => store.get(key)),
    write: (key, value) => inStore<void>("readwrite", (store) => store.put(value, key)),
    wipe: () => inStore<void>("readwrite", (store) => store.clear()),
  };
}

// The same in this page's memory, gone when it closes: for the demo's simulated phones.
export function memoryStorage(): Storage {
  const kept = new Map<string, unknown>();
  return {
    read: async <T>(key: string) => kept.get(key) as T | undefined,
    write: async (key, value) => void kept.set(key, value),
    wipe: async () => kept.clear(),
  };
}

// WebCrypto, and so every key here, only works on localhost or over HTTPS.
export function needSecurePage(): void {
  if (!window.isSecureContext || !crypto.subtle) {
    throw new Error("This page needs a secure connection: open it on localhost, or over HTTPS. On the computer that runs QueryGuard, the start page has \"Use a real phone\", which gives you such an address.");
  }
}
