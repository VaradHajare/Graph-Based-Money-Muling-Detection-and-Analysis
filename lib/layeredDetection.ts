import type { GraphData } from "@/types";
import { edgeKey } from "./sccDetection";

/** Number of hops in a layering chain (A → B → C → D is 3 hops). */
const MAX_DEPTH = 3;
/** An account with at most this many transactions in total counts as a shell. */
const SHELL_MAX_TRANSACTIONS = 3;

export type LayeredDetectionOptions = {
  /**
   * Directed edges ("source|target") that belong to detected cycles.
   * A chain made only of cycle edges is part of a closed loop, which the cycle
   * detector already reports, so it is not counted as layering.
   */
  cycleEdges?: Set<string>;
};

/**
 * Finds layering chains: simple paths of MAX_DEPTH hops whose intermediate
 * accounts are all shells (≤ SHELL_MAX_TRANSACTIONS transactions in total).
 * Every account on a qualifying chain is returned.
 *
 * Paths are only extended through shell accounts, so the search never walks
 * past a busy account in the middle of a chain.
 */
export function detectLayeredShellAccounts(
  graph: GraphData,
  options: LayeredDetectionOptions = {},
): Set<string> {
  const layeredAccounts = new Set<string>();
  const { adjacencyOut, transactionCounts } = graph;
  const cycleEdges = options.cycleEdges;

  const isShell = (accountId: string) =>
    (transactionCounts.get(accountId) ?? 0) <= SHELL_MAX_TRANSACTIONS;

  const path: string[] = [];
  const onPath = new Set<string>();

  const isWithinCycles = (): boolean => {
    if (!cycleEdges || cycleEdges.size === 0) return false;
    for (let i = 0; i < path.length - 1; i += 1) {
      if (!cycleEdges.has(edgeKey(path[i]!, path[i + 1]!))) return false;
    }
    return true;
  };

  const extend = (node: string) => {
    path.push(node);
    onPath.add(node);

    const depth = path.length - 1;
    if (depth === MAX_DEPTH) {
      if (!isWithinCycles()) {
        for (const acc of path) layeredAccounts.add(acc);
      }
    } else {
      const nextIsIntermediate = depth + 1 < MAX_DEPTH;
      for (const next of adjacencyOut.get(node) ?? []) {
        if (onPath.has(next)) continue;
        if (nextIsIntermediate && !isShell(next)) continue;
        extend(next);
      }
    }

    onPath.delete(node);
    path.pop();
  };

  for (const start of adjacencyOut.keys()) {
    extend(start);
  }

  return layeredAccounts;
}
