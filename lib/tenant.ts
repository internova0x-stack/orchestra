import { AsyncLocalStorage } from "node:async_hooks";

// Which client (tenant) the current request is for (docs/MULTI-TENANCY.md). Every request that touches a client's data
// runs inside `withTenant(id, fn)`; code reads it with `tenantId()`. Until the later steps resolve the client from the
// sign-in, API key, widget key or email address, everything runs as the "demo" client, exactly as before.

export const DEMO_TENANT = "demo";

const store = new AsyncLocalStorage<{ tenant: string }>();

/** Run `fn` for one client: every `tenantId()` read inside it, however deep, returns that client. */
export function withTenant<T>(tenant: string, fn: () => T): T {
  if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(tenant)) throw new Error("bad tenant id");
  return store.run({ tenant }, fn);
}

/** The client the current request is for (the demo client outside any request, as today). */
export function tenantId(): string {
  return store.getStore()?.tenant ?? DEMO_TENANT;
}
