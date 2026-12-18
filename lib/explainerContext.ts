import type { NodeExplainerContext, ScoreContribution, SuspiciousAccount } from "@/types";
import type { AccountScoreContext } from "./scoring";

/**
 * Builds context for each flagged account: metrics, the score breakdown and
 * plain observations. Uses only pipeline data; nothing is inferred.
 */
export function buildNodeExplainerContexts(
  accountContexts: Map<string, AccountScoreContext>,
  suspiciousAccounts: SuspiciousAccount[],
  breakdowns: Map<string, ScoreContribution[]>,
): Record<string, NodeExplainerContext> {
  const out: Record<string, NodeExplainerContext> = {};

  for (const suspicious of suspiciousAccounts) {
    const accountId = suspicious.account_id;
    const ctx = accountContexts.get(accountId);
    if (!ctx) continue;

    const scoreBreakdown = breakdowns.get(accountId) ?? [];
    const observations: string[] = [];

    if (ctx.cycleLength) {
      observations.push(`Account is part of a ${ctx.cycleLength}-hop money mule cycle.`);
    }
    if (ctx.smurfingInCount > 0) {
      observations.push(`Fan-in: ${ctx.smurfingInCount} unique senders within a 72h window.`);
    }
    if (ctx.smurfingOutCount > 0) {
      observations.push(`Fan-out: ${ctx.smurfingOutCount} unique receivers within a 72h window.`);
    }
    if (ctx.hasLayeredShell) {
      observations.push("Account is on a layering chain that passes through low-activity shell accounts.");
    }
    if (ctx.highVelocity) {
      observations.push("High velocity: more than 8 transactions within a 72h window.");
    }
    for (const c of scoreBreakdown) {
      if (c.points < 0) observations.push(`Mitigation applied: ${c.rule} (${c.points}).`);
    }
    if (suspicious.ring_id) {
      observations.push(`Assigned to fraud ring ${suspicious.ring_id}.`);
    }

    const rawTotal = scoreBreakdown.reduce((sum, c) => sum + c.points, 0);
    const clampNote =
      rawTotal > 100 ? ` Raw total ${rawTotal} was capped at 100.` : "";

    out[accountId] = {
      nodeId: accountId,
      metrics: {
        inDegree: ctx.inDegree,
        outDegree: ctx.outDegree,
        amountIn: Math.round(ctx.amountIn * 100) / 100,
        amountOut: Math.round(ctx.amountOut * 100) / 100,
        totalTransactions: ctx.totalTransactions,
        cycleLength: ctx.cycleLength,
        smurfingInCount: ctx.smurfingInCount,
        smurfingOutCount: ctx.smurfingOutCount,
        hasLayeredShell: ctx.hasLayeredShell,
        highVelocity: ctx.highVelocity,
        detectedPatterns: suspicious.detected_patterns,
        suspicionScore: suspicious.suspicion_score,
        ringId: suspicious.ring_id,
      },
      scoreBreakdown,
      decision: {
        flagged: true,
        reason: `Score ${suspicious.suspicion_score} is above 0; patterns: ${suspicious.detected_patterns.join(", ") || "none"}.${clampNote}`,
      },
      observations,
    };
  }

  return out;
}
