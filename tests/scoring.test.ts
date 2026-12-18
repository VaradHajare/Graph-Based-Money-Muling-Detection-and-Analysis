import { describe, expect, it } from "vitest";
import { passThroughRatio, scoreAccount, type AccountScoreContext } from "@/lib/scoring";
import type { DetectionPattern } from "@/types";

function ctx(overrides: Partial<AccountScoreContext> & { patterns?: DetectionPattern[] } = {}): AccountScoreContext {
  const { patterns = [], ...rest } = overrides;
  return {
    accountId: "ACC",
    cycleLength: 0,
    smurfingInCount: 0,
    smurfingOutCount: 0,
    hasLayeredShell: false,
    highVelocity: false,
    inDegree: 1,
    outDegree: 1,
    amountIn: 100,
    amountOut: 100,
    totalTransactions: 2,
    firstTimestamp: new Date("2025-01-01T00:00:00Z"),
    lastTimestamp: new Date("2025-01-02T00:00:00Z"),
    detectedPatterns: new Set(patterns),
    ringId: "RING_001",
    ...rest,
  };
}

const sum = (b: { points: number }[]) => b.reduce((s, c) => s + c.points, 0);

describe("scoreAccount", () => {
  it.each([
    [3, 45],
    [4, 40],
    [5, 35],
  ] as const)("gives %i-hop cycle members %i points", (len, points) => {
    expect(scoreAccount(ctx({ cycleLength: len, patterns: [`cycle_length_${len}`] })).score).toBe(points);
  });

  it.each([
    [10, 25],
    [19, 25],
    [20, 35],
    [29, 35],
    [30, 45],
  ])("scores fan-in of %i senders as %i points", (count, points) => {
    expect(scoreAccount(ctx({ smurfingInCount: count, patterns: ["smurfing_in"] })).score).toBe(points);
  });

  it("uses the larger of fan-in and fan-out, not both", () => {
    const { score, breakdown } = scoreAccount(
      ctx({ smurfingInCount: 12, smurfingOutCount: 31, patterns: ["smurfing_in", "smurfing_out"] }),
    );
    expect(breakdown[0]).toEqual({ rule: "Fan-out: 31 unique receivers within 72h", points: 45 });
    expect(score).toBe(45 + 20);
  });

  it("adds the multi-pattern bonus and caps the score at 100", () => {
    const { score, breakdown } = scoreAccount(
      ctx({
        cycleLength: 3,
        hasLayeredShell: true,
        highVelocity: true,
        patterns: ["cycle_length_3", "layered_shell", "high_velocity"],
      }),
    );
    expect(sum(breakdown)).toBe(45 + 40 + 15 + 20);
    expect(score).toBe(100);
  });

  it("applies the long activity span mitigation", () => {
    const { score, breakdown } = scoreAccount(
      ctx({
        hasLayeredShell: true,
        patterns: ["layered_shell"],
        firstTimestamp: new Date("2024-01-01T00:00:00Z"),
        lastTimestamp: new Date("2025-01-01T00:00:00Z"),
      }),
    );
    expect(breakdown.at(-1)).toEqual({ rule: "Long activity span: more than 6 months", points: -20 });
    expect(score).toBe(20);
  });

  it("lowers but keeps flagged a fan-in account that never sends money on", () => {
    const { score, breakdown } = scoreAccount(
      ctx({
        smurfingInCount: 50,
        highVelocity: true,
        amountIn: 14052,
        amountOut: 0,
        patterns: ["smurfing_in", "high_velocity"],
      }),
    );
    expect(breakdown.at(-1)).toEqual({ rule: "One-way flow: receives money but never sends any", points: -40 });
    expect(score).toBe(45 + 15 + 20 - 40);
  });

  it("lowers a fan-out account that never receives money", () => {
    const { score, breakdown } = scoreAccount(
      ctx({ smurfingOutCount: 30, amountIn: 0, amountOut: 90000, patterns: ["smurfing_out"] }),
    );
    expect(breakdown.at(-1)).toEqual({ rule: "One-way flow: sends money but never receives any", points: -40 });
    expect(score).toBe(45 - 40);
  });

  it("treats an account that passes on under 10% of what it receives as one-way", () => {
    const { breakdown } = scoreAccount(
      ctx({ smurfingInCount: 12, amountIn: 1000, amountOut: 50, patterns: ["smurfing_in"] }),
    );
    expect(breakdown.at(-1)).toEqual({ rule: "One-way flow: passes on only 5% of the money it receives", points: -40 });
  });

  it("does not lower a fan-in account that passes the money on", () => {
    const { score, breakdown } = scoreAccount(
      ctx({ smurfingInCount: 15, amountIn: 15661, amountOut: 24506, patterns: ["smurfing_in"] }),
    );
    expect(breakdown.some((c) => c.rule.startsWith("One-way"))).toBe(false);
    expect(score).toBe(25);
  });

  it("does not lower a one-way account that is also on a cycle or layering chain", () => {
    for (const extra of [
      { hasLayeredShell: true, patterns: ["smurfing_out", "layered_shell"] as DetectionPattern[] },
      { cycleLength: 3 as const, patterns: ["smurfing_out", "cycle_length_3"] as DetectionPattern[] },
    ]) {
      const { breakdown } = scoreAccount(ctx({ smurfingOutCount: 11, amountIn: 0, amountOut: 440, ...extra }));
      expect(breakdown.some((c) => c.rule.startsWith("One-way"))).toBe(false);
    }
  });

  it("does not apply the one-way rule without fan-in or fan-out", () => {
    const { breakdown } = scoreAccount(
      ctx({ hasLayeredShell: true, amountIn: 0, amountOut: 500, patterns: ["layered_shell"] }),
    );
    expect(breakdown.some((c) => c.rule.startsWith("One-way"))).toBe(false);
  });

  it("clamps negative totals to 0", () => {
    const { score } = scoreAccount(
      ctx({
        smurfingInCount: 10,
        amountIn: 500,
        amountOut: 0,
        patterns: ["smurfing_in"],
        firstTimestamp: new Date("2024-01-01T00:00:00Z"),
        lastTimestamp: new Date("2025-01-01T00:00:00Z"),
      }),
    );
    expect(score).toBe(0);
  });
});

describe("passThroughRatio", () => {
  it("is 1 for a perfect relay and 0 for one-way accounts", () => {
    expect(passThroughRatio(100, 100)).toBe(1);
    expect(passThroughRatio(100, 0)).toBe(0);
    expect(passThroughRatio(0, 100)).toBe(0);
    expect(passThroughRatio(200, 50)).toBe(0.25);
  });
});
