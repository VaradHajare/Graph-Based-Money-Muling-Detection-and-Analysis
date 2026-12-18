import type { NextApiRequest, NextApiResponse } from "next";
import {
  type AnalyzeApiResponse,
  type AnalysisResult,
  type GraphEdgeInfo,
  type GraphNodeInfo,
  type TimingBreakdown,
  type Transaction,
} from "@/types";
import { CsvValidationError, parseTransactionsCsv } from "@/lib/csvParser";
import { buildGraph } from "@/lib/graphBuilder";
import { detectSmurfing } from "@/lib/smurfingDetection";
import { detectLayeredShellAccounts } from "@/lib/layeredDetection";
import { buildFraudRings } from "@/lib/ringBuilder";
import { extractFraudRingsFromMule } from "@/lib/sccDetection";
import {
  buildAccountContexts,
  computeSuspicionScores,
  type AccountScoreContext,
} from "@/lib/scoring";
import { buildJsonResult } from "@/lib/jsonBuilder";
import { buildNodeExplainerContexts } from "@/lib/explainerContext";

function elapsedMs(start: bigint, end: bigint): number {
  return Number((end - start) / BigInt(1_000_000));
}

function buildGraphElements(
  analysis: AnalysisResult,
  transactions: Transaction[],
  accountContexts: Map<string, AccountScoreContext>,
): { nodes: GraphNodeInfo[]; edges: GraphEdgeInfo[] } {
  const nodes: GraphNodeInfo[] = [];

  for (const [accountId, ctx] of accountContexts) {
    const suspiciousEntry = analysis.suspicious_accounts.find(
      (acc) => acc.account_id === accountId,
    );
    const suspicionScore = suspiciousEntry?.suspicion_score ?? 0;
    const detectedPatterns = suspiciousEntry
      ? suspiciousEntry.detected_patterns
      : Array.from(ctx.detectedPatterns.values()).sort();

    nodes.push({
      id: accountId,
      suspicion_score: suspicionScore,
      detected_patterns: detectedPatterns,
      ring_id: suspiciousEntry?.ring_id ?? "",
    });
  }

  const edgeSet = new Set<string>();
  const edges: GraphEdgeInfo[] = [];
  for (const tx of transactions) {
    const key = `${tx.senderId}->${tx.receiverId}`;
    if (edgeSet.has(key)) continue;
    edgeSet.add(key);
    edges.push({
      source: tx.senderId,
      target: tx.receiverId,
    });
  }

  return { nodes, edges };
}

export default function handler(
  req: NextApiRequest,
  res: NextApiResponse<AnalyzeApiResponse | { error: string }>,
): void {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ error: "Method Not Allowed" });
    return;
  }

  const pipelineStart = process.hrtime.bigint();
  const stageTimings: { name: string; ms: number }[] = [];

  try {
    const { csv } = (req.body ?? {}) as { csv?: string };

    if (!csv || typeof csv !== "string") {
      res.status(400).json({ error: "Missing CSV content in request body." });
      return;
    }

    let t0 = process.hrtime.bigint();
    const transactions = parseTransactionsCsv(csv);
    stageTimings.push({ name: "Data loading / preprocessing", ms: elapsedMs(t0, process.hrtime.bigint()) });

    t0 = process.hrtime.bigint();
    const graph = buildGraph(transactions);
    stageTimings.push({ name: "Graph build", ms: elapsedMs(t0, process.hrtime.bigint()) });

    t0 = process.hrtime.bigint();
    const { rings: cycleRings } = extractFraudRingsFromMule(graph);
    stageTimings.push({ name: "Cycle detection", ms: elapsedMs(t0, process.hrtime.bigint()) });

    t0 = process.hrtime.bigint();
    const smurfingMetrics = detectSmurfing(graph);
    stageTimings.push({ name: "Fan-in / Fan-out algorithm", ms: elapsedMs(t0, process.hrtime.bigint()) });

    t0 = process.hrtime.bigint();
    const layeredAccounts = detectLayeredShellAccounts(graph);
    stageTimings.push({ name: "Shell layer algorithm", ms: elapsedMs(t0, process.hrtime.bigint()) });

    t0 = process.hrtime.bigint();
    const { rings: fraudRings, ringMembersByAccount } = buildFraudRings(
      graph,
      smurfingMetrics,
      layeredAccounts,
      { preComputedCycleRings: cycleRings },
    );
    stageTimings.push({ name: "Ring aggregation", ms: elapsedMs(t0, process.hrtime.bigint()) });

    t0 = process.hrtime.bigint();
    const ringCycleLengths = new Map<string, 3 | 4 | 5>();
    for (const ring of fraudRings) {
      if (ring.pattern_type !== "cycle") continue;
      const length = ring.member_accounts.length as 3 | 4 | 5;
      for (const acc of ring.member_accounts) {
        const current = ringCycleLengths.get(acc);
        if (!current || length < current) {
          ringCycleLengths.set(acc, length);
        }
      }
    }

    const accountContexts = buildAccountContexts(
      graph,
      ringCycleLengths,
      ringMembersByAccount,
      smurfingMetrics,
      layeredAccounts,
    );

    const suspiciousAccounts = computeSuspicionScores(accountContexts);
    const totalAccountsAnalyzed = accountContexts.size;

    const finishedAt = process.hrtime.bigint();
    const scoringMs = elapsedMs(t0, finishedAt);
    stageTimings.push({ name: "Scoring / aggregation", ms: scoringMs });

    const totalMs = elapsedMs(pipelineStart, finishedAt);
    const processingTimeSeconds = totalMs / 1000;

    const timingBreakdown: TimingBreakdown = {
      totalMs,
      stages: stageTimings.map((s) => ({
        stageName: s.name,
        timeMs: s.ms,
        percentOfTotal: totalMs > 0 ? Math.round((s.ms / totalMs) * 1000) / 10 : 0,
      })),
    };

    const analysis: AnalysisResult = buildJsonResult(
      suspiciousAccounts,
      fraudRings,
      totalAccountsAnalyzed,
      processingTimeSeconds,
    );

    const { nodes, edges } = buildGraphElements(
      analysis,
      transactions,
      accountContexts,
    );

    const nodeTimestamps: Record<string, number[]> = {};
    for (const [accountId, dates] of graph.timestamps) {
      nodeTimestamps[accountId] = dates.map((d) => d.getTime());
    }

    const nodeExplainerContext = buildNodeExplainerContexts(
      accountContexts,
      analysis,
    );

    const responseBody: AnalyzeApiResponse = {
      analysis,
      graphNodes: nodes,
      graphEdges: edges,
      nodeTimestamps,
      timingBreakdown,
      nodeExplainerContext,
    };

    res.status(200).json(responseBody);
  } catch (error) {
    if (error instanceof CsvValidationError) {
      res.status(400).json({ error: error.message });
      return;
    }
    console.error("Analysis failed", error);
    res.status(500).json({ error: "Analysis failed due to an internal error." });
  }
}
