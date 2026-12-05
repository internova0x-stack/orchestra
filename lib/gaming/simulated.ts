import type { Sql } from "../db.ts";
import { tenantId } from "../tenant.ts";
import type { Bet, Bonus, GamActionResult, GamingConnector, Player, PlayerCheck, Transaction } from "./contract.ts";

// The simulated operator behind the Gaming Connector API: the seeded gam_* tables in this app's own database, one set per
// sample client (tenants.sample). Like a real operator it never sends card, account or wallet numbers in full.

const iso = (d: Date | string | null) => (d == null ? null : new Date(d).toISOString());
const letters = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
const compact = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
const up = (s: string) => s.trim().toUpperCase();
const str = (v: unknown) => (v == null ? null : String(v));
const done = (status: string, ref: string | null = null): GamActionResult => ({ accepted: true, operator_reference: ref, status });
const refused = (status: string): GamActionResult => ({ accepted: false, operator_reference: null, status });

type PlayerRow = { id: string; full_name: string; first_name: string; country: string; currency: string; balance: string; bonus_balance: string;
  verification: Player["verification"]; verification_needed: string | null; limit_daily: string | null; limit_weekly: string | null; limit_monthly: string | null;
  pending_increase: Player["pending_increase"]; break_kind: "cooling_off" | "self_exclusion" | null; break_until: Date | null; review_hold: boolean };

export function simulatedOperator(sql: Sql): GamingConnector {
  const t = () => tenantId();
  const player = async (id: string) => (await sql<PlayerRow[]>`select id, full_name, first_name, country, currency, balance::text as balance,
      bonus_balance::text as bonus_balance, verification, verification_needed, limit_daily::text as limit_daily, limit_weekly::text as limit_weekly,
      limit_monthly::text as limit_monthly, pending_increase, break_kind, break_until, review_hold
    from gam_players where tenant_id = ${t()} and id = ${id}`)[0] ?? null;
  const txRows = (playerId: string, id?: string) => sql<(Omit<Transaction, "created_at" | "completed_at"> & { created_at: Date; completed_at: Date | null })[]>`
    select id, kind, amount::text as amount, currency, method, status, created_at, completed_at, failure, money_taken, review_hold, retry_reference
    from gam_transactions where tenant_id = ${t()} and player_id = ${playerId} ${id ? sql`and upper(id) = ${up(id)}` : sql``}
    order by created_at desc limit 10`;

  return {
    /** Full name, date of birth, and their account number (any spacing or case). */
    async verifyIdentity(c: PlayerCheck) {
      const name = letters(c.full_name ?? "");
      const number = compact(c.account_number ?? "");
      if (!name || !/^\d{4}-\d{2}-\d{2}$/.test(c.date_of_birth ?? "") || number.length < 4) return { player_id: null };
      const rows = await sql<{ id: string; full_name: string }[]>`select id, full_name from gam_players
        where tenant_id = ${t()} and date_of_birth = ${c.date_of_birth}`;
      const r = rows.find((x) => letters(x.full_name) === name && compact(x.id) === number);
      return { player_id: r?.id ?? null };
    },

    async getPlayer(id: string): Promise<Player | null> {
      const r = await player(id);
      if (!r) return null;
      const active = r.break_kind && r.break_until && r.break_until.getTime() > Date.now();
      return { id: r.id, full_name: r.full_name, first_name: r.first_name, country: r.country, currency: r.currency, balance: r.balance,
        bonus_balance: r.bonus_balance, verification: r.verification, verification_needed: r.verification_needed,
        deposit_limits: { daily: r.limit_daily, weekly: r.limit_weekly, monthly: r.limit_monthly }, pending_increase: r.pending_increase ?? null,
        break: active ? { kind: r.break_kind!, until: iso(r.break_until)! } : null, review_hold: r.review_hold };
    },

    async listTransactions(playerId, q) {
      return (await txRows(playerId, q.id)).map((r) => ({ ...r, created_at: iso(r.created_at)!, completed_at: iso(r.completed_at) }));
    },

    async retryWithdrawal(playerId, transactionId, req) {
      const [w] = await txRows(playerId, transactionId);
      if (!w || w.kind !== "withdrawal") return refused("not_found");
      if (w.retry_reference) return done("already_retried", w.retry_reference);
      if (w.review_hold) return refused("review_hold");
      if (w.status !== "failed") return refused(w.status);
      const p = await player(playerId);
      if (p?.verification !== "approved") return refused("verification_needed");
      await sql`update gam_transactions set status = 'processing', failure = null, retry_reference = ${req.reference}
        where tenant_id = ${t()} and id = ${w.id}`;
      return done("processing", req.reference);
    },

    async listBets(playerId, q): Promise<Bet[]> {
      const rows = await sql<(Omit<Bet, "placed_at" | "settled_at" | "result_expected" | "potential_return"> & { placed_at: Date; settled_at: Date | null; result_expected: Date | null })[]>`
        select id, placed_at, market, selection, stake::text as stake, odds::text as odds, currency, status, market_status, result_expected, settled_at, payout::text as payout
        from gam_bets where tenant_id = ${t()} and player_id = ${playerId} ${q.id ? sql`and upper(id) = ${up(q.id)}` : sql``}
        order by placed_at desc limit 10`;
      return rows.map((r) => ({ ...r, placed_at: iso(r.placed_at)!, settled_at: iso(r.settled_at), result_expected: iso(r.result_expected),
        potential_return: (Number(r.stake) * Number(r.odds)).toFixed(2), payout: str(r.payout) }));
    },

    async listBonuses(playerId): Promise<Bonus[]> {
      return [...await sql<Bonus[]>`select id, name, amount::text as amount, currency, wagering_required::text as wagering_required, wagered::text as wagered,
          to_char(expires, 'YYYY-MM-DD') as expires, status
        from gam_bonuses where tenant_id = ${t()} and player_id = ${playerId} order by expires desc nulls last, id`];
    },

    async setDepositLimit(playerId, limit, req) {
      const p = await player(playerId);
      if (!p) return refused("not_found");
      const amount = Number(limit.amount);
      if (!(amount > 0)) return refused("increase_not_allowed");
      const now = { daily: p.limit_daily, weekly: p.limit_weekly, monthly: p.limit_monthly }[limit.period];
      if (now != null && amount >= Number(now)) return refused(amount === Number(now) ? "already_set" : "increase_not_allowed");
      const value = amount.toFixed(2);
      if (limit.period === "daily") await sql`update gam_players set limit_daily = ${value} where tenant_id = ${t()} and id = ${playerId}`;
      if (limit.period === "weekly") await sql`update gam_players set limit_weekly = ${value} where tenant_id = ${t()} and id = ${playerId}`;
      if (limit.period === "monthly") await sql`update gam_players set limit_monthly = ${value} where tenant_id = ${t()} and id = ${playerId}`;
      return done("applied", req.reference);
    },

    async startBreak(playerId, brk, req) {
      const p = await player(playerId);
      if (!p) return refused("not_found");
      const until = new Date(Date.now() + brk.days * 86_400_000);
      if (p.break_until && p.break_until > until) return { ...refused("longer_break_already"), until: iso(p.break_until) };
      await sql`update gam_players set break_kind = ${brk.kind}, break_until = ${until} where tenant_id = ${t()} and id = ${playerId}`;
      return { ...done("started", req.reference), until: until.toISOString() };
    },
  };
}
