// The type check fails here when the client and what TypeScript programs are told about it
// (queryguard-client.d.mts) part ways. Nothing runs.

import type * as Real from "./client.ts";
import type * as Told from "../queryguard-client.mjs";

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Fits<A, B> = [A] extends [B] ? true : false;
type Public<T, Without extends keyof T = never> = { [K in Exclude<keyof T, Without>]: T[K] };

const holds = <_ extends true>() => undefined;

holds<Same<keyof typeof Real, keyof typeof Told>>();
holds<Same<Public<Real.QueryGuard, "receipt">, Public<Told.QueryGuard, "receipt">>>();
holds<Fits<Real.Receipt, Told.Receipt>>(); // of what is in one, programs are told less
holds<Same<ConstructorParameters<typeof Real.QueryGuard>, ConstructorParameters<typeof Told.QueryGuard>>>();
holds<Same<Public<Real.QueryGuardError>, Public<Told.QueryGuardError>>>();
holds<Same<Awaited<ReturnType<typeof Real.readHook>>, Told.ReadHook>>();
holds<Same<Real.CheckedReceipt, Told.CheckedReceipt>>();
holds<Same<typeof Real.makeKey, typeof Told.makeKey>>();
