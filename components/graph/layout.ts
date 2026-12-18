/** Force-directed layout step, kept free of DOM code so it can be unit tested. */

export type LayoutNode = {
  index: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  /** Number of edges touching this node (at least 1). */
  degree: number;
};

export type LayoutEdge<N extends LayoutNode> = { source: N; target: N };

/** Edge spring strength, divided by the smaller endpoint degree (as in d3-force) so hubs stay stable. */
const LINK_STRENGTH = 1;
/** Upper bound on how far a node moves in one tick, in world units. */
const MAX_SPEED = 80;
const GRAVITY = 0.012;
const DAMPING = 0.72;

/**
 * Advances the layout by one tick.
 * @param maxRadius Largest node radius, used to size the repulsion grid.
 * @param pinned A node being dragged, which keeps its position.
 */
export function layoutStep<N extends LayoutNode>(
  nodes: N[],
  edges: LayoutEdge<N>[],
  alpha: number,
  maxRadius: number,
  pinned: N | null = null,
): void {
  // Repulsion only acts between nodes closer than (ra + rb) * 4, so a uniform
  // grid keeps it close to linear instead of comparing every pair.
  const cellSize = Math.max(1, maxRadius * 8);
  const grid = new Map<string, N[]>();
  for (const n of nodes) {
    const key = `${Math.floor(n.x / cellSize)},${Math.floor(n.y / cellSize)}`;
    const bucket = grid.get(key);
    if (bucket) bucket.push(n);
    else grid.set(key, [n]);
  }
  for (const a of nodes) {
    const cx = Math.floor(a.x / cellSize);
    const cy = Math.floor(a.y / cellSize);
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) continue;
    for (let gx = cx - 1; gx <= cx + 1; gx += 1) {
      for (let gy = cy - 1; gy <= cy + 1; gy += 1) {
        const bucket = grid.get(`${gx},${gy}`);
        if (!bucket) continue;
        for (const b of bucket) {
          if (b.index <= a.index) continue;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist = Math.sqrt(dx * dx + dy * dy) || 0.01;
          const minDist = (a.radius + b.radius) * 4;
          if (dist >= minDist) continue;
          const force = ((minDist - dist) / dist) * alpha * 2;
          a.vx -= dx * force;
          a.vy -= dy * force;
          b.vx += dx * force;
          b.vy += dy * force;
        }
      }
    }
  }

  // Springs. Strength is divided by the smaller degree and the pull is split so
  // the busier endpoint moves less; without this a hub with dozens of edges
  // overshoots further every tick until the layout diverges.
  for (const { source: a, target: b } of edges) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.sqrt(dx * dx + dy * dy) || 0.01;
    const ideal = (a.radius + b.radius) * 5;
    const force = ((dist - ideal) / dist) * alpha * (LINK_STRENGTH / Math.min(a.degree, b.degree));
    const bias = a.degree / (a.degree + b.degree);
    a.vx += dx * force * (1 - bias);
    a.vy += dy * force * (1 - bias);
    b.vx -= dx * force * bias;
    b.vy -= dy * force * bias;
  }

  for (const n of nodes) {
    if (n === pinned) continue;
    n.vx = (n.vx - n.x * alpha * GRAVITY) * DAMPING;
    n.vy = (n.vy - n.y * alpha * GRAVITY) * DAMPING;
    const speed = Math.sqrt(n.vx * n.vx + n.vy * n.vy);
    if (speed > MAX_SPEED) {
      n.vx *= MAX_SPEED / speed;
      n.vy *= MAX_SPEED / speed;
    }
    n.x += n.vx;
    n.y += n.vy;
    if (!Number.isFinite(n.x) || !Number.isFinite(n.y)) {
      n.x = (Math.random() - 0.5) * 100;
      n.y = (Math.random() - 0.5) * 100;
      n.vx = 0;
      n.vy = 0;
    }
  }
}
