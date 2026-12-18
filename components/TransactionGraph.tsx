"use client";

import { useMemo } from "react";
import { rolling72hCounts } from "@/lib/transactionTimeSeries";
import { SCORING_RULES } from "@/lib/scoring";
import { formatUtc } from "@/lib/riskDisplay";

const CHART_WIDTH = 640;
const CHART_HEIGHT = 220;
const PAD = { left: 40, right: 16, top: 16, bottom: 30 };
const VELOCITY_THRESHOLD = SCORING_RULES.highVelocity.maxTxIn72h;

type TransactionGraphProps = {
  /** Transaction timestamps (ms) for this account only, in any order. */
  timestampsMs: number[];
};

/** Rolling 72-hour transaction count for one account, with the high-velocity threshold marked. */
export function TransactionGraph({ timestampsMs }: TransactionGraphProps) {
  const chart = useMemo(() => {
    const points = rolling72hCounts(timestampsMs);
    if (points.length === 0) return null;

    const xMin = points[0]!.t;
    const xMax = points[points.length - 1]!.t;
    const peak = Math.max(...points.map((p) => p.count));
    const yMax = Math.max(peak, VELOCITY_THRESHOLD + 2);
    const w = CHART_WIDTH - PAD.left - PAD.right;
    const h = CHART_HEIGHT - PAD.top - PAD.bottom;
    const x = (t: number) => (xMax === xMin ? PAD.left + w / 2 : PAD.left + (w * (t - xMin)) / (xMax - xMin));
    const y = (v: number) => PAD.top + h - (h * v) / yMax;

    const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.t).toFixed(1)},${y(p.count).toFixed(1)}`).join(" ");
    const area =
      points.length > 1
        ? `${line} L${x(xMax).toFixed(1)},${y(0).toFixed(1)} L${x(xMin).toFixed(1)},${y(0).toFixed(1)} Z`
        : "";
    const yTicks = Array.from(new Set([0, Math.round(yMax / 2), yMax]));
    const xTicks = xMax === xMin ? [xMin] : Array.from({ length: 4 }, (_, i) => xMin + ((xMax - xMin) * i) / 3);

    return { points, peak, x, y, line, area, yTicks, xTicks, single: points.length === 1 };
  }, [timestampsMs]);

  if (!chart) {
    return <div className="py-8 text-center text-xs text-zinc-400">No transactions for this account.</div>;
  }

  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between text-[11px] text-zinc-500">
        <span>Transactions in the trailing 72 hours</span>
        <span>
          Peak <span className="font-semibold text-zinc-800">{chart.peak}</span>
          {chart.peak > VELOCITY_THRESHOLD && <span className="ml-1 text-blue-700">(above high-velocity threshold)</span>}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        className="h-auto w-full"
        role="img"
        aria-label={`Rolling 72 hour transaction count, peak ${chart.peak}`}
      >
        {chart.yTicks.map((v) => (
          <g key={v}>
            <line x1={PAD.left} x2={CHART_WIDTH - PAD.right} y1={chart.y(v)} y2={chart.y(v)} stroke="rgba(0,0,0,0.06)" />
            <text x={PAD.left - 6} y={chart.y(v) + 3} textAnchor="end" className="fill-zinc-500 text-[10px]">
              {v}
            </text>
          </g>
        ))}
        {/* High-velocity rule: more than N transactions in 72h */}
        <line
          x1={PAD.left}
          x2={CHART_WIDTH - PAD.right}
          y1={chart.y(VELOCITY_THRESHOLD)}
          y2={chart.y(VELOCITY_THRESHOLD)}
          stroke="rgb(37,99,235)"
          strokeDasharray="4 4"
          strokeOpacity={0.6}
        />
        <text
          x={CHART_WIDTH - PAD.right}
          y={chart.y(VELOCITY_THRESHOLD) - 4}
          textAnchor="end"
          className="fill-blue-700 text-[10px]"
        >
          high-velocity threshold ({VELOCITY_THRESHOLD})
        </text>
        {chart.xTicks.map((t, i) => (
          <text
            key={i}
            x={chart.x(t)}
            y={CHART_HEIGHT - 10}
            textAnchor={chart.xTicks.length === 1 ? "middle" : i === 0 ? "start" : i === chart.xTicks.length - 1 ? "end" : "middle"}
            className="fill-zinc-500 text-[10px]"
          >
            {formatUtc(t)}
          </text>
        ))}
        {chart.area && <path d={chart.area} fill="rgba(59,130,246,0.12)" />}
        {chart.single ? (
          <circle cx={chart.x(chart.points[0]!.t)} cy={chart.y(chart.points[0]!.count)} r={4} fill="rgb(59,130,246)" />
        ) : (
          <path d={chart.line} fill="none" stroke="rgb(59,130,246)" strokeWidth={2} strokeLinejoin="round" />
        )}
      </svg>
    </div>
  );
}
