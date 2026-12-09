"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { RESET_EVENT } from "../components/events";
import type { Billing } from "@/lib/billing";

const fmt = (n: number, unit: string) => `${unit}${n.toLocaleString("en-GB", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const tokens = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
const monthName = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });

/** Plan and usage: what the institution pays Orkestra this month, and the AI usage behind it. */
export default function BillingPage() {
  const [b, setB] = useState<Billing | null>(null);
  const [month, setMonth] = useState<string>("");
  const [problem, setProblem] = useState<string | null>(null);
  const [inside, setInside] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/billing${month ? `?month=${month}` : ""}`, { cache: "no-store" });
      if (!res.ok) { setProblem("The database isn't connected yet."); return; }
      setProblem(null);
      setB(await res.json());
    } catch {
      setProblem("Couldn't reach the app's server.");
    }
  }, [month]);

  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === "visible" && load(), 15_000);
    window.addEventListener(RESET_EVENT, load);
    return () => { clearInterval(t); window.removeEventListener(RESET_EVENT, load); };
  }, [load]);

  if (problem) return <div className="empty">{problem}</div>;
  if (!b) return <div className="empty">Loading plan and usage…</div>;
  const c = b.currency;

  const conversations = b.usage.resolvedByAlexis + (b.usage.endedUnconfirmed ?? 0) + b.usage.handedOff;
  return (
    // Dec 9, Tomi: "Apple level design": a summary with the bill large, then the bill and AI usage as grouped lists, each
    // line's explanation under its name, the amount on the right.
    <div className="pu">
      <div className="pu-bar">
        <label className="pu-month">
          <span className="sr-only">Month</span>
          <select value={b.month} onChange={(e) => setMonth(e.target.value)} aria-label="Month">
            {b.months.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
          </select>
        </label>
        <p className="pu-hint">Sample plan. The real one is agreed with you and set on <Link href="/rules?category=Billing">Rules, Billing</Link>.</p>
      </div>

      <section className="pu-summary" aria-label="This month">
        <div className="pu-hero">
          <span className="pu-caption">Bill for {monthName(b.month)}</span>
          <span className="pu-amount">{fmt(b.invoice.total, c)}</span>
        </div>
        <div className="pu-figure"><span className="pu-caption">Resolved by Alexis</span><span className="pu-num">{b.usage.resolvedByAlexis.toLocaleString("en-GB")}</span></div>
        <div className="pu-figure"><span className="pu-caption">Handed to the team</span><span className="pu-num">{b.usage.handedOff.toLocaleString("en-GB")}</span></div>
      </section>

      <div className="pu-grid">
        <section aria-labelledby="pu-bill">
          <h2 className="pu-h" id="pu-bill">The bill</h2>
          <ul className="pu-list">
            <Line name="Platform fee" note={`Console, Rules, routing, drafted replies and APIs, with ${b.plan.included.toLocaleString("en-GB")} conversations included`} value={fmt(b.invoice.platformFee, c)} />
            <Line name="Conversations" note={`${conversations.toLocaleString("en-GB")} in all: ${b.usage.resolvedByAlexis} resolved by Alexis, ${b.usage.endedUnconfirmed ?? 0} ended without the customer confirming, ${b.usage.handedOff} handed to the team. ${b.usage.billable} beyond those included, at ${fmt(b.plan.perConversation, c)} each`} value={fmt(b.invoice.conversationCharge, c)} />
            <Line name="Helpdesk tickets analysed" note={`${b.usage.listened} in listen mode, at ${fmt(b.plan.perListened, c)} each`} value={fmt(b.invoice.listenCharge, c)} />
            <Line name="Total" note={b.usage.other ? `${b.usage.other} other conversations (open, or with nothing to resolve) aren't charged` : undefined} value={fmt(b.invoice.total, c)} total />
          </ul>
        </section>

        <section aria-labelledby="pu-ai">
          <h2 className="pu-h" id="pu-ai">AI usage</h2>
          <ul className="pu-list">
            <Line name="Model calls" value={b.ai.calls.toLocaleString("en-GB")} />
            <Line name="Input tokens" note={b.ai.cacheReadTokens ? `Plus ${tokens(b.ai.cacheReadTokens)} from the cache` : undefined} value={tokens(b.ai.inputTokens)} />
            <Line name="Output tokens" value={tokens(b.ai.outputTokens)} />
            <Line name="AI cost" note={b.plan.bankPaysAi ? "Billed to you by your AI provider, not by Orkestra" : undefined} value={fmt(b.ai.cost, c)} />
            <Line name="Per conversation" value={b.ai.perConversation == null ? "–" : fmt(b.ai.perConversation, c)} />
          </ul>
          <p className="pu-foot">Measured on every model call: Alexis, staff mode, drafts, translations and policy uploads. The prices per token are samples on the Rules screen.</p>
        </section>
      </div>

      <details className="pu-more" open={inside} onToggle={(e) => setInside((e.target as HTMLDetailsElement).open)}>
        <summary>
          <span>Orkestra&apos;s view</span>
          <span className="pu-more-note">For the seller, not the institution</span>
          <svg className="pu-chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4" /></svg>
        </summary>
        <ul className="pu-list">
          <Line name="Revenue this month" value={fmt(b.orchestra.revenue, c)} />
          <Line name="AI cost to Orkestra" note={b.plan.bankPaysAi ? "The institution pays its AI provider" : undefined} value={fmt(b.orchestra.aiCost, c)} />
          <Line name="Gross margin" note={b.orchestra.marginPct == null ? undefined : `${b.orchestra.marginPct}% of revenue`} value={fmt(b.orchestra.margin, c)} total />
        </ul>
        <p className="pu-foot">Before hosting and support costs. In a real deployment this section isn&apos;t shown to the institution.</p>
      </details>
    </div>
  );
}

function Line({ name, note, value, total }: { name: string; note?: string; value: string; total?: boolean }) {
  return (
    <li className={`pu-row${total ? " pu-total" : ""}`}>
      <span className="pu-name">{name}{note && <span className="pu-note">{note}</span>}</span>
      <span className="pu-value">{value}</span>
    </li>
  );
}
