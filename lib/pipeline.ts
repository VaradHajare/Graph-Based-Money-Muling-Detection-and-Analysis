import type {
  AnalyzeApiResponse,
  GraphData,
  GraphEdgeInfo,
  GraphNodeInfo,
  SuspiciousAccount,
  TimingBreakdown,
  Transaction,
} from "@/types";
import { parseTransactionsCsv } from "./csvParser";
import { buildGraph } from "./graphBuilder";
import { cycleEdgeKeys, extractFraudRingsFromMule, shortestCycleByAccount } from "./sccDetection";
import { detectSmurfing } from "./smurfingDetection";
import { detectLayeredShellAccounts } from "./layeredDetection";
import { buildFraudRings } from "./ringBuilder";
import { buildAccountContexts, computeSuspicionScores } from "./scoring";
import { buildJsonResult } from "./jsonBuilder";
import { buildNodeExplainerContexts } from "./explainerContext";

type StageTimer = {
  time<T>(stageName: string, fn: () => T): T;
  breakdown(): TimingBreakdown;
};

function createStageTimer(): StageTimer {
  const stages: { stageName: string; timeMs: number }[] = [];
  return {
    time(stageName, fn) {
      const start = performance.now();
      const result = fn();
      stages.push({ stageName, timeMs: Math.round((performance.now() - start) * 10) / 10 });
      return result;
    },
    breakdown() {
      const totalMs = Math.round(stages.reduce((sum, s) => sum + s.timeMs, 0) * 10) / 10;
      return {
        totalMs,
        stages: stages.map((s) => ({
          ...s,
          percentOfTotal: totalMs > 0 ? Math.round((s.timeMs / totalMs) * 1000) / 10 : 0,
        })),
      };
    },
  };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function buildGraphElements(
  graph: GraphData,
  transactions: Transaction[],
  suspiciousAccounts: SuspiciousAccount[],
): { nodes: GraphNodeInfo[]; edges: GraphEdgeInfo[] } {
  const suspiciousById = new Map(suspiciousAccounts.map((a) => [a.account_id, a]));

  const nodes: GraphNodeInfo[] = [];
  for (const accountId of graph.adjacencyOut.keys()) {
    const suspicious = suspiciousById.get(accountId);
    nodes.push({
      id: accountId,
      suspicion_score: suspicious?.suspicion_score ?? 0,
      detected_patterns: suspicious?.detected_patterns ?? [],
      ring_id: suspicious?.ring_id ?? "",
      in_degree: graph.inDegree.get(accountId) ?? 0,
      out_degree: graph.outDegree.get(accountId) ?? 0,
      amount_in: round2(graph.amountIn.get(accountId) ?? 0),
      amount_out: round2(graph.amountOut.get(accountId) ?? 0),
    });
  }
  nodes.sort((a, b) => b.suspicion_score - a.suspicion_score || a.id.localeCompare(b.id));

  const edgesByKey = new Map<string, GraphEdgeInfo>();
  for (const tx of transactions) {
    const key = `${tx.senderId}->${tx.receiverId}`;
    const existing = edgesByKey.get(key);
    if (existing) {
      existing.count += 1;
      existing.amount += tx.amount;
    } else {
      edgesByKey.set(key, { source: tx.senderId, target: tx.receiverId, count: 1, amount: tx.amount });
    }
  }
  const edges = [...edgesByKey.values()];
  for (const e of edges) e.amount = round2(e.amount);

  return { nodes, edges };
}

/** Runs the full detection pipeline on parsed transactions. */
export function analyzeTransactions(
  transactions: Transaction[],
  timer: StageTimer = createStageTimer(),
): AnalyzeApiResponse {
  const graph = timer.time("Graph build", () => buildGraph(transactions));

  const { rings: cycleRings, cycles } = timer.time("Cycle detection", () =>
    extractFraudRingsFromMule(graph),
  );

  const smurfingMetrics = timer.time("Fan-in / Fan-out algorithm", () => detectSmurfing(graph));

  const layeredAccounts = timer.time("Shell layer algorithm", () =>
    detectLayeredShellAccounts(graph, { cycleEdges: cycleEdgeKeys(cycles) }),
  );

  const { rings: fraudRings, ringMembersByAccount } = timer.time("Ring aggregation", () =>
    buildFraudRings(graph, smurfingMetrics, layeredAccounts, {
      preComputedCycleRings: cycleRings,
    }),
  );

  const { accountContexts, suspicious, breakdowns } = timer.time("Scoring", () => {
    // Cycle lengths come straight from the cycle detector, so an account keeps its
    // cycle pattern even when ring aggregation assigns it to a different ring.
    const contexts = buildAccountContexts(
      graph,
      shortestCycleByAccount(cycles),
      ringMembersByAccount,
      smurfingMetrics,
      layeredAccounts,
    );
    return { accountContexts: contexts, ...computeSuspicionScores(contexts) };
  });

  const timingBreakdown = timer.breakdown();

  const analysis = buildJsonResult(
    suspicious,
    fraudRings,
    accountContexts.size,
    timingBreakdown.totalMs / 1000,
  );

  const { nodes, edges } = buildGraphElements(graph, transactions, analysis.suspicious_accounts);

  const nodeTimestamps: Record<string, number[]> = {};
  for (const [accountId, dates] of graph.timestamps) {
    nodeTimestamps[accountId] = dates.map((d) => d.getTime());
  }

  return {
    analysis,
    graphNodes: nodes,
    graphEdges: edges,
    nodeTimestamps,
    timingBreakdown,
    nodeExplainerContext: buildNodeExplainerContexts(
      accountContexts,
      analysis.suspicious_accounts,
      breakdowns,
    ),
  };
}

/**
 * Parses CSV text and runs the full detection pipeline.
 * @throws CsvValidationError when the CSV is invalid.
 */
export function analyzeCsv(csv: string): AnalyzeApiResponse {
  const timer = createStageTimer();
  const transactions = timer.time("Data loading / preprocessing", () => parseTransactionsCsv(csv));
  return analyzeTransactions(transactions, timer);
}
