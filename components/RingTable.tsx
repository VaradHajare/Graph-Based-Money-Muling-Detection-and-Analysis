import type { AnalysisResult, FraudRing } from "@/types";

type RingTableProps = {
  analysis: AnalysisResult;
};

const PATTERN_LABELS: Record<FraudRing["pattern_type"], string> = {
  cycle:         "Money Mule Cycle",
  layered_shell: "Layered Shell",
  smurfing:      "Smurfing",
};

const PATTERN_BADGE: Record<FraudRing["pattern_type"], string> = {
  cycle:         "bg-rose-100 text-rose-700 border border-rose-200",
  layered_shell: "bg-purple-100 text-purple-700 border border-purple-200",
  smurfing:      "bg-amber-100 text-amber-700 border border-amber-200",
};

function RiskBadge({ score }: { score: number }) {
  const label =
    score >= 80 ? "Severe" :
    score >= 60 ? "High" :
    score >= 40 ? "Moderate" :
    score >= 20 ? "Low" : "Minimal";

  const cls =
    score >= 80 ? "bg-indigo-950 text-white" :
    score >= 60 ? "bg-red-500 text-white" :
    score >= 40 ? "bg-orange-400 text-white" :
    score >= 20 ? "bg-yellow-300 text-zinc-800" :
                  "bg-green-200 text-green-900";

  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${cls}`}>
      {score.toFixed(1)}
      <span className="font-normal opacity-80">· {label}</span>
    </span>
  );
}

export function RingTable({ analysis }: RingTableProps) {
  if (analysis.fraud_rings.length === 0) {
    return (
      <div className="rounded-lg border border-zinc-200 bg-white p-4 text-sm text-zinc-500 shadow-sm">
        No fraud rings detected in this dataset.
      </div>
    );
  }

  const sorted = [...analysis.fraud_rings].sort((a, b) => b.risk_score - a.risk_score);

  return (
    <div className="overflow-x-auto rounded-lg border border-zinc-200 bg-white shadow-sm">
      <table className="min-w-full divide-y divide-zinc-200 text-sm">
        <thead className="bg-zinc-50">
          <tr>
            {["Ring", "Pattern", "Risk Score", "Members", "Accounts"].map((h) => (
              <th
                key={h}
                className="px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide text-zinc-500"
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100 bg-white">
          {sorted.map((ring) => (
            <tr key={ring.ring_id} className="hover:bg-zinc-50 transition-colors">
              <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs font-medium text-zinc-700">
                {ring.ring_id}
              </td>
              <td className="whitespace-nowrap px-3 py-2.5">
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${PATTERN_BADGE[ring.pattern_type]}`}>
                  {PATTERN_LABELS[ring.pattern_type]}
                </span>
              </td>
              <td className="whitespace-nowrap px-3 py-2.5">
                <RiskBadge score={ring.risk_score} />
              </td>
              <td className="whitespace-nowrap px-3 py-2.5 text-center font-semibold text-zinc-700">
                {ring.member_accounts.length}
              </td>
              <td className="px-3 py-2.5 text-xs text-zinc-500">
                <div className="flex flex-wrap gap-1">
                  {ring.member_accounts.map((id) => (
                    <span
                      key={id}
                      className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-zinc-700"
                    >
                      {id}
                    </span>
                  ))}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
