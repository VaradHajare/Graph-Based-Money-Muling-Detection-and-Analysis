"use client";

import { useMemo, useState } from "react";
import type { AnalyzeApiResponse } from "@/types";
import { TransactionGraph } from "@/components/TransactionGraph";
import { Markdown } from "@/components/Markdown";
import { PATTERN_CONFIG, formatAmount, formatUtc, riskLevel } from "@/lib/riskDisplay";

type AccountDetailProps = {
  result: AnalyzeApiResponse;
  accountId: string;
  highlightedRingId: string | null;
  onSelectAccount: (id: string | null) => void;
  onHighlightRing: (ringId: string | null) => void;
};

type Counterparty = { id: string; sentCount: number; sentAmount: number; receivedCount: number; receivedAmount: number };

const COUNTERPARTY_LIMIT = 8;

export function AccountDetail({
  result,
  accountId,
  highlightedRingId,
  onSelectAccount,
  onHighlightRing,
}: AccountDetailProps) {
  const node = useMemo(() => result.graphNodes.find((n) => n.id === accountId) ?? null, [result, accountId]);
  const context = result.nodeExplainerContext?.[accountId];
  const timestamps = useMemo(() => result.nodeTimestamps?.[accountId] ?? [], [result, accountId]);

  const counterparties = useMemo(() => {
    const byId = new Map<string, Counterparty>();
    const get = (id: string) => {
      let c = byId.get(id);
      if (!c) {
        c = { id, sentCount: 0, sentAmount: 0, receivedCount: 0, receivedAmount: 0 };
        byId.set(id, c);
      }
      return c;
    };
    for (const e of result.graphEdges) {
      if (e.source === accountId && e.target !== accountId) {
        const c = get(e.target);
        c.sentCount += e.count;
        c.sentAmount += e.amount;
      } else if (e.target === accountId && e.source !== accountId) {
        const c = get(e.source);
        c.receivedCount += e.count;
        c.receivedAmount += e.amount;
      }
    }
    return [...byId.values()].sort(
      (a, b) => b.sentAmount + b.receivedAmount - (a.sentAmount + a.receivedAmount) || a.id.localeCompare(b.id),
    );
  }, [result, accountId]);

  const [explanation, setExplanation] = useState<string | null>(null);
  const [explainError, setExplainError] = useState("");
  const [explaining, setExplaining] = useState(false);

  if (!node) return null;

  const level = riskLevel(node.suspicion_score);
  const breakdown = context?.scoreBreakdown ?? [];
  const rawTotal = breakdown.reduce((s, c) => s + c.points, 0);
  // The API returns each account's timestamps sorted ascending.
  const firstSeen = timestamps.length ? timestamps[0]! : null;
  const lastSeen = timestamps.length ? timestamps[timestamps.length - 1]! : null;

  const handleExplain = async () => {
    if (!context) return;
    setExplaining(true);
    setExplainError("");
    try {
      const res = await fetch("/api/explain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ context }),
      });
      const data = (await res.json().catch(() => ({}))) as { explanation?: string; error?: string };
      if (!res.ok || data.error) setExplainError(data.error ?? `Request failed (${res.status}).`);
      else setExplanation(data.explanation ?? "");
    } catch (e) {
      setExplainError(e instanceof Error ? e.message : "Request failed.");
    } finally {
      setExplaining(false);
    }
  };

  return (
    <div className="flex flex-col">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 border-b border-zinc-100 px-4 py-3">
        <div className="min-w-0 space-y-1">
          <div className="break-all font-mono text-sm font-semibold text-zinc-900">{node.id}</div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${level.badge}`}>
              {node.suspicion_score.toFixed(1)} · {level.label}
            </span>
            {node.ring_id && (
              <button
                type="button"
                onClick={() => onHighlightRing(highlightedRingId === node.ring_id ? null : node.ring_id!)}
                className={`rounded-full border px-2 py-0.5 font-mono text-[11px] transition ${
                  highlightedRingId === node.ring_id
                    ? "border-violet-600 bg-violet-600 text-white"
                    : "border-violet-200 bg-violet-50 text-violet-700 hover:border-violet-400"
                }`}
                title="Highlight this ring in the graph"
              >
                {node.ring_id}
              </button>
            )}
            {node.detected_patterns.map((p) => (
              <span key={p} className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${PATTERN_CONFIG[p].className}`}>
                {PATTERN_CONFIG[p].label}
              </span>
            ))}
          </div>
        </div>
        <button
          type="button"
          onClick={() => onSelectAccount(null)}
          className="shrink-0 rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
          aria-label="Close account details"
          title="Close"
        >
          ✕
        </button>
      </div>

      <div className="space-y-4 px-4 py-3">
        {/* Stats */}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-3">
          <Stat label="Incoming transactions" value={node.in_degree.toLocaleString()} />
          <Stat label="Outgoing transactions" value={node.out_degree.toLocaleString()} />
          <Stat label="Counterparties" value={counterparties.length.toLocaleString()} />
          <Stat label="Total received" value={formatAmount(node.amount_in)} />
          <Stat label="Total sent" value={formatAmount(node.amount_out)} />
          <Stat
            label="Active"
            value={firstSeen !== null && lastSeen !== null ? `${formatUtc(firstSeen, false)} → ${formatUtc(lastSeen, false)}` : "—"}
          />
        </dl>

        {/* Score breakdown */}
        <section>
          <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-zinc-500">Why this score</h3>
          {breakdown.length > 0 ? (
            <table className="w-full text-xs">
              <tbody className="divide-y divide-zinc-100">
                {breakdown.map((c) => (
                  <tr key={c.rule}>
                    <td className="py-1 pr-3 text-zinc-700">{c.rule}</td>
                    <td
                      className={`py-1 text-right font-mono font-semibold tabular-nums ${c.points < 0 ? "text-emerald-700" : "text-zinc-900"}`}
                    >
                      {c.points > 0 ? "+" : ""}
                      {c.points}
                    </td>
                  </tr>
                ))}
                <tr className="border-t-2 border-zinc-200">
                  <td className="py-1 pr-3 font-semibold text-zinc-800">
                    Suspicion score
                    {rawTotal > 100 && <span className="ml-1 font-normal text-zinc-500">(raw {rawTotal}, capped at 100)</span>}
                  </td>
                  <td className="py-1 text-right font-mono font-bold tabular-nums text-zinc-900">
                    {node.suspicion_score.toFixed(1)}
                  </td>
                </tr>
              </tbody>
            </table>
          ) : (
            <p className="text-xs text-zinc-500">Not flagged. No detection rule matched this account.</p>
          )}
        </section>

        {/* Activity */}
        <section>
          <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-zinc-500">Activity</h3>
          <TransactionGraph timestampsMs={timestamps} />
        </section>

        {/* Counterparties */}
        {counterparties.length > 0 && (
          <section>
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-zinc-500">
              Top counterparties by amount
            </h3>
            <ul className="divide-y divide-zinc-100 text-xs">
              {counterparties.slice(0, COUNTERPARTY_LIMIT).map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-3 py-1">
                  <button
                    type="button"
                    onClick={() => onSelectAccount(c.id)}
                    className="truncate font-mono text-zinc-800 underline-offset-2 hover:text-blue-700 hover:underline"
                  >
                    {c.id}
                  </button>
                  <span className="shrink-0 text-right tabular-nums text-zinc-600">
                    {c.receivedCount > 0 && (
                      <span title="Received from this account">
                        ← {formatAmount(c.receivedAmount)} ({c.receivedCount})
                      </span>
                    )}
                    {c.receivedCount > 0 && c.sentCount > 0 && <span className="mx-1 text-zinc-300">·</span>}
                    {c.sentCount > 0 && (
                      <span title="Sent to this account">
                        → {formatAmount(c.sentAmount)} ({c.sentCount})
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
            {counterparties.length > COUNTERPARTY_LIMIT && (
              <p className="mt-1 text-[11px] text-zinc-400">
                and {counterparties.length - COUNTERPARTY_LIMIT} more
              </p>
            )}
          </section>
        )}

        {/* AI explanation */}
        {context && (
          <section className="rounded-md border border-violet-100 bg-violet-50/50 p-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-violet-800">AI explanation</h3>
              <button
                type="button"
                onClick={handleExplain}
                disabled={explaining}
                className="rounded-md bg-violet-600 px-2.5 py-1 text-[11px] font-semibold text-white shadow-sm transition hover:bg-violet-700 disabled:cursor-not-allowed disabled:bg-violet-300"
              >
                {explaining ? "Explaining…" : explanation ? "Regenerate" : "Explain with AI"}
              </button>
            </div>
            {explainError && <p className="mt-2 text-xs text-red-700">{explainError}</p>}
            {explanation && (
              <div className="mt-2 text-xs">
                <Markdown>{explanation}</Markdown>
              </div>
            )}
            {!explanation && !explainError && (
              <p className="mt-1 text-[11px] text-violet-700/80">
                Sends this account&apos;s metrics and score breakdown to Gemini for a plain-language explanation.
              </p>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[10px] uppercase tracking-wide text-zinc-400">{label}</dt>
      <dd className="font-medium tabular-nums text-zinc-800">{value}</dd>
    </div>
  );
}
