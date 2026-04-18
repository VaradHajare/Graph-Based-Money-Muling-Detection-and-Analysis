"use client";

import { useMemo, useState, useEffect } from "react";
import type { AnalyzeApiResponse, DetectionPattern } from "@/types";
import { UploadForm } from "@/components/UploadForm";
import { GraphView } from "@/components/GraphView";
import { RingTable } from "@/components/RingTable";
import { SummaryPanel } from "@/components/SummaryPanel";
import ReactMarkdown from "react-markdown";

// ── Pattern badge config ─────────────────────────────────────────────────────
const PATTERN_CONFIG: Record<DetectionPattern, { label: string; className: string }> = {
  cycle_length_3: { label: "Cycle 3-hop", className: "bg-rose-100 text-rose-700 border border-rose-200" },
  cycle_length_4: { label: "Cycle 4-hop", className: "bg-rose-100 text-rose-700 border border-rose-200" },
  cycle_length_5: { label: "Cycle 5-hop", className: "bg-orange-100 text-orange-700 border border-orange-200" },
  smurfing_in:    { label: "Smurfing In",  className: "bg-amber-100 text-amber-700 border border-amber-200" },
  smurfing_out:   { label: "Smurfing Out", className: "bg-amber-100 text-amber-700 border border-amber-200" },
  layered_shell:  { label: "Layered Shell", className: "bg-purple-100 text-purple-700 border border-purple-200" },
  high_velocity:  { label: "High Velocity", className: "bg-blue-100 text-blue-700 border border-blue-200" },
};

const ALL_PATTERNS: DetectionPattern[] = [
  "cycle_length_3", "cycle_length_4", "cycle_length_5",
  "smurfing_in", "smurfing_out", "layered_shell", "high_velocity",
];

function riskClass(score: number) {
  if (score >= 80) return "bg-indigo-950 text-white";
  if (score >= 60) return "bg-red-500 text-white";
  if (score >= 40) return "bg-orange-400 text-white";
  if (score >= 20) return "bg-yellow-400 text-zinc-900";
  return "bg-green-200 text-green-900";
}

// ── Main page ─────────────────────────────────────────────────────────────────
export default function Home() {
  const [result, setResult] = useState<AnalyzeApiResponse | null>(null);
  const [error, setError] = useState<string>("");
  const [currentNode, setCurrentNode] = useState<string | null>(null);
  const [insights, setInsights] = useState<string | null>(null);
  const [insightsLoading, setInsightsLoading] = useState(false);
  const [insightsError, setInsightsError] = useState<string>("");
  // Filters
  const [minScore, setMinScore] = useState(0);
  const [patternFilter, setPatternFilter] = useState<string>("all");

  useEffect(() => {
    if (!result) {
      setCurrentNode(null);
      setMinScore(0);
      setPatternFilter("all");
      setInsights(null);
      setInsightsError("");
      return;
    }
    const firstId = result.graphNodes[0]?.id ?? null;
    setCurrentNode(firstId);
  }, [result]);

  const handleGenerateInsights = async () => {
    if (!result) return;
    setInsightsLoading(true);
    setInsights(null);
    setInsightsError("");
    try {
      const res = await fetch("/api/insights", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ analysis: result.analysis }),
      });
      const data = (await res.json()) as { insights?: string; error?: string };
      if (data.error) setInsightsError(data.error);
      else setInsights(data.insights ?? "");
    } catch (e) {
      setInsightsError(e instanceof Error ? e.message : "Request failed.");
    } finally {
      setInsightsLoading(false);
    }
  };

