"use client";

import { useMemo, useState } from "react";
import type { AnalyzeApiResponse, DetectionPattern } from "@/types";
import { UploadForm } from "@/components/UploadForm";
import { GraphView } from "@/components/GraphView";
import { RingTable } from "@/components/RingTable";
import { SummaryPanel } from "@/components/SummaryPanel";
import { AccountDetail } from "@/components/AccountDetail";
import { Markdown } from "@/components/Markdown";
import { ALL_PATTERNS, PATTERN_CONFIG, riskLevel } from "@/lib/riskDisplay";

/** Rows rendered at once in the account explorer; more load on demand. */
const EXPLORER_PAGE_SIZE = 200;

const DownloadIcon = () => (
  <svg className="h-3.5 w-3.5" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <path d="M.5 9.9a.5.5 0 0 1 .5.5v2.5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-2.5a.5.5 0 0 1 1 0v2.5a2 2 0 0 1-2 2H2a2 2 0 0 1-2-2v-2.5a.5.5 0 0 1 .5-.5z" />
    <path d="M7.646 11.854a.5.5 0 0 0 .708 0l3-3a.5.5 0 0 0-.708-.708L8.5 10.293V1.5a.5.5 0 0 0-1 0v8.793L5.354 8.146a.5.5 0 1 0-.708.708l3 3z" />
  </svg>
);

