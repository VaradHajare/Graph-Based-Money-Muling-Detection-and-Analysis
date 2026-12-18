import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { analyzeCsv } from "@/lib/pipeline";
import type { AnalyzeApiResponse } from "@/types";

const results = new Map<string, AnalyzeApiResponse>();
function run(file: string): AnalyzeApiResponse {
  if (!results.has(file)) {
    results.set(file, analyzeCsv(fs.readFileSync(path.join(__dirname, "..", "datasets", file), "utf8")));
  }
  return results.get(file)!;
}

const DATASETS = fs.readdirSync(path.join(__dirname, "..", "datasets")).filter((f) => f.endsWith(".csv"));

describe.each(DATASETS)("pipeline invariants on %s", (file) => {
  it("puts every flagged account in a ring that lists it", () => {
    const { analysis } = run(file);
    const ringById = new Map(analysis.fraud_rings.map((r) => [r.ring_id, r]));
    for (const acc of analysis.suspicious_accounts) {
      expect(ringById.get(acc.ring_id)?.member_accounts).toContain(acc.account_id);
    }
  });

  it("gives each account at most one ring", () => {
    const members = run(file).analysis.fraud_rings.flatMap((r) => r.member_accounts);
    expect(new Set(members).size).toBe(members.length);
  });

  it("explains every flagged score with a breakdown that adds up", () => {
    const { analysis, nodeExplainerContext } = run(file);
    for (const acc of analysis.suspicious_accounts) {
      const breakdown = nodeExplainerContext![acc.account_id]!.scoreBreakdown;
      const total = breakdown.reduce((s, c) => s + c.points, 0);
      expect(Math.min(100, Math.max(0, total))).toBeCloseTo(acc.suspicion_score);
    }
    expect(Object.keys(nodeExplainerContext!)).toHaveLength(analysis.suspicious_accounts.length);
  });

  it("returns graph nodes sorted by score and one edge per account pair", () => {
    const { graphNodes, graphEdges, analysis } = run(file);
    expect(graphNodes).toHaveLength(analysis.summary.total_accounts_analyzed);
    for (let i = 1; i < graphNodes.length; i += 1) {
      expect(graphNodes[i - 1]!.suspicion_score).toBeGreaterThanOrEqual(graphNodes[i]!.suspicion_score);
    }
    const pairs = graphEdges.map((e) => `${e.source}->${e.target}`);
    expect(new Set(pairs).size).toBe(pairs.length);
  });
});

describe("money_muling_10k_dataset.csv", () => {
  const file = "money_muling_10k_dataset.csv";

  it("reports all 20 planted 4-hop cycles as cycle rings", () => {
    const cycleRings = run(file).analysis.fraud_rings.filter((r) => r.pattern_type === "cycle");
    expect(cycleRings).toHaveLength(20);
    for (const ring of cycleRings) {
      expect(ring.member_accounts).toHaveLength(4);
      const group = ring.member_accounts[0]!.replace(/_\d+$/, "");
      expect(group).toMatch(/^ACC_CYCLE_\d+$/);
      expect(ring.member_accounts.every((m) => m.startsWith(`${group}_`))).toBe(true);
    }
  });

  it("tags cycle accounts with cycle_length_4 and not layered_shell", () => {
    const cycleAccounts = run(file).analysis.suspicious_accounts.filter((a) => a.account_id.startsWith("ACC_CYCLE_"));
    expect(cycleAccounts).toHaveLength(80);
    for (const acc of cycleAccounts) {
      expect(acc.detected_patterns).toContain("cycle_length_4");
      expect(acc.detected_patterns).not.toContain("layered_shell");
    }
  });

  it("still reports the 20 planted layering chains", () => {
    const layered = run(file).analysis.fraud_rings.filter((r) => r.pattern_type === "layered_shell");
    expect(layered).toHaveLength(20);
    expect(layered.every((r) => r.member_accounts.every((m) => m.startsWith("ACC_LAYER_")))).toBe(true);
  });

  it("keeps decoy merchants and payroll flagged but below the smurfing hubs", () => {
    const accounts = run(file).analysis.suspicious_accounts;
    const scoreOf = (prefix: string) => [
      ...new Set(accounts.filter((a) => a.account_id.startsWith(prefix)).map((a) => a.suspicion_score)),
    ];
    expect(accounts.filter((a) => /^ACC_(MERCHANT|PAYROLL)_/.test(a.account_id))).toHaveLength(30);
    expect(scoreOf("ACC_MERCHANT_")).toEqual([40]);
    expect(scoreOf("ACC_PAYROLL_")).toEqual([40]);
    expect(scoreOf("ACC_HUB_")).toEqual([60]);
    expect(accounts[0]!.account_id).toMatch(/^ACC_HUB_/);
  });

  it("ranks the decoy merchant and payroll rings last", () => {
    const rings = run(file).analysis.fraud_rings;
    const decoyRings = rings.filter((r) => /^ACC_(MERCHANT|PAYROLL)_/.test(r.member_accounts[0]!));
    expect(decoyRings).toHaveLength(30);
    expect(new Set(decoyRings.map((r) => r.risk_score))).toEqual(new Set([55]));
    expect(rings.slice(-30)).toEqual(decoyRings);
  });
});

describe("aml_test_dataset.csv", () => {
  it("reports the planted 3, 4 and 5-hop cycles as cycle rings", () => {
    const cycleRings = run("aml_test_dataset.csv").analysis.fraud_rings.filter((r) => r.pattern_type === "cycle");
    expect(cycleRings.map((r) => r.member_accounts.join(",")).sort()).toEqual([
      "CYCLE3_A,CYCLE3_B,CYCLE3_C",
      "CYCLE4_A,CYCLE4_B,CYCLE4_C,CYCLE4_D",
      "CYCLE5_A,CYCLE5_B,CYCLE5_C,CYCLE5_D,CYCLE5_E",
    ]);
  });
});

describe("money-mulling.csv (bundled sample)", () => {
  it("finds the three documented 3-hop cycles", () => {
    const cycleRings = run("money-mulling.csv").analysis.fraud_rings.filter((r) => r.pattern_type === "cycle");
    expect(cycleRings.map((r) => r.member_accounts.join(",")).sort()).toEqual([
      "ACC_00123,ACC_00456,ACC_00789",
      "ACC_00234,ACC_00567,ACC_00890",
      "ACC_00345,ACC_00678,ACC_00901",
    ]);
  });

  it("still flags MERCHANT_01 and SMURF_01 at lower scores", () => {
    const scores = Object.fromEntries(
      run("money-mulling.csv").analysis.suspicious_accounts.map((a) => [a.account_id, a.suspicion_score]),
    );
    expect(scores.MERCHANT_01).toBe(30);
    expect(scores.SMURF_01).toBe(20);
  });

  it("matches the copy served from public/", () => {
    const norm = (s: string) => s.replace(/\r\n/g, "\n").trimEnd();
    expect(norm(fs.readFileSync(path.join(__dirname, "..", "public", "sample-transactions.csv"), "utf8"))).toBe(
      norm(fs.readFileSync(path.join(__dirname, "..", "datasets", "money-mulling.csv"), "utf8")),
    );
  });
});
