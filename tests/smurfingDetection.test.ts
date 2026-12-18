import { describe, expect, it } from "vitest";
import { detectSmurfing } from "@/lib/smurfingDetection";
import { fanIn, fanOut, graphOf, tx } from "./helpers";

describe("detectSmurfing", () => {
  it("flags fan-in from 10 unique senders within 72 hours", () => {
    const { smurfingInCounts, smurfingOutCounts } = detectSmurfing(graphOf(fanIn("HUB", 10)));
    expect(smurfingInCounts.get("HUB")).toBe(10);
    expect(smurfingOutCounts.has("HUB")).toBe(false);
  });

  it("does not flag 9 unique senders", () => {
    expect(detectSmurfing(graphOf(fanIn("HUB", 9))).smurfingInCounts.has("HUB")).toBe(false);
  });

  it("counts a repeated sender once", () => {
    // 9 feeders plus one sender that pays 12 times: 10 unique senders, not 21.
    const repeats = Array.from({ length: 12 }, (_, i) => tx("SAME", "HUB", 100, i));
    expect(detectSmurfing(graphOf([...fanIn("HUB", 9), ...repeats])).smurfingInCounts.get("HUB")).toBe(10);
  });

  it("only counts senders inside the same 72 hour window", () => {
    // 6 senders, then 6 more starting 100 hours later: never 10 in one window.
    const txs = [...fanIn("HUB", 6, 0, "EARLY"), ...fanIn("HUB", 6, 100, "LATE")];
    expect(detectSmurfing(graphOf(txs)).smurfingInCounts.has("HUB")).toBe(false);
  });

  it("flags fan-out to unique receivers", () => {
    expect(detectSmurfing(graphOf(fanOut("SRC", 25))).smurfingOutCounts.get("SRC")).toBe(25);
  });
});