function downloadFile(content: string, type: string, filename: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function csvCell(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export default function Home() {
  const [result, setResult] = useState<AnalyzeApiResponse | null>(null);
  const [error, setError] = useState<string>("");
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [highlightedRingId, setHighlightedRingId] = useState<string | null>(null);
  const [insights, setInsights] = useState<string | null>(null);
  const [insightsModel, setInsightsModel] = useState("");
  const [insightsLoading, setInsightsLoading] = useState(false);
  const [insightsError, setInsightsError] = useState<string>("");
  // Explorer filters
  const [minScore, setMinScore] = useState(0);
  const [patternFilter, setPatternFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [visibleRows, setVisibleRows] = useState(EXPLORER_PAGE_SIZE);

  const resetView = () => {
    setSelectedNodeId(null);
    setHighlightedRingId(null);
    setMinScore(0);
    setPatternFilter("all");
    setSearch("");
    setVisibleRows(EXPLORER_PAGE_SIZE);
    setInsights(null);
    setInsightsError("");
  };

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
      const data = (await res.json().catch(() => ({}))) as { insights?: string; model?: string; error?: string };
      if (!res.ok || data.error) {
        setInsightsError(data.error ?? `Request failed (${res.status}).`);
      } else {
        setInsights(data.insights ?? "");
        setInsightsModel(data.model ?? "");
      }
    } catch (e) {
      setInsightsError(e instanceof Error ? e.message : "Request failed.");
    } finally {
      setInsightsLoading(false);
    }
  };

  // Highest score first, then account ID.
  const filteredNodes = useMemo(() => {
    if (!result) return [];
    const query = search.trim().toLowerCase();
    return result.graphNodes
      .filter((n) => n.suspicion_score >= minScore)
      .filter((n) => patternFilter === "all" || n.detected_patterns.includes(patternFilter as DetectionPattern))
      .filter((n) => !query || n.id.toLowerCase().includes(query))
      .sort((a, b) => b.suspicion_score - a.suspicion_score || a.id.localeCompare(b.id));
  }, [result, minScore, patternFilter, search]);

  const downloadableJson = useMemo(() => (result ? JSON.stringify(result.analysis, null, 2) : null), [result]);

  const handleDownloadCsv = () => {
    if (!result) return;
    const rows = [
      ["account_id", "suspicion_score", "detected_patterns", "ring_id"],
      ...result.analysis.suspicious_accounts.map((acc) => [
        acc.account_id,
        acc.suspicion_score.toFixed(1),
        acc.detected_patterns.join("|"),
        acc.ring_id ?? "",
      ]),
    ];
    downloadFile(rows.map((r) => r.map(csvCell).join(",")).join("\n"), "text/csv", "suspicious-accounts.csv");
  };

  const handleReset = () => {
    setResult(null);
    setError("");
    resetView();
  };

  const updateFilter = <T,>(setter: (v: T) => void) => (value: T) => {
    setter(value);
    setVisibleRows(EXPLORER_PAGE_SIZE);
  };

  return (
    <div className="min-h-screen bg-zinc-50">
      <main className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-8">
        {/* ── Header ────────────────────────────────────────────────────────── */}
        <header className="flex items-start justify-between gap-4">
          <div className="space-y-1.5">
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">
              Graph-Based Money Muling Detection and Analysis
            </h1>
            <p className="max-w-2xl text-sm text-zinc-500">
              Upload a transaction CSV to detect money muling, smurfing, and layered shell networks via graph-based
              analysis. Accounts are scored 0–100 and grouped into fraud rings.
            </p>
          </div>
          <div className="flex shrink-0 gap-2">
            {!result && (
              <a
                href="/sample-transactions.csv"
                download="sample-transactions.csv"
                className="inline-flex items-center gap-1.5 rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-600 shadow-sm transition hover:border-zinc-400 hover:text-zinc-900"
              >
                <DownloadIcon />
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
                  resetView();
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
              <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {error}
              </div>
            )}
            {result && (
              <div className="space-y-3">
                <SummaryPanel
                  analysis={result.analysis}
                  timingBreakdown={result.timingBreakdown ?? null}
                  onSelectAccount={setSelectedNodeId}
                />

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => downloadableJson && downloadFile(downloadableJson, "application/json", "analysis-result.json")}
                    className="inline-flex items-center gap-1.5 rounded-md bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-zinc-700"
                  >
                    <DownloadIcon />
                    Download JSON
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadCsv}
                    className="inline-flex items-center gap-1.5 rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-700 shadow-sm transition hover:border-zinc-400"
                  >
                    <DownloadIcon />
                    Export Accounts CSV
                  </button>
                </div>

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
              <GraphView
                result={result}
                selectedNodeId={selectedNodeId}
                highlightedRingId={highlightedRingId}
                onSelectNode={setSelectedNodeId}
              />
            ) : (
              <div className="flex h-[480px] items-center justify-center rounded-lg border border-dashed border-zinc-300 bg-white text-sm text-zinc-400">
                Graph visualization will appear here after analysis.
              </div>
            )}
          </div>
        </section>

        {/* ── Account Explorer | Account Detail ─────────────────────────────── */}
        {result && result.graphNodes.length > 0 && (
          <section className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <div className="flex flex-col rounded-lg border border-zinc-200 bg-white shadow-sm">
              <div className="space-y-2 border-b border-zinc-100 px-4 py-3">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="text-sm font-semibold text-zinc-800">Account Explorer</h2>
                  <span className="text-xs text-zinc-400">
                    {filteredNodes.length.toLocaleString()} of {result.graphNodes.length.toLocaleString()} accounts
                  </span>
                </div>
                <input
                  type="search"
                  value={search}
                  onChange={(e) => updateFilter(setSearch)(e.target.value)}
                  placeholder="Search account ID…"
                  aria-label="Search account ID"
                  className="w-full rounded-md border border-zinc-300 px-2.5 py-1.5 text-xs text-zinc-800 shadow-sm placeholder:text-zinc-400 focus:border-zinc-500 focus:outline-none"
                />
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                  <label className="flex items-center gap-2 text-xs font-medium text-zinc-500">
                    Min score
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={minScore}
                      onChange={(e) => updateFilter(setMinScore)(Number(e.target.value))}
                      className="w-28 accent-zinc-800"
                    />
                    <span className="w-6 font-semibold tabular-nums text-zinc-700">{minScore}</span>
                  </label>
                  <label className="flex items-center gap-2 text-xs font-medium text-zinc-500">
                    Pattern
                    <select
                      value={patternFilter}
                      onChange={(e) => updateFilter(setPatternFilter)(e.target.value)}
                      className="rounded-md border border-zinc-300 bg-white px-2 py-1 text-xs text-zinc-700 shadow-sm focus:border-zinc-500 focus:outline-none"
                    >
                      <option value="all">All patterns</option>
                      {ALL_PATTERNS.map((p) => (
                        <option key={p} value={p}>
                          {PATTERN_CONFIG[p].label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>

              {filteredNodes.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-zinc-400">No accounts match the current filters.</div>
              ) : (
                <ul className="max-h-[32rem] divide-y divide-zinc-100 overflow-y-auto">
                  {filteredNodes.slice(0, visibleRows).map((n) => {
                    const selected = n.id === selectedNodeId;
                    return (
                      <li key={n.id}>
                        <button
                          type="button"
                          onClick={() => setSelectedNodeId(selected ? null : n.id)}
                          aria-pressed={selected}
                          className={`w-full px-4 py-2.5 text-left transition-colors hover:bg-zinc-50 ${selected ? "bg-blue-50" : ""}`}
                        >
                          <div className="flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <div className="truncate font-mono text-sm font-semibold text-zinc-900">{n.id}</div>
                              <div className="mt-0.5 flex flex-wrap gap-1">
                                {n.ring_id && <span className="font-mono text-[10px] text-zinc-400">{n.ring_id}</span>}
                                {n.detected_patterns.map((p) => (
                                  <span key={p} className={`rounded-full px-1.5 py-px text-[10px] font-medium ${PATTERN_CONFIG[p].className}`}>
                                    {PATTERN_CONFIG[p].label}
                                  </span>
                                ))}
                              </div>
                            </div>
                            <span
                              className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums ${riskLevel(n.suspicion_score).badge}`}
                            >
                              {n.suspicion_score.toFixed(1)}
                            </span>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                  {filteredNodes.length > visibleRows && (
                    <li className="px-4 py-2 text-center">
                      <button
                        type="button"
                        onClick={() => setVisibleRows((v) => v + EXPLORER_PAGE_SIZE)}
                        className="text-xs font-medium text-zinc-600 hover:text-zinc-900"
                      >
                        Show {Math.min(EXPLORER_PAGE_SIZE, filteredNodes.length - visibleRows)} more of{" "}
                        {(filteredNodes.length - visibleRows).toLocaleString()} remaining
                      </button>
                    </li>
                  )}
                </ul>
              )}
            </div>

            <div className="rounded-lg border border-zinc-200 bg-white shadow-sm">
              {selectedNodeId ? (
                <AccountDetail
                  key={selectedNodeId}
                  result={result}
                  accountId={selectedNodeId}
                  highlightedRingId={highlightedRingId}
                  onSelectAccount={setSelectedNodeId}
                  onHighlightRing={setHighlightedRingId}
                />
              ) : (
                <div className="flex h-full min-h-48 items-center justify-center px-6 py-10 text-center text-xs text-zinc-400">
                  Select an account in the explorer, a table or the graph to see why it was scored, its activity and
                  its counterparties.
                </div>
              )}
            </div>
          </section>
        )}

        {/* ── Fraud Ring Summary ─────────────────────────────────────────────── */}
        {result && (
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-zinc-800">Fraud Ring Summary</h2>
              {highlightedRingId ? (
                <button
                  type="button"
                  onClick={() => setHighlightedRingId(null)}
                  className="text-xs text-violet-700 hover:text-violet-900"
                >
                  Clear highlight ({highlightedRingId})
                </button>
              ) : (
                result.analysis.fraud_rings.length > 0 && (
                  <span className="text-xs text-zinc-400">Click a ring to highlight it in the graph</span>
                )
              )}
            </div>
            <RingTable
              analysis={result.analysis}
              highlightedRingId={highlightedRingId}
              selectedAccountId={selectedNodeId}
              onHighlightRing={setHighlightedRingId}
              onSelectAccount={setSelectedNodeId}
            />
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
                      <svg className="h-3.5 w-3.5 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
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
                  className="text-xs text-zinc-400 transition hover:text-zinc-600"
                >
                  Regenerate
                </button>
              )}
            </div>

            {insightsError && (
              <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {insightsError}
              </div>
            )}

            {insightsLoading && !insights && (
              <div className="rounded-lg border border-violet-100 bg-violet-50 p-6 text-center text-sm text-violet-400">
                Groq is analysing {result.analysis.fraud_rings.length} ring
                {result.analysis.fraud_rings.length !== 1 ? "s" : ""} and{" "}
                {result.analysis.summary.suspicious_accounts_flagged} flagged accounts…
              </div>
            )}

            {insights && (
              <div className="rounded-lg border border-violet-100 bg-white shadow-sm">
                <div className="flex items-center gap-2 border-b border-violet-100 bg-violet-50 px-4 py-2">
                  <span className="text-[10px] font-semibold uppercase tracking-widest text-violet-500">
                    {insightsModel ? `Groq · ${insightsModel}` : "Groq"}
                  </span>
                </div>
                <div className="px-5 py-4 text-sm text-zinc-800">
                  <Markdown>{insights}</Markdown>
                </div>
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