// Filtered node list (sorted by score desc, already is from API)
  const filteredNodes = useMemo(() => {
    if (!result) return [];
    return result.graphNodes
      .filter((n) => n.suspicion_score >= minScore)
      .filter(
        (n) =>
          patternFilter === "all" ||
          n.detected_patterns.includes(patternFilter as DetectionPattern),
      );
  }, [result, minScore, patternFilter]);

  // Keep currentNode valid within filtered set
  useEffect(() => {
    if (!filteredNodes.length) return;
    if (!currentNode || !filteredNodes.find((n) => n.id === currentNode)) {
      setCurrentNode(filteredNodes[0]?.id ?? null);
    }
  }, [filteredNodes, currentNode]);

  const currentNodeInfo = useMemo(
    () => (currentNode && result ? result.graphNodes.find((n) => n.id === currentNode) ?? null : null),
    [currentNode, result],
  );

  const downloadableJson = useMemo(() => {
    if (!result) return null;
    return JSON.stringify(result.analysis, null, 2);
  }, [result]);

  const handleNodeChange = (nodeId: string) => {
    setCurrentNode(nodeId);
  };

  const handleDownloadJson = () => {
    if (!downloadableJson) return;
    const blob = new Blob([downloadableJson], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "analysis-result.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadCsv = () => {
    if (!result) return;
    const rows = [
      ["account_id", "suspicion_score", "detected_patterns", "ring_id"],
      ...result.analysis.suspicious_accounts.map((acc) => [
        acc.account_id,
        acc.suspicion_score.toFixed(1),
        `"${acc.detected_patterns.join("|")}"`,
        acc.ring_id ?? "",
      ]),
    ];
    const csv = rows.map((r) => r.join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "suspicious-accounts.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleReset = () => {
    setResult(null);
    setError("");
  };

  return (
    <div className="min-h-screen bg-zinc-50">
      <main className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-8">

        {/* ── Header ────────────────────────────────────────────────────────── */}
        <header className="flex items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">
                Graph-Based Money Muling Detection and Analysis
              </h1>
            </div>
            <p className="max-w-2xl text-sm text-zinc-500">
              Upload a transaction CSV to detect money muling, smurfing, and layered shell
              networks via graph-based analysis. Accounts are scored 0–100 and grouped into
              fraud rings.
            </p>
          </div>
          <div className="flex shrink-0 gap-2">
            {!result && (
              <a
                href="/sample-transactions.csv"
                download="sample-transactions.csv"
                className="inline-flex items-center gap-1.5 rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-600 shadow-sm transition hover:border-zinc-400 hover:text-zinc-900"
              >
                <svg className="h-3.5 w-3.5" viewBox="0 0 16 16" fill="currentColor">
                  <path d="M.5 9.9a.5.5 0 0 1 .5.5v2.5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-2.5a.5.5 0 0 1 1 0v2.5a2 2 0 0 1-2 2H2a2 2 0 0 1-2-2v-2.5a.5.5 0 0 1 .5-.5z"/>
                  <path d="M7.646 11.854a.5.5 0 0 0 .708 0l3-3a.5.5 0 0 0-.708-.708L8.5 10.293V1.5a.5.5 0 0 0-1 0v8.793L5.354 8.146a.5.5 0 1 0-.708.708l3 3z"/>
                </svg>
                Sample Dataset
              </a>
            )}
            {result && (
              <button
                type="button"
                onClick={handleReset}
                className="shrink-0 rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-600 shadow-sm transition hover:border-zinc-400 hover:text-zinc-900"
              >
                New Analysis
              </button>
            )}
          </div>
        </header>

        {/* ── Upload + Summary | Graph ───────────────────────────────────────── */}
        <section className="grid gap-6 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div className="space-y-4">
            {!result && (
              <UploadForm
                onAnalysisComplete={(data) => {
                  setResult(data);
                  setError("");
                }}
                onError={(message) => {
                  setError(message);
                  setResult(null);
                }}
              />
            )}
            {error && (
              <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {error}
              </div>
            )}
            {result && (
              <div className="space-y-3">
                <SummaryPanel
                  analysis={result.analysis}
                  timingBreakdown={result.timingBreakdown ?? null}
                />

                {/* Export buttons */}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadJson}
                    className="inline-flex items-center gap-1.5 rounded-md bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-zinc-700"
                  >
                    <svg className="h-3.5 w-3.5" viewBox="0 0 16 16" fill="currentColor">
                      <path d="M.5 9.9a.5.5 0 0 1 .5.5v2.5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-2.5a.5.5 0 0 1 1 0v2.5a2 2 0 0 1-2 2H2a2 2 0 0 1-2-2v-2.5a.5.5 0 0 1 .5-.5z"/>
                      <path d="M7.646 11.854a.5.5 0 0 0 .708 0l3-3a.5.5 0 0 0-.708-.708L8.5 10.293V1.5a.5.5 0 0 0-1 0v8.793L5.354 8.146a.5.5 0 1 0-.708.708l3 3z"/>
                    </svg>
                    Download JSON
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadCsv}
                    className="inline-flex items-center gap-1.5 rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-700 shadow-sm transition hover:border-zinc-400"
                  >
                    <svg className="h-3.5 w-3.5" viewBox="0 0 16 16" fill="currentColor">
                      <path d="M.5 9.9a.5.5 0 0 1 .5.5v2.5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-2.5a.5.5 0 0 1 1 0v2.5a2 2 0 0 1-2 2H2a2 2 0 0 1-2-2v-2.5a.5.5 0 0 1 .5-.5z"/>
                      <path d="M7.646 11.854a.5.5 0 0 0 .708 0l3-3a.5.5 0 0 0-.708-.708L8.5 10.293V1.5a.5.5 0 0 0-1 0v8.793L5.354 8.146a.5.5 0 1 0-.708.708l3 3z"/>
                    </svg>
                    Export Accounts CSV
                  </button>
                </div>

                {/* JSON preview */}
                {downloadableJson && (
                  <div className="max-h-52 overflow-auto rounded-md border border-zinc-200 bg-zinc-950 p-3 text-[11px] text-zinc-100">
                    <pre className="whitespace-pre-wrap break-words">
                      <code>{downloadableJson}</code>
                    </pre>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="space-y-4">
            {result ? (
              <GraphView result={result} />
            ) : (
              <div className="flex h-[480px] items-center justify-center rounded-lg border border-dashed border-zinc-300 bg-white text-sm text-zinc-400">
                Graph visualization will appear here after analysis.
              </div>
            )}
          </div>
        </section>

        {/* ── Node Explorer ─────────────────────────────────────────────────── */}
        {result && result.graphNodes.length > 0 && (
          <section className="rounded-lg border border-zinc-200 bg-white shadow-sm">
            {/* Header + filters */}
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-zinc-100 px-4 py-3">
              <h2 className="text-sm font-semibold text-zinc-800">Account Explorer</h2>
              <div className="flex items-center gap-2">
                <label className="text-xs font-medium text-zinc-500 whitespace-nowrap">
                  Min score:
                </label>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={minScore}
                  onChange={(e) => setMinScore(Number(e.target.value))}
                  className="w-28 accent-zinc-800"
                />
                <span className="w-8 text-xs font-semibold tabular-nums text-zinc-700">{minScore}</span>
              </div>
              <div className="flex items-center gap-2">
                <label className="text-xs font-medium text-zinc-500 whitespace-nowrap">Pattern:</label>
                <select
                  value={patternFilter}
                  onChange={(e) => setPatternFilter(e.target.value)}
                  className="rounded-md border border-zinc-300 bg-white px-2 py-1 text-xs text-zinc-700 shadow-sm focus:border-zinc-500 focus:outline-none"
                >
                  <option value="all">All patterns</option>
                  {ALL_PATTERNS.map((p) => (
                    <option key={p} value={p}>{PATTERN_CONFIG[p].label}</option>
                  ))}
                </select>
              </div>
              <span className="ml-auto text-xs text-zinc-400">
                {filteredNodes.length} of {result.graphNodes.length} accounts
              </span>
            </div>

            {/* Scrollable account list */}
            {filteredNodes.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-zinc-400">No accounts match the current filters.</div>
            ) : (
              <ul className="max-h-72 overflow-y-auto divide-y divide-zinc-100">
                {filteredNodes.map((n) => {
                  const selected = n.id === currentNode;
                  return (
                    <li key={n.id}>
                      <button
                        type="button"
                        onClick={() => handleNodeChange(n.id)}
                        className={`w-full px-4 py-3 text-left transition-colors hover:bg-zinc-50 ${selected ? "bg-zinc-100" : ""}`}
                      >
                        <div className="flex items-center justify-between gap-4">
                          <div className="min-w-0">
                            <span className="font-mono text-sm font-semibold text-zinc-900 truncate">
                              {n.id}
                            </span>
                            {n.ring_id && (
                              <span className="ml-2 text-xs text-zinc-400">Ring: <span className="font-mono text-zinc-600">{n.ring_id}</span></span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <div className="flex flex-wrap gap-1 justify-end">
                              {n.detected_patterns.map((p) => (
                                <span key={p} className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${PATTERN_CONFIG[p].className}`}>
                                  {PATTERN_CONFIG[p].label}
                                </span>
                              ))}
                            </div>
                            <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums ${riskClass(n.suspicion_score)}`}>
                              {n.suspicion_score.toFixed(1)}
                            </span>
                          </div>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        {/* ── Fraud Ring Summary ─────────────────────────────────────────────── */}
        {result && (
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-zinc-800">Fraud Ring Summary</h2>
            <RingTable analysis={result.analysis} />
          </section>
        )}

        {/* ── AI Investigative Insights ──────────────────────────────────────── */}
        {result && result.analysis.fraud_rings.length > 0 && (
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="rounded bg-violet-600 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-widest text-white">
                  AI
                </span>
                <h2 className="text-sm font-semibold text-zinc-800">Investigative Insights</h2>
              </div>
              {!insights && (
                <button
                  type="button"
                  onClick={handleGenerateInsights}
                  disabled={insightsLoading}
                  className="inline-flex items-center gap-2 rounded-md bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-violet-700 disabled:cursor-not-allowed disabled:bg-violet-300"
                >
                  {insightsLoading ? (
                    <>
                      <svg className="h-3.5 w-3.5 animate-spin" viewBox="0 0 24 24" fill="none">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                      </svg>
                      Analysing rings…
                    </>
                  ) : (
                    "Generate Report"
                  )}
                </button>
              )}
              {insights && (
                <button
                  type="button"
                  onClick={handleGenerateInsights}
                  disabled={insightsLoading}
                  className="text-xs text-zinc-400 hover:text-zinc-600 transition"
                >
                  Regenerate
                </button>
              )}
            </div>

            {insightsError && (
              <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {insightsError}
              </div>
            )}

            {insightsLoading && !insights && (
              <div className="rounded-lg border border-violet-100 bg-violet-50 p-6 text-center text-sm text-violet-400">
                Groq is analysing {result.analysis.fraud_rings.length} ring{result.analysis.fraud_rings.length !== 1 ? "s" : ""} and {result.analysis.summary.suspicious_accounts_flagged} flagged accounts…
              </div>
            )}

            {insights && (
              <div className="rounded-lg border border-violet-100 bg-white shadow-sm">
                <div className="border-b border-violet-100 bg-violet-50 px-4 py-2 flex items-center gap-2">
                  <span className="text-[10px] font-semibold uppercase tracking-widest text-violet-500">Groq · Llama 3.3 70B</span>
                </div>
                <div className="px-5 py-4 text-sm text-zinc-800">
                  <ReactMarkdown
                    components={{
                      h1: ({ children }) => <h1 className="text-lg font-bold text-zinc-900 mt-5 mb-2 first:mt-0">{children}</h1>,
                      h2: ({ children }) => <h2 className="text-base font-bold text-zinc-900 mt-5 mb-2 first:mt-0 border-b border-zinc-100 pb-1">{children}</h2>,
                      h3: ({ children }) => <h3 className="text-sm font-semibold text-zinc-800 mt-4 mb-1">{children}</h3>,
                      p: ({ children }) => <p className="mb-3 leading-relaxed text-zinc-700">{children}</p>,
                      ul: ({ children }) => <ul className="mb-3 ml-4 space-y-1 list-disc marker:text-violet-400">{children}</ul>,
                      ol: ({ children }) => <ol className="mb-3 ml-4 space-y-1 list-decimal marker:text-violet-400">{children}</ol>,
                      li: ({ children }) => <li className="leading-relaxed text-zinc-700">{children}</li>,
                      strong: ({ children }) => <strong className="font-semibold text-zinc-900">{children}</strong>,
                      em: ({ children }) => <em className="italic text-zinc-600">{children}</em>,
                      code: ({ children }) => <code className="rounded bg-zinc-100 px-1 py-0.5 text-[11px] font-mono text-violet-700">{children}</code>,
                      blockquote: ({ children }) => <blockquote className="border-l-4 border-violet-200 pl-3 italic text-zinc-500 my-3">{children}</blockquote>,
                      hr: () => <hr className="my-4 border-zinc-100" />,
                    }}
                  >
                    {insights ?? ""}
                  </ReactMarkdown>
                </div>
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
