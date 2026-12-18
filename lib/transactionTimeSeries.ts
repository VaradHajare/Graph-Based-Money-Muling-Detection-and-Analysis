/**
 * Rolling activity series for the account activity chart.
 *
 * Each point is the number of transactions in the 72 hours up to and including
 * its time, the same window the smurfing and high-velocity rules use.
 */

const HOUR_MS = 60 * 60 * 1000;
export const ACTIVITY_WINDOW_MS = 72 * HOUR_MS;

export type ActivityPoint = {
  /** Sample time (ms since epoch). */
  t: number;
  /** Transactions in the 72 hours ending at t. */
  count: number;
};

/**
 * Samples the rolling 72-hour transaction count from the first to the last
 * transaction, using whole-hour steps and at most `maxPoints` samples.
 */
export function rolling72hCounts(timestampsMs: number[], maxPoints = 300): ActivityPoint[] {
  if (timestampsMs.length === 0) return [];
  const sorted = [...timestampsMs].sort((a, b) => a - b);
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  const span = last - first;
  if (span === 0) return [{ t: first, count: sorted.length }];

  const step = Math.max(HOUR_MS, Math.ceil(span / Math.max(1, maxPoints - 1) / HOUR_MS) * HOUR_MS);
  const samples: number[] = [];
  for (let t = first; t < last; t += step) samples.push(t);
  samples.push(last);

  const points: ActivityPoint[] = [];
  let hi = 0; // count of timestamps <= t
  let lo = 0; // count of timestamps <= t - window
  for (const t of samples) {
    while (hi < sorted.length && sorted[hi]! <= t) hi += 1;
    while (lo < sorted.length && sorted[lo]! <= t - ACTIVITY_WINDOW_MS) lo += 1;
    points.push({ t, count: hi - lo });
  }
  return points;
}
