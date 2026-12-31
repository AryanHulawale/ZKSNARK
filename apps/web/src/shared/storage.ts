// What an app keeps in this browser, and nowhere else: a small key-value store in
// IndexedDB, one database for each app. Key pairs are kept as CryptoKeys (the private half
// can sign but can't be read out); big integers are kept as they are.

import { currentSpace, hosted } from "./space.ts";

const STORE = "kv";

export type Storage = {
  read<T>(key: string): Promise<T | undefined>;
  readAll<T>(start: string): Promise<Map<string, T>>; // every value whose key starts with this
  readBetween<T>(first: string, last: string): Promise<Map<string, T>>; // the values of these keys and all between them, in order
  write(key: string, value: unknown): Promise<void>; // done once it is on disk; undefined deletes
  writeAll(values: ReadonlyMap<string, unknown>): Promise<void>; // all of them, or none
  wipe(): Promise<void>;
  keep(): Promise<void>; // asks the browser not to clear it by itself, as some do when the disk is full or after a week without a visit
};

// Each organisation this browser has been in has storage of its own, apart from what the
// visitor had before.
const inSpace = (name: string, space = hosted ? currentSpace() : undefined) => (space ? `${name} ${space}` : name);

export const openStorage = (name: string): Storage => open(() => inSpace(name));

// In the storage of an organisation this browser is about to enter, or to leave.
export const storageIn = (name: string, space: string): Storage => open(() => inSpace(name, space));

function open(name: () => string): Storage {
  let opened: Promise<IDBDatabase> | null = null;

  const database = () =>
    (opened ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(name(), 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }));

  // The phone relies on a write being kept once it resolves: QueryGuard's record of an
  // answer has to be there before the answer is sent.
  async function inStore<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => () => T): Promise<T> {
    const db = await database();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, mode, { durability: mode === "readwrite" ? "strict" : "default" });
      const result = work(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(result());
      transaction.onabort = () => reject(transaction.error);
    });
  }

  const writeAll = (values: ReadonlyMap<string, unknown>) =>
    inStore<void>("readwrite", (store) => {
      for (const [key, value] of values) value === undefined ? store.delete(key) : store.put(value, key);
      return () => undefined;
    });

  const readBetween = <T>(first: string, last: string) =>
    inStore("readonly", (store) => {
      const those = IDBKeyRange.bound(first, last);
      const [keys, values] = [store.getAllKeys(those), store.getAll(those)]; // both in the order of the keys
      return () => new Map(keys.result.map((key, i) => [key as string, values.result[i] as T]));
    });

  return {
    read: <T>(key: string) =>
      inStore("readonly", (store) => {
        const request = store.get(key);
        return () => request.result as T | undefined;
      }),
    readAll: <T>(start: string) => readBetween<T>(start, `${start}\uffff`),
    readBetween,
    write: (key, value) => writeAll(new Map([[key, value]])),
    writeAll,
    wipe: () =>
      inStore<void>("readwrite", (store) => {
        store.clear();
        return () => undefined;
      }),
    keep: async () => {
      if (!(await navigator.storage?.persisted?.())) await navigator.storage?.persist?.();
    },
  };
}

// The same in this page's memory, gone when it closes: for the demo's simulated phones.
export function memoryStorage(): Storage {
  const kept = new Map<string, unknown>();
  const put = (key: string, value: unknown) => (value === undefined ? kept.delete(key) : kept.set(key, value));
  const readBetween = async <T>(first: string, last: string) =>
    new Map([...kept].filter(([key]) => key >= first && key <= last).sort(([a], [b]) => (a < b ? -1 : 1))) as Map<string, T>;
  return {
    read: async <T>(key: string) => kept.get(key) as T | undefined,
    readAll: <T>(start: string) => readBetween<T>(start, `${start}\uffff`),
    readBetween,
    write: async (key, value) => void put(key, value),
    writeAll: async (values) => values.forEach((value, key) => put(key, value)),
    wipe: async () => kept.clear(),
    keep: async () => {},
  };
}

// WebCrypto, and so every key here, only works on localhost or over HTTPS.
export function needSecurePage(): void {
  if (!window.isSecureContext || !crypto.subtle) {
    throw new Error("This page needs a secure connection: open it on localhost, or over HTTPS. On the computer that runs QueryGuard, the start page has \"Use a real phone\", which gives you such an address.");
  }
}
