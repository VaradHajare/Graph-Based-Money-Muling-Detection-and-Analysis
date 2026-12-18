import type {
  DetectionPattern,
  GraphData,
  ScoreContribution,
  SuspiciousAccount,
} from "@/types";
import type { SmurfingMetrics } from "./smurfingDetection";
import { SMURFING_MIN_COUNTERPARTIES } from "./smurfingDetection";

export type AccountScoreContext = {
  accountId: string;
  cycleLength: 0 | 3 | 4 | 5;
  smurfingInCount: number;
  smurfingOutCount: number;
  hasLayeredShell: boolean;
  highVelocity: boolean;
  inDegree: number;
  outDegree: number;
  amountIn: number;
  amountOut: number;
  totalTransactions: number;
  firstTimestamp: Date | null;
  lastTimestamp: Date | null;
  detectedPatterns: Set<DetectionPattern>;
  ringId?: string;
};

const WINDOW_MS = 72 * 60 * 60 * 1000;
const SIX_MONTHS_MS = 6 * 30 * 24 * 60 * 60 * 1000;

/** Points and thresholds used by the scoring rules. */
export const SCORING_RULES = {
  cyclePoints: { 3: 45, 4: 40, 5: 35 } as const,
  smurfingTiers: [
    { minCounterparties: 30, points: 45 },
    { minCounterparties: 20, points: 35 },
    { minCounterparties: SMURFING_MIN_COUNTERPARTIES, points: 25 },
  ],
  layeredShellPoints: 40,
  highVelocity: { maxTxIn72h: 8, points: 15 },
  multiPatternBonus: { minPatterns: 2, points: 20 },
  oneWayMitigation: { maxPassThroughRatio: 0.1, points: -40 },
  longSpanMitigation: { minSpanMs: SIX_MONTHS_MS, points: -20 },
} as const;

/** Plain-language version of SCORING_RULES, given to the explainer LLM for reference. */
export const SCORING_RULES_TEXT = {
  cycles: "cycle_length_3: +45; cycle_length_4: +40; cycle_length_5: +35 (shortest cycle used).",
  smurfing: `Fan-in / fan-out, counted as unique counterparties within any 72h window: ≥${SMURFING_MIN_COUNTERPARTIES}: +25; ≥20: +35; ≥30: +45 (the larger of in and out is used).`,
  layeredShell: "Member of a layered shell chain: +40.",
  highVelocity: "More than 8 transactions within any 72h window: +15.",
  multiPatternBonus: "2 or more detected patterns: +20.",
  oneWayMitigation:
    "Fan-in or fan-out is the only structural pattern (no cycle or layered chain) and money moves one way: the account passes on less than 10% of what it receives, or receives less than 10% of what it sends, as merchants and payroll accounts do: −40.",
  longSpanMitigation: "Activity span longer than 6 months: −20.",
  flagging: "Accounts are flagged when the final score (clamped to 0–100) is above 0.",
} as const;

export function buildAccountContexts(
  graph: GraphData,
  cycleLengths: Map<string, 3 | 4 | 5>,
  ringMembersByAccount: Map<string, string>,
  smurfingMetrics: SmurfingMetrics,
  layeredAccounts: Set<string>,
): Map<string, AccountScoreContext> {
  const contexts = new Map<string, AccountScoreContext>();

  const allAccounts = new Set<string>();
  for (const key of graph.adjacencyOut.keys()) allAccounts.add(key);
  for (const key of graph.adjacencyIn.keys()) allAccounts.add(key);

  for (const accountId of allAccounts) {
    const timestamps = graph.timestamps.get(accountId) ?? [];
    const ctx: AccountScoreContext = {
      accountId,
      cycleLength: cycleLengths.get(accountId) ?? 0,
      smurfingInCount: smurfingMetrics.smurfingInCounts.get(accountId) ?? 0,
      smurfingOutCount: smurfingMetrics.smurfingOutCounts.get(accountId) ?? 0,
      hasLayeredShell: layeredAccounts.has(accountId),
      highVelocity: false,
      inDegree: graph.inDegree.get(accountId) ?? 0,
      outDegree: graph.outDegree.get(accountId) ?? 0,
      amountIn: graph.amountIn.get(accountId) ?? 0,
      amountOut: graph.amountOut.get(accountId) ?? 0,
      totalTransactions: graph.transactionCounts.get(accountId) ?? 0,
      firstTimestamp: timestamps[0] ?? null,
      lastTimestamp: timestamps[timestamps.length - 1] ?? null,
      detectedPatterns: new Set<DetectionPattern>(),
      ringId: ringMembersByAccount.get(accountId),
    };

    contexts.set(accountId, ctx);
  }

  for (const ctx of contexts.values()) {
    // Only accounts that belong to at least one fraud ring are considered suspicious
    if (!ctx.ringId) continue;
    const timestamps = graph.timestamps.get(ctx.accountId) ?? [];

    if (maxTransactionsInWindow(timestamps) > SCORING_RULES.highVelocity.maxTxIn72h) {
      ctx.highVelocity = true;
      ctx.detectedPatterns.add("high_velocity");
    }

    if (ctx.cycleLength === 3) ctx.detectedPatterns.add("cycle_length_3");
    if (ctx.cycleLength === 4) ctx.detectedPatterns.add("cycle_length_4");
    if (ctx.cycleLength === 5) ctx.detectedPatterns.add("cycle_length_5");

    if (ctx.smurfingInCount >= SMURFING_MIN_COUNTERPARTIES) ctx.detectedPatterns.add("smurfing_in");
    if (ctx.smurfingOutCount >= SMURFING_MIN_COUNTERPARTIES) ctx.detectedPatterns.add("smurfing_out");

    if (ctx.hasLayeredShell) ctx.detectedPatterns.add("layered_shell");
  }

  return contexts;
}

