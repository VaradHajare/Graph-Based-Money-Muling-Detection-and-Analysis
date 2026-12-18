import { describe, expect, it } from "vitest";
import { scoreAccount, type AccountScoreContext } from "@/lib/scoring";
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

  it("never applies the hub mitigation to ring members", () => {
    const { breakdown } = scoreAccount(
      ctx({ smurfingInCount: 60, inDegree: 60, outDegree: 0, patterns: ["smurfing_in"] }),
    );
    expect(breakdown.some((c) => c.rule.startsWith("Hub mitigation"))).toBe(false);
  });

  it("clamps negative totals to 0", () => {
    const { score } = scoreAccount(
      ctx({
        ringId: undefined,
        inDegree: 60,
        outDegree: 0,
        firstTimestamp: new Date("2024-01-01T00:00:00Z"),
        lastTimestamp: new Date("2025-01-01T00:00:00Z"),
      }),
    );
    expect(score).toBe(0);
  });
});
