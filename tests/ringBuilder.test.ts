import { describe, expect, it } from "vitest";
import { buildFraudRings } from "@/lib/ringBuilder";
import type { FraudRing } from "@/types";
import { fanIn, graphOf, tx } from "./helpers";

const noSmurfing = { smurfingInCounts: new Map<string, number>(), smurfingOutCounts: new Map<string, number>() };

function cycleRing(members: string[], risk: number): FraudRing {
  return { ring_id: "X", member_accounts: members, pattern_type: "cycle", risk_score: risk };
}

describe("buildFraudRings", () => {
  const graph = graphOf([tx("A", "B", 1, 0), tx("B", "C", 1, 1), tx("C", "D", 1, 2)]);

  it("numbers rings by risk, highest first", () => {
    const { rings } = buildFraudRings(graph, noSmurfing, new Set(), {
      preComputedCycleRings: [cycleRing(["A", "B", "C"], 90), cycleRing(["D", "E", "F"], 97)],
    });
    expect(rings.map((r) => [r.ring_id, r.risk_score])).toEqual([
      ["RING_001", 97],
      ["RING_002", 90],
    ]);
  });

  it("assigns a shared account to the higher-risk ring only", () => {
    const { rings, ringMembersByAccount } = buildFraudRings(graph, noSmurfing, new Set(), {
      preComputedCycleRings: [cycleRing(["A", "B", "C"], 90), cycleRing(["C", "D", "E"], 95)],
    });
    expect(ringMembersByAccount.get("C")).toBe("RING_001");
    expect(rings[0]!.member_accounts).toEqual(["C", "D", "E"]);
    expect(rings[1]!.member_accounts).toEqual(["A", "B"]);
  });

  it("breaks risk ties by pattern priority: cycle beats layered shell", () => {
    // Layered component {A,B,C,D} scores 90 + (4 - 2) * 2 = 94; the cycle ring is tied at 94.
    const { ringMembersByAccount, rings } = buildFraudRings(graph, noSmurfing, new Set(["A", "B", "C", "D"]), {
      preComputedCycleRings: [cycleRing(["A", "B", "C"], 94)],
    });
    expect(rings[0]!.pattern_type).toBe("cycle");
    expect(ringMembersByAccount.get("A")).toBe(rings[0]!.ring_id);
    expect(ringMembersByAccount.get("D")).toBe(rings[1]!.ring_id);
  });

  const hubIn = { smurfingInCounts: new Map([["HUB", 12]]), smurfingOutCounts: new Map<string, number>() };
  const fanInTotal = fanIn("HUB", 12).reduce((sum, t) => sum + t.amount, 0);

  it("builds a smurfing ring for a fan-in hub that passes the money on", () => {
    const smurfGraph = graphOf([...fanIn("HUB", 12), tx("HUB", "NEXT", fanInTotal * 0.9, 20)]);
    const { rings } = buildFraudRings(smurfGraph, hubIn, new Set(), { preComputedCycleRings: [] });
    expect(rings).toEqual([
      { ring_id: "RING_001", member_accounts: ["HUB"], pattern_type: "smurfing", risk_score: 91 },
    ]);
  });

  it("lowers the risk of a smurfing ring whose hub never sends money on", () => {
    const { rings } = buildFraudRings(graphOf(fanIn("HUB", 12)), hubIn, new Set(), { preComputedCycleRings: [] });
    expect(rings[0]!.risk_score).toBe(91 - 40);
  });

  it("keeps the full risk when a one-way hub is also on a layering chain", () => {
    const { rings } = buildFraudRings(graphOf(fanIn("HUB", 12)), hubIn, new Set(["HUB", "X"]), {
      preComputedCycleRings: [],
    });
    expect(rings.find((r) => r.pattern_type === "smurfing")?.risk_score).toBe(91);
  });

  it("returns nothing when no patterns were found", () => {
    const { rings, ringMembersByAccount } = buildFraudRings(graph, noSmurfing, new Set(), {
      preComputedCycleRings: [],
    });
    expect(rings).toEqual([]);
    expect(ringMembersByAccount.size).toBe(0);
  });
});
