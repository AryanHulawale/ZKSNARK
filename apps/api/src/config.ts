// Settings for the API server and the verifier command, from the environment.

import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

// The SQLite database file. Override with QG_DB.
export const DATABASE = process.env.QG_DB ?? path.join(ROOT, "data", "queryguard.db");

// Listens on this machine only, unless HOST says otherwise (for example 0.0.0.0).
export const HOST = process.env.HOST ?? "127.0.0.1";
export const PORT = Number(process.env.PORT ?? 3000);

// The door for phones on the same network (door.ts): where it listens, and its
// certificate's file.
export const DOOR_HOST = process.env.DOOR_HOST ?? "0.0.0.0";
export const DOOR_PORT = Number(process.env.DOOR_PORT ?? 3443);
export const CERTIFICATE = path.join(path.dirname(DATABASE), "certificate.json");

// The built web app (npm run build:web), served at / when it exists.
export const WEB_ROOT = path.join(ROOT, "apps", "web", "dist");

// A page opened on this computer can become the admin without a setup code (see local.ts).
// Behind a web server that passes requests on, every request looks as if it came from here,
// so set NODE_ENV=production there.
export const LOCAL_ADMIN = process.env.NODE_ENV !== "production";

// Set by the pages' development server, which starts this one and wants it to stop with it.
export const STOP_WITH_PARENT = process.env.QG_STOP_WITH_PARENT === "1";
