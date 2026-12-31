// The service (service.ts) as Node runs it: data in SQLite, and proofs checked with the keys
// in circuits/build.

import { Service, type ServiceOptions } from "./service.ts";
import { SqliteStore } from "./store.ts";
import { verify } from "./zk.ts";

export * from "./service.ts";

export class Server extends Service {
  constructor(options: Partial<ServiceOptions> & Pick<ServiceOptions, "now">) {
    super({ ...options, store: options.store ?? new SqliteStore(), verify: options.verify ?? verify });
  }
}
