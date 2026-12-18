"use client";

import { useState } from "react";
import type { AnalysisResult, TimingBreakdown } from "@/types";
import { formatDuration } from "@/lib/riskDisplay";

type SummaryPanelProps = {
  analysis: AnalysisResult;
  /** Optional: per-stage timing for the processing time breakdown. */
  timingBreakdown?: TimingBreakdown | null;
  onSelectAccount: (id: string) => void;
};

export function SummaryPanel({ analysis, timingBreakdown, onSelectAccount }: SummaryPanelProps) {
  const topAccounts = analysis.suspicious_accounts.slice(0, 5);
  const [showTimingBreakdown, setShowTimingBreakdown] = useState(false);
  const totalMs = timingBreakdown?.totalMs ?? analysis.summary.processing_time_seconds * 1000;

  return (
    <div className="grid gap-4 rounded-lg border border-zinc-200 bg-white p-4 shadow-sm md:grid-cols-4">
      <Metric label="Total Accounts" value={analysis.summary.total_accounts_analyzed.toLocaleString()} className="text-zinc-900" />
      <Metric
        label="Suspicious Accounts"
        value={analysis.summary.suspicious_accounts_flagged.toLocaleString()}
        className="text-amber-600"
      />
      <Metric label="Fraud Rings" value={analysis.summary.fraud_rings_detected.toLocaleString()} className="text-rose-600" />
      <div
        className="relative space-y-1 rounded outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
        onMouseEnter={() => setShowTimingBreakdown(true)}
        onMouseLeave={() => setShowTimingBreakdown(false)}
        onFocus={() => setShowTimingBreakdown(true)}
        onBlur={() => setShowTimingBreakdown(false)}
        tabIndex={timingBreakdown ? 0 : -1}
      >
        <div className="text-xs font-medium uppercase tracking-wide text-zinc-500">Processing Time</div>
        <div className="text-2xl font-semibold text-zinc-900">{formatDuration(totalMs)}</div>
        {showTimingBreakdown && timingBreakdown && timingBreakdown.stages.length > 0 && (
          <div className="absolute left-0 top-full z-30 mt-1 min-w-[260px] rounded-lg border border-zinc-200 bg-white p-3 shadow-lg md:left-auto md:right-0">
            <div className="mb-2 text-xs font-semibold text-zinc-700">Pipeline stage breakdown</div>
            <ul className="space-y-1.5 text-[11px] text-zinc-600">
              {timingBreakdown.stages.map((s) => (
                <li key={s.stageName} className="flex justify-between gap-4">
                  <span>{s.stageName}</span>
                  <span className="font-mono tabular-nums">
                    {s.timeMs.toFixed(1)} ms
                    {s.percentOfTotal != null && ` (${s.percentOfTotal}%)`}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      {topAccounts.length > 0 && (
        <div className="col-span-full mt-2 border-t border-zinc-100 pt-3">
          <div className="text-xs font-medium uppercase tracking-wide text-zinc-500">Top Suspicious Accounts</div>
          <ul className="mt-2 space-y-1 text-xs text-zinc-800">
            {topAccounts.map((acc) => (
              <li key={acc.account_id}>
                <button
                  type="button"
                  onClick={() => onSelectAccount(acc.account_id)}
                  className="flex w-full justify-between rounded px-1 py-0.5 text-left hover:bg-zinc-50"
                >
                  <span className="font-mono">{acc.account_id}</span>
                  <span className="ml-2 text-amber-700">{acc.suspicion_score.toFixed(1)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function Metric({ label, value, className }: { label: string; value: string; className: string }) {
  return (
    <div className="space-y-1">
      <div className="text-xs font-medium uppercase tracking-wide text-zinc-500">{label}</div>
      <div className={`text-2xl font-semibold ${className}`}>{value}</div>
    </div>
  );
}
