export type Transaction = {
  transactionId: string;
  senderId: string;
  receiverId: string;
  amount: number;
  timestamp: Date;
};

export type RawCsvRow = {
  transaction_id: string;
  sender_id: string;
  receiver_id: string;
  amount: string;
  timestamp: string;
};

export type DetectionPattern =
  | "cycle_length_3"
  | "cycle_length_4"
  | "cycle_length_5"
  | "smurfing_in"
  | "smurfing_out"
  | "layered_shell"
  | "high_velocity";

export type GraphAdjacency = Map<string, Set<string>>;

export type AccountTimeSeriesEntry = {
  counterpartyId: string;
  timestamp: Date;
};

export type AccountTimeSeries = {
  inbound: AccountTimeSeriesEntry[];
  outbound: AccountTimeSeriesEntry[];
};

export type GraphEdgeWithMeta = {
  source: string;
  target: string;
  amount: number;
  timestamp: Date;
};

export type GraphData = {
  adjacencyOut: GraphAdjacency;
  adjacencyIn: GraphAdjacency;
  /** Number of incoming transactions per account. */
  inDegree: Map<string, number>;
  /** Number of outgoing transactions per account. */
  outDegree: Map<string, number>;
  /** Total amount received per account. */
  amountIn: Map<string, number>;
  /** Total amount sent per account. */
  amountOut: Map<string, number>;
  transactionCounts: Map<string, number>;
  timestamps: Map<string, Date[]>;
  timeSeries: Map<string, AccountTimeSeries>;
  edges: GraphEdgeWithMeta[];
};

export type SuspiciousAccount = {
  account_id: string;
  suspicion_score: number;
  detected_patterns: DetectionPattern[];
  ring_id: string;
};

export interface FraudRing {
  ring_id: string;
  member_accounts: string[];
  pattern_type: "cycle" | "layered_shell" | "smurfing";
  risk_score: number;
}

export type AnalysisSummary = {
  total_accounts_analyzed: number;
  suspicious_accounts_flagged: number;
  fraud_rings_detected: number;
  processing_time_seconds: number;
};

export type AnalysisResult = {
  suspicious_accounts: SuspiciousAccount[];
  fraud_rings: FraudRing[];
  summary: AnalysisSummary;
};

export type GraphNodeInfo = {
  id: string;
  suspicion_score: number;
  detected_patterns: DetectionPattern[];
  ring_id?: string;
  /** Number of incoming transactions. */
  in_degree: number;
  /** Number of outgoing transactions. */
  out_degree: number;
  /** Total amount received. */
  amount_in: number;
  /** Total amount sent. */
  amount_out: number;
};

export type GraphEdgeInfo = {
  source: string;
  target: string;
  /** Number of transactions from source to target. */
  count: number;
  /** Total amount sent from source to target. */
  amount: number;
};

/** One scoring rule's contribution to an account's suspicion score. */
export type ScoreContribution = {
  rule: string;
  points: number;
};

/** Per-stage timing from the analysis pipeline (real measured times). */
export type PipelineStageTiming = {
  stageName: string;
  timeMs: number;
  /** Percentage of total pipeline time (0–100). */
  percentOfTotal?: number;
};

/** End-to-end pipeline timing breakdown for the Processing Time panel hover. */
export type TimingBreakdown = {
  totalMs: number;
  stages: PipelineStageTiming[];
};

/**
 * Data-grounded context for one flagged account, used by the account detail
 * panel and the explainer LLM. The scoring rules themselves are static and are
 * attached server-side by /api/explain (see SCORING_RULES_TEXT in lib/scoring.ts).
 */
export type NodeExplainerContext = {
  nodeId: string;
  metrics: {
    inDegree: number;
    outDegree: number;
    amountIn: number;
    amountOut: number;
    totalTransactions: number;
    cycleLength: 0 | 3 | 4 | 5;
    smurfingInCount: number;
    smurfingOutCount: number;
    hasLayeredShell: boolean;
    highVelocity: boolean;
    detectedPatterns: DetectionPattern[];
    suspicionScore: number;
    ringId: string;
  };
  /** Every rule that added or removed points, in the order they were applied. */
  scoreBreakdown: ScoreContribution[];
  /** Decision from the pipeline: flagged or not. */
  decision: {
    flagged: boolean;
    reason: string;
  };
  /** Observations from the pipeline (not from LLM). */
  observations: string[];
};

export type AnalyzeApiResponse = {
  analysis: AnalysisResult;
  graphNodes: GraphNodeInfo[];
  graphEdges: GraphEdgeInfo[];
  /** Transaction timestamps per node (ms) for 72h moving average chart. */
  nodeTimestamps?: Record<string, number[]>;
  /** Per-stage timing for Processing Time hover breakdown. */
  timingBreakdown?: TimingBreakdown;
  /** Context for each flagged account (score breakdown, metrics, observations). */
  nodeExplainerContext?: Record<string, NodeExplainerContext>;
};

