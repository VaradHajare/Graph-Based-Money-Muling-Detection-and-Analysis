import { buildGraph } from "@/lib/graphBuilder";
import type { GraphData, Transaction } from "@/types";

let counter = 0;

/** Builds a transaction. `at` is hours after 2025-01-01T00:00:00Z. */
export function tx(from: string, to: string, amount: number, at: number): Transaction {
  counter += 1;
  return {
    transactionId: `T${counter}`,
    senderId: from,
    receiverId: to,
    amount,
    timestamp: new Date(Date.UTC(2025, 0, 1) + at * 3_600_000),
  };
}

export function graphOf(transactions: Transaction[]): GraphData {
  return buildGraph(transactions);
}

/** n distinct senders each sending once to `to`, one per hour starting at `startHour`. */
export function fanIn(to: string, n: number, startHour = 0, prefix = "FEEDER"): Transaction[] {
  return Array.from({ length: n }, (_, i) => tx(`${prefix}_${i}`, to, 500, startHour + i));
}

/** `from` sending once to each of n distinct receivers, one per hour starting at `startHour`. */
export function fanOut(from: string, n: number, startHour = 0, prefix = "RECV"): Transaction[] {
  return Array.from({ length: n }, (_, i) => tx(from, `${prefix}_${i}`, 500, startHour + i));
}
