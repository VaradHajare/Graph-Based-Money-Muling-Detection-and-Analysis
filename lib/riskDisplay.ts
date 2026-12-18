import type { DetectionPattern, FraudRing } from "@/types";

/** Risk bands, highest first. Shared by the graph, tables and badges. */
export const RISK_LEVELS = [
  { min: 80, max: 100, label: "Severe", color: "#1e1b4b", badge: "bg-indigo-950 text-white" },
  { min: 60, max: 79, label: "High", color: "#ef4444", badge: "bg-red-500 text-white" },
  { min: 40, max: 59, label: "Moderate", color: "#f97316", badge: "bg-orange-400 text-white" },
  { min: 20, max: 39, label: "Low", color: "#eab308", badge: "bg-yellow-400 text-zinc-900" },
  { min: 0, max: 19, label: "Normal / Very Low", color: "#86efac", badge: "bg-green-200 text-green-900" },
] as const;

export type RiskLevel = (typeof RISK_LEVELS)[number];

export function riskLevel(score: number): RiskLevel {
  return RISK_LEVELS.find((l) => score >= l.min) ?? RISK_LEVELS[RISK_LEVELS.length - 1]!;
}

export const PATTERN_CONFIG: Record<DetectionPattern, { label: string; className: string }> = {
  cycle_length_3: { label: "Cycle 3-hop", className: "bg-rose-100 text-rose-700 border border-rose-200" },
  cycle_length_4: { label: "Cycle 4-hop", className: "bg-rose-100 text-rose-700 border border-rose-200" },
  cycle_length_5: { label: "Cycle 5-hop", className: "bg-orange-100 text-orange-700 border border-orange-200" },
  smurfing_in: { label: "Smurfing In", className: "bg-amber-100 text-amber-700 border border-amber-200" },
  smurfing_out: { label: "Smurfing Out", className: "bg-amber-100 text-amber-700 border border-amber-200" },
  layered_shell: { label: "Layered Shell", className: "bg-purple-100 text-purple-700 border border-purple-200" },
  high_velocity: { label: "High Velocity", className: "bg-blue-100 text-blue-700 border border-blue-200" },
};

export const ALL_PATTERNS = Object.keys(PATTERN_CONFIG) as DetectionPattern[];

export const RING_PATTERN_LABELS: Record<FraudRing["pattern_type"], string> = {
  cycle: "Money Mule Cycle",
  layered_shell: "Layered Shell",
  smurfing: "Smurfing",
};

export const RING_PATTERN_BADGE: Record<FraudRing["pattern_type"], string> = {
  cycle: "bg-rose-100 text-rose-700 border border-rose-200",
  layered_shell: "bg-purple-100 text-purple-700 border border-purple-200",
  smurfing: "bg-amber-100 text-amber-700 border border-amber-200",
};

const amountFormatter = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

export function formatAmount(value: number): string {
  return amountFormatter.format(value);
}

/** Formats a timestamp in UTC, the same time zone the CSV timestamps are read in. */
export function formatUtc(ms: number, withTime = true): string {
  const iso = new Date(ms).toISOString();
  return withTime ? `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC` : iso.slice(0, 10);
}

/** "245 ms" below one second, otherwise "1.24 s". */
export function formatDuration(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`;
}

/** Strips the common "ACC_" prefix for compact labels. */
export function shortAccountLabel(id: string): string {
  return id.replace(/^ACC_/, "");
}
