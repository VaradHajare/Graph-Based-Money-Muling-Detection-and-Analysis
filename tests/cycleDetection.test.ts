import { describe, expect, it } from "vitest";
import {
  cycleEdgeKeys,
  extractFraudRingsFromMule,
  shortestCycleByAccount,
} from "@/lib/sccDetection";
import { graphOf, tx } from "./helpers";

describe("extractFraudRingsFromMule", () => {
  it("detects a 3-hop cycle with decaying amounts", () => {
    const { rings, cycles } = extractFraudRingsFromMule(
      graphOf([tx("A", "B", 1000, 0), tx("B", "C", 950, 1), tx("C", "A", 900, 2)]),
    );
    expect(cycles).toHaveLength(1);
    expect(cycles[0]!.length).toBe(3);
    expect(cycles[0]!.accounts).toEqual(["A", "B", "C"]);
    expect(rings[0]!.member_accounts).toEqual(["A", "B", "C"]);
    expect(rings[0]!.pattern_type).toBe("cycle");
    // base 95 + (1 - 0.9) * 20
    expect(rings[0]!.risk_score).toBe(97);
  });

  it("detects 4-hop and 5-hop cycles with their real lengths", () => {
    const { cycles } = extractFraudRingsFromMule(
      graphOf([
        tx("A", "B", 5000, 0), tx("B", "C", 4900, 1), tx("C", "D", 4800, 2), tx("D", "A", 4700, 3),
        tx("P", "Q", 3000, 10), tx("Q", "R", 2950, 11), tx("R", "S", 2900, 12), tx("S", "T", 2850, 13), tx("T", "P", 2800, 14),
      ]),
    );
    expect(cycles.map((c) => c.length).sort()).toEqual([4, 5]);
    expect(cycles.find((c) => c.length === 4)!.accounts).toEqual(["A", "B", "C", "D"]);
  });

  it("ignores loops whose hops go back in time", () => {
    const { cycles } = extractFraudRingsFromMule(
      graphOf([tx("A", "B", 1000, 5), tx("B", "C", 950, 1), tx("C", "A", 900, 2)]),
    );
    expect(cycles).toHaveLength(0);
  });

  it("ignores loops that take longer than 48 hours", () => {
    const { cycles } = extractFraudRingsFromMule(
      graphOf([tx("A", "B", 1000, 0), tx("B", "C", 950, 24), tx("C", "A", 900, 49)]),
    );
    expect(cycles).toHaveLength(0);
  });

  it("ignores loops where a hop grows by more than 5%", () => {
    const { cycles } = extractFraudRingsFromMule(
      graphOf([tx("A", "B", 1000, 0), tx("B", "C", 1100, 1), tx("C", "A", 1000, 2)]),
    );
    expect(cycles).toHaveLength(0);
  });

  it("ignores loops that lose more than 35% overall", () => {
    const { cycles } = extractFraudRingsFromMule(
      graphOf([
        tx("A", "B", 1000, 0), tx("B", "C", 850, 1), tx("C", "D", 720, 2), tx("D", "E", 610, 3), tx("E", "A", 520, 4),
      ]),
    );
    expect(cycles).toHaveLength(0);
  });

  it("skips accounts with more than 100 distinct counterparties", () => {
    const hubTraffic = Array.from({ length: 101 }, (_, i) => tx(`X${i}`, "A", 10, 100 + i));
    const { cycles } = extractFraudRingsFromMule(
      graphOf([tx("A", "B", 1000, 0), tx("B", "C", 950, 1), tx("C", "A", 900, 2), ...hubTraffic]),
    );
    expect(cycles).toHaveLength(0);
  });
});

describe("cycle helpers", () => {
  const cycles = [
    { accounts: ["A", "B", "C"], length: 3 as const, cumulativeDecay: 0.9, totalHours: 2 },
    { accounts: ["A", "D", "E", "F"], length: 4 as const, cumulativeDecay: 0.9, totalHours: 3 },
  ];

  it("lists every directed cycle edge including the closing hop", () => {
    expect([...cycleEdgeKeys(cycles)].sort()).toEqual(
      ["A|B", "B|C", "C|A", "A|D", "D|E", "E|F", "F|A"].sort(),
    );
  });

  it("keeps the shortest cycle per account", () => {
    const lengths = shortestCycleByAccount(cycles);
    expect(lengths.get("A")).toBe(3);
    expect(lengths.get("D")).toBe(4);
    expect(lengths.has("Z")).toBe(false);
  });
});
