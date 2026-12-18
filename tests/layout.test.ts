import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { layoutStep, type LayoutNode } from "@/components/graph/layout";
import { analyzeCsv } from "@/lib/pipeline";

type Node = LayoutNode & { id: string };

function build(ids: string[], pairs: [string, string][], radius: (id: string) => number) {
  const nodes: Node[] = ids.map((id, index) => {
    const angle = index * 2.399963;
    const r = 25 * Math.sqrt(index + 0.5);
    return { id, index, x: Math.cos(angle) * r, y: Math.sin(angle) * r, vx: 0, vy: 0, radius: radius(id), degree: 1 };
  });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const edges = pairs.map(([s, t]) => ({ source: byId.get(s)!, target: byId.get(t)! }));
  const degree = new Map<Node, number>();
  for (const e of edges) {
    degree.set(e.source, (degree.get(e.source) ?? 0) + 1);
    degree.set(e.target, (degree.get(e.target) ?? 0) + 1);
  }
  for (const n of nodes) n.degree = Math.max(1, degree.get(n) ?? 0);
  return { nodes, edges };
}

/** Runs a full cooling schedule like the renderer does (alpha 1 → 0.005). */
function runLayout(nodes: Node[], edges: { source: Node; target: Node }[]) {
  const maxRadius = Math.max(...nodes.map((n) => n.radius));
  for (let alpha = 1; alpha > 0.005; alpha *= 0.975) layoutStep(nodes, edges, alpha, maxRadius);
}

function extent(nodes: Node[]): number {
  return Math.max(...nodes.map((n) => Math.max(Math.abs(n.x), Math.abs(n.y))));
}

describe("layoutStep", () => {
  it("keeps a hub with 50 leaves finite and bounded", () => {
    // Leaves start far from the hub, which is what made the old spring force diverge.
    const ids = ["HUB", ...Array.from({ length: 50 }, (_, i) => `LEAF_${i}`)];
    const { nodes, edges } = build(ids, ids.slice(1).map((id) => [id, "HUB"] as [string, string]), (id) =>
      id === "HUB" ? 18 : 7,
    );
    runLayout(nodes, edges);
    expect(nodes.every((n) => Number.isFinite(n.x) && Number.isFinite(n.y))).toBe(true);
    expect(extent(nodes)).toBeLessThan(5000);
  });

  it("separates overlapping nodes", () => {
    const { nodes, edges } = build(["A", "B"], [], () => 10);
    nodes[1]!.x = nodes[0]!.x + 1;
    nodes[1]!.y = nodes[0]!.y;
    runLayout(nodes, edges);
    expect(Math.hypot(nodes[0]!.x - nodes[1]!.x, nodes[0]!.y - nodes[1]!.y)).toBeGreaterThan(20);
  });

  it("does not move a pinned node", () => {
    const { nodes, edges } = build(["A", "B"], [["A", "B"]], () => 10);
    const { x, y } = nodes[0]!;
    layoutStep(nodes, edges, 1, 10, nodes[0]!);
    expect([nodes[0]!.x, nodes[0]!.y]).toEqual([x, y]);
  });

  it("stays finite on the full 10k dataset graph", () => {
    const csv = fs.readFileSync(path.join(__dirname, "..", "datasets", "money_muling_10k_dataset.csv"), "utf8");
    const { graphNodes, graphEdges } = analyzeCsv(csv);
    const { nodes, edges } = build(
      graphNodes.map((n) => n.id),
      graphEdges.filter((e) => e.source !== e.target).map((e) => [e.source, e.target] as [string, string]),
      (id) => (graphNodes.find((n) => n.id === id)!.suspicion_score > 0 ? 15 : 7),
    );
    runLayout(nodes, edges);
    expect(nodes.every((n) => Number.isFinite(n.x) && Number.isFinite(n.y))).toBe(true);
    expect(extent(nodes)).toBeLessThan(50_000);
  });
});
