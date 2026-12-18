import type { AnalysisResult } from "@/types";
import { RING_PATTERN_BADGE, RING_PATTERN_LABELS, riskLevel } from "@/lib/riskDisplay";

type RingTableProps = {
  analysis: AnalysisResult;
  highlightedRingId: string | null;
  selectedAccountId: string | null;
  onHighlightRing: (ringId: string | null) => void;
  onSelectAccount: (id: string) => void;
};

function RiskBadge({ score }: { score: number }) {
  const level = riskLevel(score);
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${level.badge}`}>
      {score.toFixed(1)}
      <span className="font-normal opacity-80">· {level.label}</span>
    </span>
  );
}

export function RingTable({
  analysis,
  highlightedRingId,
  selectedAccountId,
  onHighlightRing,
  onSelectAccount,
}: RingTableProps) {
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
              <th key={h} className="px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100 bg-white">
          {sorted.map((ring) => {
            const highlighted = ring.ring_id === highlightedRingId;
            const toggle = () => onHighlightRing(highlighted ? null : ring.ring_id);
            return (
              <tr
                key={ring.ring_id}
                onClick={toggle}
                className={`cursor-pointer transition-colors ${highlighted ? "bg-violet-50" : "hover:bg-zinc-50"}`}
                aria-selected={highlighted}
              >
                <td className="whitespace-nowrap px-3 py-2.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggle();
                    }}
                    className={`font-mono text-xs font-medium ${highlighted ? "text-violet-700" : "text-zinc-700"}`}
                    title={highlighted ? "Clear highlight" : "Highlight in graph"}
                  >
                    {ring.ring_id}
                  </button>
                </td>
                <td className="whitespace-nowrap px-3 py-2.5">
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${RING_PATTERN_BADGE[ring.pattern_type]}`}>
                    {RING_PATTERN_LABELS[ring.pattern_type]}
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
                      <button
                        key={id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectAccount(id);
                        }}
                        className={`rounded px-1.5 py-0.5 font-mono transition ${
                          id === selectedAccountId
                            ? "bg-blue-600 text-white"
                            : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200"
                        }`}
                        title="Open account details"
                      >
                        {id}
                      </button>
                    ))}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
