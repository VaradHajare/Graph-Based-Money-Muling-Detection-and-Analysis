import { describe, expect, it } from "vitest";
import { detectLayeredShellAccounts } from "@/lib/layeredDetection";
import { cycleEdgeKeys, extractFraudRingsFromMule } from "@/lib/sccDetection";
import { graphOf, tx } from "./helpers";

describe("detectLayeredShellAccounts", () => {
  it("flags a 3-hop chain through two shell accounts", () => {
    const flagged = detectLayeredShellAccounts(
      graphOf([tx("SRC", "S1", 7000, 0), tx("S1", "S2", 6800, 1), tx("S2", "DST", 6600, 2)]),
    );
    expect([...flagged].sort()).toEqual(["DST", "S1", "S2", "SRC"]);
  });

  it("does not flag a chain whose middle account is busy", () => {
    const busy = Array.from({ length: 4 }, (_, i) => tx("S1", `OTHER_${i}`, 50, 10 + i));
    const flagged = detectLayeredShellAccounts(
      graphOf([tx("SRC", "S1", 7000, 0), tx("S1", "S2", 6800, 1), tx("S2", "DST", 6600, 2), ...busy]),
    );
    expect(flagged.size).toBe(0);
  });

  it("does not flag a 2-hop chain", () => {
    expect(detectLayeredShellAccounts(graphOf([tx("A", "S1", 100, 0), tx("S1", "B", 90, 1)])).size).toBe(0);
  });

  it("ignores chains that only run around a detected cycle", () => {
    const graph = graphOf([
      tx("A", "B", 5000, 0), tx("B", "C", 4900, 1), tx("C", "D", 4800, 2), tx("D", "A", 4700, 3),
    ]);
    // Every account is a shell, so without cycle info the loop looks like layering.
    expect(detectLayeredShellAccounts(graph).size).toBe(4);

    const { cycles } = extractFraudRingsFromMule(graph);
    expect(cycles).toHaveLength(1);
    expect(detectLayeredShellAccounts(graph, { cycleEdges: cycleEdgeKeys(cycles) }).size).toBe(0);
  });

  it("still flags a chain that leaves a cycle", () => {
    const graph = graphOf([
      tx("A", "B", 5000, 0), tx("B", "C", 4900, 1), tx("C", "A", 4800, 2),
      tx("C", "OUT", 4000, 3),
    ]);
    const { cycles } = extractFraudRingsFromMule(graph);
    const flagged = detectLayeredShellAccounts(graph, { cycleEdges: cycleEdgeKeys(cycles) });
    // A → B → C → OUT: B and C are shells and the last hop is not a cycle edge.
    expect(flagged.has("OUT")).toBe(true);
  });
});