/** Largest number of transactions that fall inside any 72-hour window (timestamps sorted ascending). */
function maxTransactionsInWindow(timestamps: Date[]): number {
  let max = 0;
  let start = 0;
  for (let end = 0; end < timestamps.length; end += 1) {
    const windowStartTime = timestamps[end]!.getTime() - WINDOW_MS;
    while (start <= end && timestamps[start]!.getTime() < windowStartTime) {
      start += 1;
    }
    max = Math.max(max, end - start + 1);
  }
  return max;
}

/**
 * Share of money that flows straight through an account: the smaller of the
 * amounts received and sent divided by the larger. Near 1 for relay accounts,
 * 0 for accounts that only receive or only send.
 */
export function passThroughRatio(amountIn: number, amountOut: number): number {
  const larger = Math.max(amountIn, amountOut);
  return larger > 0 ? Math.min(amountIn, amountOut) / larger : 0;
}

function oneWayLabel(amountIn: number, amountOut: number): string {
  if (amountOut === 0) return "One-way flow: receives money but never sends any";
  if (amountIn === 0) return "One-way flow: sends money but never receives any";
  const pct = Math.round(passThroughRatio(amountIn, amountOut) * 100);
  return amountIn > amountOut
    ? `One-way flow: passes on only ${pct}% of the money it receives`
    : `One-way flow: receives only ${pct}% of the money it sends`;
}

function smurfingPoints(count: number): number {
  for (const tier of SCORING_RULES.smurfingTiers) {
    if (count >= tier.minCounterparties) return tier.points;
  }
  return 0;
}

export type AccountScore = {
  /** Final score, clamped to 0–100 and rounded to one decimal. */
  score: number;
  /** Every rule that added or removed points, in the order applied. */
  breakdown: ScoreContribution[];
};

/** Scores one account and records which rules contributed. */
export function scoreAccount(ctx: AccountScoreContext): AccountScore {
  const breakdown: ScoreContribution[] = [];
  const add = (rule: string, points: number) => breakdown.push({ rule, points });

  if (ctx.cycleLength !== 0) {
    add(`${ctx.cycleLength}-hop cycle membership`, SCORING_RULES.cyclePoints[ctx.cycleLength]);
  }

  const inPoints = smurfingPoints(ctx.smurfingInCount);
  const outPoints = smurfingPoints(ctx.smurfingOutCount);
  if (inPoints > 0 || outPoints > 0) {
    if (inPoints >= outPoints) {
      add(`Fan-in: ${ctx.smurfingInCount} unique senders within 72h`, inPoints);
    } else {
      add(`Fan-out: ${ctx.smurfingOutCount} unique receivers within 72h`, outPoints);
    }
  }

  if (ctx.hasLayeredShell) {
    add("Layered shell chain membership", SCORING_RULES.layeredShellPoints);
  }

  if (ctx.highVelocity) {
    add(
      `High velocity: more than ${SCORING_RULES.highVelocity.maxTxIn72h} transactions within 72h`,
      SCORING_RULES.highVelocity.points,
    );
  }

  if (ctx.detectedPatterns.size >= SCORING_RULES.multiPatternBonus.minPatterns) {
    add(`Multiple patterns (${ctx.detectedPatterns.size})`, SCORING_RULES.multiPatternBonus.points);
  }

  // Fan-in or fan-out alone cannot tell a smurf from a merchant or payroll account.
  // When that is the only evidence and money only flows one way, lower the score
  // but keep the account flagged for review.
  const oneWay = SCORING_RULES.oneWayMitigation;
  if (
    (inPoints > 0 || outPoints > 0) &&
    ctx.cycleLength === 0 &&
    !ctx.hasLayeredShell &&
    passThroughRatio(ctx.amountIn, ctx.amountOut) < oneWay.maxPassThroughRatio
  ) {
    add(oneWayLabel(ctx.amountIn, ctx.amountOut), oneWay.points);
  }

  if (ctx.firstTimestamp && ctx.lastTimestamp) {
    const spanMs = ctx.lastTimestamp.getTime() - ctx.firstTimestamp.getTime();
    if (spanMs > SCORING_RULES.longSpanMitigation.minSpanMs) {
      add("Long activity span: more than 6 months", SCORING_RULES.longSpanMitigation.points);
    }
  }

  const raw = breakdown.reduce((sum, c) => sum + c.points, 0);
  const score = Math.round(Math.min(100, Math.max(0, raw)) * 10) / 10;
  return { score, breakdown };
}

/**
 * Scores every account and returns those with a score above 0,
 * sorted by score (descending) then account ID.
 */
export function computeSuspicionScores(
  contexts: Map<string, AccountScoreContext>,
): { suspicious: SuspiciousAccount[]; breakdowns: Map<string, ScoreContribution[]> } {
  const suspicious: SuspiciousAccount[] = [];
  const breakdowns = new Map<string, ScoreContribution[]>();

  for (const ctx of contexts.values()) {
    const { score, breakdown } = scoreAccount(ctx);
    if (score <= 0) continue;

    suspicious.push({
      account_id: ctx.accountId,
      suspicion_score: score,
      detected_patterns: Array.from(ctx.detectedPatterns.values()).sort(),
      ring_id: ctx.ringId ?? "",
    });
    breakdowns.set(ctx.accountId, breakdown);
  }

  suspicious.sort((a, b) => {
    if (b.suspicion_score !== a.suspicion_score) {
      return b.suspicion_score - a.suspicion_score;
    }
    return a.account_id.localeCompare(b.account_id);
  });

  return { suspicious, breakdowns };
}
