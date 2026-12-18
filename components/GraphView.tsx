"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { AnalyzeApiResponse, GraphNodeInfo } from "@/types";
import { GraphEngine } from "@/components/graph/GraphEngine";
import { PATTERN_CONFIG, RISK_LEVELS, formatAmount, riskLevel } from "@/lib/riskDisplay";

type GraphViewProps = {
  result: AnalyzeApiResponse;
  selectedNodeId: string | null;
  highlightedRingId: string | null;
  onSelectNode: (id: string | null) => void;
};

/** Above this many accounts the graph opens focused on suspicious accounts and their counterparties. */
const FOCUS_THRESHOLD = 400;

const controlButton =
  "flex h-8 w-8 items-center justify-center rounded-md border border-zinc-300 bg-white text-zinc-700 shadow-sm hover:bg-zinc-100 active:bg-zinc-200 text-base font-semibold leading-none select-none";

export function GraphView({ result, selectedNodeId, highlightedRingId, onSelectNode }: GraphViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<GraphEngine | null>(null);
  const onSelectRef = useRef(onSelectNode);
  const selectedFromGraphRef = useRef<string | null>(null);
  const [tooltip, setTooltip] = useState<{
    node: GraphNodeInfo;
    px: number;
    py: number;
    width: number;
    height: number;
  } | null>(null);

  const totalNodes = result.graphNodes.length;
  const flaggedIds = useMemo(
    () => new Set(result.graphNodes.filter((n) => n.suspicion_score > 0).map((n) => n.id)),
    [result],
  );
  const canFocus = flaggedIds.size > 0 && totalNodes > FOCUS_THRESHOLD;
  const [showAll, setShowAll] = useState(!canFocus);

  const ringMembers = useMemo(() => {
    if (!highlightedRingId) return null;
    const ring = result.analysis.fraud_rings.find((r) => r.ring_id === highlightedRingId);
    return ring ? new Set(ring.member_accounts) : null;
  }, [highlightedRingId, result]);

  const { nodes, edges } = useMemo(() => {
    if (showAll || !canFocus) return { nodes: result.graphNodes, edges: result.graphEdges };
    // Suspicious accounts, anything the user is looking at, and their direct counterparties.
    const anchors = new Set(flaggedIds);
    if (selectedNodeId) anchors.add(selectedNodeId);
    for (const id of ringMembers ?? []) anchors.add(id);
    const keep = new Set(anchors);
    for (const e of result.graphEdges) {
      if (anchors.has(e.source)) keep.add(e.target);
      if (anchors.has(e.target)) keep.add(e.source);
    }
    return {
      nodes: result.graphNodes.filter((n) => keep.has(n.id)),
      edges: result.graphEdges.filter((e) => keep.has(e.source) && keep.has(e.target)),
    };
  }, [showAll, canFocus, result, flaggedIds, selectedNodeId, ringMembers]);

  useEffect(() => {
    onSelectRef.current = onSelectNode;
  }, [onSelectNode]);

  // Create the canvas engine once.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = new GraphEngine(canvas, {
      onHover: (node, px, py, width, height) => setTooltip(node ? { node, px, py, width, height } : null),
      onSelect: (id) => {
        selectedFromGraphRef.current = id;
        onSelectRef.current(id);
      },
    });
    engineRef.current = engine;
    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.setData(nodes, edges);
  }, [nodes, edges]);

  useEffect(() => {
    engineRef.current?.setSelection(selectedNodeId, ringMembers);
  }, [selectedNodeId, ringMembers]);

  // Centre on accounts picked outside the graph (explorer, tables); clicks in the graph keep the camera still.
  useEffect(() => {
    if (selectedNodeId && selectedNodeId !== selectedFromGraphRef.current) {
      engineRef.current?.focusOn(selectedNodeId);
    }
    selectedFromGraphRef.current = null;
  }, [selectedNodeId]);

  useEffect(() => {
    if (ringMembers) engineRef.current?.fitToView(true, ringMembers);
  }, [ringMembers]);

  return (
    <div className="relative h-[600px] w-full overflow-hidden rounded-lg border border-zinc-200 bg-slate-50 shadow-sm">
      <div className="h-full w-full">
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={`Transaction graph with ${nodes.length} accounts and ${edges.length} connections`}
          style={{ display: "block", cursor: "grab", touchAction: "none" }}
        />
      </div>

      {/* View toggle */}
      {canFocus && (
        <div className="absolute left-2 top-2 flex items-center gap-2 rounded-md border border-zinc-200 bg-white/95 px-2.5 py-1.5 text-[11px] text-zinc-600 shadow-sm">
          <span>
            {showAll ? (
              <>All {totalNodes.toLocaleString()} accounts</>
            ) : (
              <>
                {nodes.length.toLocaleString()} of {totalNodes.toLocaleString()} accounts · suspicious and their
                counterparties
              </>
            )}
          </span>
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            className="rounded border border-zinc-300 px-1.5 py-0.5 font-medium text-zinc-700 hover:bg-zinc-100"
          >
            {showAll ? "Focus on suspicious" : "Show all"}
          </button>
        </div>
      )}

      {/* Tooltip */}
      {tooltip && (
        <div
          className="pointer-events-none absolute z-20 rounded-lg bg-black/90 px-3 py-2.5 text-[11px] text-zinc-100 shadow-xl backdrop-blur-sm"
          style={{
            left: Math.max(4, Math.min(tooltip.px + 18, tooltip.width - 230)),
            top: Math.max(4, Math.min(tooltip.py + 18, tooltip.height - 200)),
            width: 220,
          }}
        >
          <div className="space-y-1">
            <div className="border-b border-white/15 pb-1 font-mono font-semibold text-white break-all">
              {tooltip.node.id}
            </div>
            <Row label="Score" value={tooltip.node.suspicion_score.toFixed(1)} mono />
            <Row label="Risk" value={riskLevel(tooltip.node.suspicion_score).label} />
            <Row label="Ring" value={tooltip.node.ring_id || "—"} mono />
            <Row
              label="Transactions"
              value={`${tooltip.node.in_degree} in · ${tooltip.node.out_degree} out`}
            />
            <Row label="Received" value={formatAmount(tooltip.node.amount_in)} mono />
            <Row label="Sent" value={formatAmount(tooltip.node.amount_out)} mono />
            <div>
              <span className="text-zinc-400">Patterns</span>
              <div className="mt-0.5 text-zinc-200">
                {tooltip.node.detected_patterns.map((p) => PATTERN_CONFIG[p].label).join(", ") || "None"}
              </div>
            </div>
            <div className="pt-1 text-[10px] text-zinc-400">Click to open account details</div>
          </div>
        </div>
      )}

      {/* Zoom controls */}
      <div className="absolute bottom-2 right-2 flex flex-col gap-1">
        <button type="button" onClick={() => engineRef.current?.zoomBy(1.25)} className={controlButton} title="Zoom in" aria-label="Zoom in">
          +
        </button>
        <button type="button" onClick={() => engineRef.current?.zoomBy(1 / 1.25)} className={controlButton} title="Zoom out" aria-label="Zoom out">
          −
        </button>
        <button
          type="button"
          onClick={() => engineRef.current?.resetView()}
          className={`${controlButton} text-[10px] text-zinc-500`}
          title="Fit graph to view"
          aria-label="Fit graph to view"
        >
          ⤢
        </button>
      </div>

      {/* Hint */}
      <div className="pointer-events-none absolute bottom-2 left-2 rounded-md border border-zinc-200 bg-white/90 px-2 py-1.5 text-[10px] text-zinc-500 shadow-sm">
        Scroll to zoom · Drag to pan · Drag a node to move it · Click a node for details
      </div>

      {/* Legend */}
      <div className="pointer-events-none absolute right-2 top-2 rounded-md border border-zinc-200 bg-white/95 px-2.5 py-2 text-[10px] text-zinc-700 shadow-sm">
        <div className="mb-1.5 font-semibold text-zinc-900">Risk Legend</div>
        <div className="space-y-1">
          {[...RISK_LEVELS].reverse().map((r) => (
            <div key={r.label} className="flex items-center gap-2">
              <span className="h-3 w-3 shrink-0 rounded-full border border-black/10" style={{ backgroundColor: r.color }} />
              <span className="flex-1">{r.label}</span>
              <span className="font-mono text-[9px] text-zinc-400">
                {r.min}–{r.max}
              </span>
            </div>
          ))}
          <div className="mt-1.5 flex items-center gap-2 border-t border-zinc-100 pt-1.5">
            <span className="h-3 w-3 shrink-0 rounded-full border-[2.5px] border-blue-600" />
            <span>Selected account</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="h-3 w-3 shrink-0 rounded-full border-[2.5px] border-violet-600" />
            <span>Highlighted ring</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex justify-between gap-3">
      <span className="text-zinc-400">{label}</span>
      <span className={mono ? "font-mono font-semibold" : ""}>{value}</span>
    </div>
  );
}
