import type postgres from "postgres";
import { isAcrossClients, tenantId } from "./tenant.ts";

// The second wall (docs/MULTI-TENANCY.md, step 5). Every client table has row-level security: the database role
// `orchestra_tenant` sees and writes only rows whose tenant_id equals the transaction's `orchestra.tenant` setting
// (lib/schema.ts). `walled(sql)` runs every query in a short transaction that first sets the request's client and
// switches to that role, so a query that forgets its client finds nothing of anyone else's. Queries inside
// `acrossClients(...)` run as before (the lookups that find a request's client, and setup / Reset demo).
//
// postgres.js runs a query only when it is awaited (then/catch/finally/execute), and a query nested inside another
// is used for its text alone; so a top-level query is replaced, at the moment it runs, by the same text inside the
// walled transaction, and nested fragments keep working. If the database doesn't let this app use the role (for
// example a host that doesn't allow creating roles), the wall stays off and says so once in the logs.

type Sql = ReturnType<typeof postgres>;
type Q = Promise<unknown> & { execute?: () => unknown };

const g = globalThis as unknown as { __orchestraWall?: { ok: boolean; at: number; warned: boolean } };
const RECHECK_MS = 60_000;

async function wallReady(raw: Sql): Promise<boolean> {
  const s = (g.__orchestraWall ??= { ok: false, at: 0, warned: false });
  if (s.ok) return true;
  if (Date.now() - s.at < RECHECK_MS && s.at) return false;
  s.at = Date.now();
  try {
    // Really try it: switch to the role in a throwaway transaction and read a client table; and the policies exist.
    s.ok = await raw.begin(async (tx) => {
      const [p] = await tx`select count(*)::int as n from pg_policies where schemaname = 'public' and policyname = 'client_wall'`;
      if (Number((p as { n: number }).n) < 30) return false;
      await tx`select set_config('orchestra.tenant', 'demo', true), set_config('role', 'orchestra_tenant', true)`;
      await tx`select 1 from rules where tenant_id = 'demo' limit 1`;
      return true;
    }) as boolean;
  } catch {
    s.ok = false;
  }
  if (!s.ok && !s.warned) {
    s.warned = true;
    console.warn("database wall off: this database user can't use the orchestra_tenant role (lib/wall.ts)");
  }
  return s.ok;
}

/** For tests and the status check: whether the wall is on for this database. */
export async function wallOn(raw: Sql): Promise<boolean> {
  return wallReady(raw);
}
export function resetWallCheck() { g.__orchestraWall = undefined; }

async function enter(tx: Sql) {
  await tx`select set_config('orchestra.tenant', ${tenantId()}, true), set_config('role', 'orchestra_tenant', true)`;
}

export function walled(raw: Sql): Sql {
  const inWall = async <T>(run: (tx: Sql) => Promise<T>): Promise<T> => {
    if (isAcrossClients() || !(await wallReady(raw))) return run(raw);
    return raw.begin(async (tx) => { await enter(tx as unknown as Sql); return run(tx as unknown as Sql); }) as Promise<T>;
  };
  // Make a not-yet-run query run inside the wall when it is awaited.
  const patch = (q: Q, run: (tx: Sql) => Promise<unknown>) => {
    let p: Promise<unknown> | null = null;
    const go = () => (p ??= inWall(run));
    Object.defineProperties(q, {
      then: { value: (a?: (v: unknown) => unknown, b?: (e: unknown) => unknown) => go().then(a, b) },
      catch: { value: (b?: (e: unknown) => unknown) => go().catch(b) },
      finally: { value: (f?: () => void) => go().finally(f) },
      execute: { value: () => { void go(); return q; } },
    });
    return q;
  };
  return new Proxy(raw, {
    apply(target, _this, args: unknown[]) {
      const q = (target as unknown as (...a: unknown[]) => unknown)(...args);
      const tagged = Array.isArray(args[0]) && Array.isArray((args[0] as { raw?: unknown }).raw);
      return tagged ? patch(q as Q, (tx) => (tx as unknown as (...a: unknown[]) => Promise<unknown>)(...args)) : q;
    },
    get(target, prop, receiver) {
      if (prop === "begin") {
        return (...a: unknown[]) => {
          const fn = a[a.length - 1] as (tx: Sql) => unknown;
          const opts = a.length > 1 ? [a[0]] : [];
          if (isAcrossClients()) return (target.begin as (...x: unknown[]) => unknown)(...opts, fn);
          return wallReady(target).then((ok) => (target.begin as (...x: unknown[]) => unknown)(...opts, async (tx: Sql) => {
            if (ok) await enter(tx);
            return fn(tx);
          }));
        };
      }
      if (prop === "unsafe") {
        return (query: string, params?: unknown[], opts?: unknown) =>
          patch(target.unsafe(query, params as never, opts as never) as unknown as Q, (tx) => tx.unsafe(query, params as never, opts as never) as unknown as Promise<unknown>);
      }
      return Reflect.get(target, prop, receiver);
    },
  }) as Sql;
}
