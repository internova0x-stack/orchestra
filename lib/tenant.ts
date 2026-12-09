import { AsyncLocalStorage } from "node:async_hooks";
import { copyMode } from "./copy.ts";

// Which client (tenant) the current request is for (docs/MULTI-TENANCY.md). Code reads it with `tenantId()`.
//
// Step 2 (resolve the client on every way in): every route handler is wrapped in `tenantRequest`, which opens a scope
// for that request, starting as the demo client. Whatever identifies the caller then names the client from its own
// record with `useTenant`: the console sign-in (the staff account's client), an API key, the widget key, the support
// email's inbound secret, a connector's webhook token, the one-use email form link. The customer app, the sample
// customers and the simulated bank's reference API are the demo client's alone, so they keep the default.
// A request can name one client only: naming a second, different one is refused (it would mean mixed-up records).

export const DEMO_TENANT = "demo";

/**
 * The client a request belongs to until something names another: the demo client on the shared platform; in a dedicated
 * copy (lib/copy.ts), the copy's own institution, the only one it has.
 */
export function homeTenant(): string {
  return copyMode()?.id ?? DEMO_TENANT;
}
/** True only for the Demo bank on the shared platform: the one client whose screens and documents say "sample data". */
export function isDemoClient(): boolean {
  return !copyMode() && tenantId() === DEMO_TENANT;
}

const ID = /^[a-z0-9][a-z0-9-]{1,39}$/;

interface Scope { tenant: string; source: string | null; fixed: boolean; view?: "sandbox" | "live" | null }
const store = new AsyncLocalStorage<Scope>();

/** Run `fn` for one client: every `tenantId()` read inside it, however deep, returns that client. */
export function withTenant<T>(tenant: string, fn: () => T): T {
  if (!ID.test(tenant)) throw new Error("bad tenant id");
  return store.run({ tenant, source: "withTenant", fixed: true }, fn);
}

/** The client the current request is for (the demo client outside any request, as today). */
export function tenantId(): string {
  return store.getStore()?.tenant ?? homeTenant();
}

/** How the current request's client was worked out ("sign-in", "API key", …), or null while it is the default. */
export function tenantSource(): string | null {
  return store.getStore()?.source ?? null;
}

/**
 * Which side of a signed-up company's console the signed-in person is looking at (lib/sandbox.ts): "sandbox" (conversations
 * with sample records) or "live" (real customers); null when there is only one side, so nothing is left out.
 */
export function consoleView(): "sandbox" | "live" | null {
  return store.getStore()?.view ?? null;
}
export function setConsoleView(view: "sandbox" | "live" | null): void {
  const s = store.getStore();
  if (s) s.view = view;
}

/**
 * Wrap a route handler: the request runs in its own client scope (the demo client until something names another).
 * Every handler under app/api is wrapped (a test checks).
 */
export function tenantRequest<A extends unknown[], R>(handler: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  return (...args: A) => store.run({ tenant: homeTenant(), source: null, fixed: false }, () => handler(...args));
}

/**
 * The caller has been identified as belonging to `tenant` (read from the record that identified it). Sets the client
 * for the rest of the request. Outside a request scope (tests, scripts) it does nothing. Throws if the request was
 * already identified as a different client.
 */
export function useTenant(tenant: string | null | undefined, source: string): void {
  const s = store.getStore();
  if (!s) return;
  const t = tenant || homeTenant();
  if (!ID.test(t)) throw new Error("bad tenant id");
  if ((s.fixed || s.source) && s.tenant !== t) throw new Error(`request already belongs to another client (${s.source})`);
  if (s.fixed) return;
  s.tenant = t;
  s.source = s.source ?? source;
}

// Lookups that must see every client: the ones that find out which client a request belongs to (sign-in, an API key,
// the widget key, the email's inbound secret, a connector's webhook token, the email form link) and setting up or
// resetting the database. Inside `acrossClients` the database wall (lib/wall.ts) is not applied.
const across = new AsyncLocalStorage<boolean>();
export function acrossClients<T>(fn: () => T): T {
  return across.run(true, fn);
}
export function isAcrossClients(): boolean {
  return across.getStore() === true;
}
