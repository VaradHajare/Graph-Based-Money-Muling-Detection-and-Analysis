import type { GraphEdgeInfo, GraphNodeInfo } from "@/types";
import { riskLevel, shortAccountLabel } from "@/lib/riskDisplay";
import { layoutStep } from "./layout";

/**
 * Canvas renderer and force-directed layout for the transaction graph.
 *
 * Kept outside React on purpose: the simulation mutates node positions every
 * frame, and the component only needs to feed it data and selection state.
 * Frames are only drawn while something changes (layout running, camera moving,
 * pointer interaction), so an idle graph costs nothing.
 */

type EngineNode = {
  id: string;
  index: number;
  info: GraphNodeInfo;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  /** Number of visible edges touching this node (at least 1). */
  degree: number;
  color: string;
  labelColor: string;
  label: string;
  /** Label truncated to fit inside the node; computed on first draw. */
  displayLabel: string | null;
};

type EngineEdge = { source: EngineNode; target: EngineNode; count: number };

type DragState =
  | { kind: "pan"; pointerId: number; startX: number; startY: number; camX: number; camY: number; moved: boolean }
  | { kind: "node"; pointerId: number; startX: number; startY: number; node: EngineNode; moved: boolean };

type CameraAnimation = {
  from: { x: number; y: number; scale: number };
  to: { x: number; y: number; scale: number };
  start: number;
  duration: number;
};

export type GraphEngineCallbacks = {
  /**
   * Called with the hovered account (or null), the pointer position and the
   * canvas size, all in CSS pixels.
   */
  onHover: (node: GraphNodeInfo | null, px: number, py: number, width: number, height: number) => void;
  /** Called when an account is clicked, or with null when the background is clicked. */
  onSelect: (id: string | null) => void;
};

const COOL = 0.975;
const MIN_ALPHA = 0.005;
const MIN_SCALE = 0.02;
const MAX_SCALE = 5;
const CLICK_TOLERANCE_PX = 4;
/** Above this many nodes, nodes are drawn smaller and without shadows. */
const LARGE_GRAPH_NODES = 300;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

export class GraphEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly callbacks: GraphEngineCallbacks;
  private readonly resizeObserver: ResizeObserver;

  private width = 0;
  private height = 0;
  private dpr = 1;

  private nodes: EngineNode[] = [];
  private nodeById = new Map<string, EngineNode>();
  private edges: EngineEdge[] = [];
  private maxRadius = 24;
  private largeGraph = false;
  /** Last known position of every account ever shown, so filtering keeps the layout stable. */
  private positions = new Map<string, { x: number; y: number }>();

  private camera = { x: 0, y: 0, scale: 1 };
  private cameraAnimation: CameraAnimation | null = null;
  private userMovedCamera = false;
  private fitWhenSettled = false;

  private alpha = 0;
  private frame = 0;
  private dirty = false;

  private selectedId: string | null = null;
  private selectedNeighbors = new Set<string>();
  private ringMembers: Set<string> | null = null;
  private hoverId: string | null = null;
  private drag: DragState | null = null;

  constructor(canvas: HTMLCanvasElement, callbacks: GraphEngineCallbacks) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context is not available.");
    this.canvas = canvas;
    this.ctx = ctx;
    this.callbacks = callbacks;

    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointermove", this.onPointerMove);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("pointercancel", this.onPointerUp);
    canvas.addEventListener("pointerleave", this.onPointerLeave);
    // Non-passive so the page does not scroll while zooming.
    canvas.addEventListener("wheel", this.onWheel, { passive: false });

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas.parentElement ?? canvas);
    this.resize();
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.resizeObserver.disconnect();
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("pointercancel", this.onPointerUp);
    this.canvas.removeEventListener("pointerleave", this.onPointerLeave);
    this.canvas.removeEventListener("wheel", this.onWheel);
  }

  // ── Data ──────────────────────────────────────────────────────────────────

  setData(nodes: GraphNodeInfo[], edges: GraphEdgeInfo[]): void {
    const sameSet =
      nodes.length === this.nodes.length && nodes.every((n) => this.nodeById.has(n.id));
    if (sameSet && edges.length === this.edges.length) return;

    for (const n of this.nodes) this.positions.set(n.id, { x: n.x, y: n.y });

    this.largeGraph = nodes.length > LARGE_GRAPH_NODES;
    const isFirstLayout = this.nodes.length === 0;

    const neighbors = new Map<string, string[]>();
    for (const e of edges) {
      if (!neighbors.has(e.source)) neighbors.set(e.source, []);
      if (!neighbors.has(e.target)) neighbors.set(e.target, []);
      neighbors.get(e.source)!.push(e.target);
      neighbors.get(e.target)!.push(e.source);
    }

    const radii = nodes.map((n) => this.radiusFor(n));
    const avgRadius = radii.reduce((s, r) => s + r, 0) / Math.max(1, radii.length);
    const spiralSpacing = avgRadius * 3.2;

    let newCount = 0;
    this.nodes = nodes.map((info, index) => {
      const radius = radii[index]!;
      let pos = this.positions.get(info.id);
      if (!pos) {
        newCount += 1;
        const anchor = (neighbors.get(info.id) ?? [])
          .map((id) => this.positions.get(id))
          .find((p) => p !== undefined);
        if (anchor && !isFirstLayout) {
          const angle = Math.random() * Math.PI * 2;
          pos = { x: anchor.x + Math.cos(angle) * radius * 4, y: anchor.y + Math.sin(angle) * radius * 4 };
        } else {
          // Phyllotaxis spiral: nodes arrive sorted by score, so the riskiest start in the middle.
          const angle = index * 2.399963;
          const r = spiralSpacing * Math.sqrt(index + 0.5);
          pos = { x: Math.cos(angle) * r, y: Math.sin(angle) * r };
        }
        this.positions.set(info.id, pos);
      }
      const level = riskLevel(info.suspicion_score);
      return {
        id: info.id,
        index,
        info,
        x: pos.x,
        y: pos.y,
        vx: 0,
        vy: 0,
        radius,
        degree: 1,
        color: level.color,
        labelColor: info.suspicion_score >= 40 ? "#ffffff" : "#111827",
        label: shortAccountLabel(info.id),
        displayLabel: null,
      };
    });
    this.nodeById = new Map(this.nodes.map((n) => [n.id, n]));
    this.maxRadius = Math.max(1, ...radii);

    this.edges = [];
    for (const e of edges) {
      const source = this.nodeById.get(e.source);
      const target = this.nodeById.get(e.target);
      if (source && target && source !== target) this.edges.push({ source, target, count: e.count });
    }
    const degree = new Map<EngineNode, number>();
    for (const { source, target } of this.edges) {
      degree.set(source, (degree.get(source) ?? 0) + 1);
      degree.set(target, (degree.get(target) ?? 0) + 1);
    }
    for (const n of this.nodes) n.degree = Math.max(1, degree.get(n) ?? 0);

    this.updateSelectedNeighbors();

    if (newCount > 0) {
      this.alpha = isFirstLayout || newCount > nodes.length / 3 ? 1 : 0.35;
      if (isFirstLayout) this.fitToView(false);
      this.fitWhenSettled = !this.userMovedCamera;
    }
    this.requestRender();
  }

  setSelection(selectedId: string | null, ringMembers: Set<string> | null): void {
    this.selectedId = selectedId;
    this.ringMembers = ringMembers && ringMembers.size > 0 ? ringMembers : null;
    this.updateSelectedNeighbors();
    this.requestRender();
  }

  /** Smoothly centres the camera on an account, zooming in if the view is very far out. */
  focusOn(id: string): void {
    const node = this.nodeById.get(id);
    if (!node) return;
    const scale = Math.max(this.camera.scale, clamp(28 / node.radius, 0.6, 1.5));
    this.userMovedCamera = true;
    this.animateCamera({ x: -node.x * scale, y: -node.y * scale, scale });
  }

  /** Fits the given accounts (or every account) into view. */
  fitToView(animate = true, ids?: Iterable<string>): void {
    const targets = ids
      ? [...ids].map((id) => this.nodeById.get(id)).filter((n): n is EngineNode => n !== undefined)
      : this.nodes;
    if (targets.length === 0 || this.width === 0 || this.height === 0) return;

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of targets) {
      minX = Math.min(minX, n.x - n.radius);
      minY = Math.min(minY, n.y - n.radius);
      maxX = Math.max(maxX, n.x + n.radius);
      maxY = Math.max(maxY, n.y + n.radius);
    }
    const padding = 48;
    const scale = clamp(
      Math.min((this.width - padding * 2) / (maxX - minX || 1), (this.height - padding * 2) / (maxY - minY || 1)),
      MIN_SCALE,
      ids ? 1.5 : 1.2,
    );
    const target = { x: -((minX + maxX) / 2) * scale, y: -((minY + maxY) / 2) * scale, scale };
    if (ids) this.userMovedCamera = true;
    if (animate) {
      this.animateCamera(target);
    } else {
      this.camera = target;
      this.requestRender();
    }
  }

  resetView(): void {
    this.userMovedCamera = false;
    this.fitToView(true);
  }

  zoomBy(factor: number): void {
    this.zoomAround(this.width / 2, this.height / 2, factor);
  }

  // ── Layout ────────────────────────────────────────────────────────────────

  private radiusFor(n: GraphNodeInfo): number {
    const score = n.suspicion_score;
    if (this.largeGraph) {
      if (score <= 0) return 7;
      return score >= 60 ? 18 : score >= 40 ? 15 : 12;
    }
    return score >= 60 ? 36 : score >= 40 ? 30 : 24;
  }

  private step(alpha: number): void {
    layoutStep(this.nodes, this.edges, alpha, this.maxRadius, this.drag?.kind === "node" ? this.drag.node : null);
  }

  // ── Rendering loop ────────────────────────────────────────────────────────

  private requestRender(): void {
    this.dirty = true;
    if (!this.frame) this.frame = requestAnimationFrame(this.tick);
  }

  private tick = (now: number): void => {
    this.frame = 0;
    let keepGoing = false;

    if (this.alpha > 0) {
      this.step(this.alpha);
      if (this.drag?.kind === "node") {
        this.alpha = Math.max(this.alpha, 0.1);
      } else {
        this.alpha *= COOL;
        if (this.alpha < MIN_ALPHA) {
          this.alpha = 0;
          if (this.fitWhenSettled && !this.userMovedCamera) this.fitToView(true);
          this.fitWhenSettled = false;
        }
      }
      keepGoing = true;
      this.dirty = true;
    }

    if (this.cameraAnimation) {
      const a = this.cameraAnimation;
      const t = clamp((now - a.start) / a.duration, 0, 1);
      const e = easeOutCubic(t);
      this.camera = {
        x: a.from.x + (a.to.x - a.from.x) * e,
        y: a.from.y + (a.to.y - a.from.y) * e,
        scale: a.from.scale + (a.to.scale - a.from.scale) * e,
      };
      if (t >= 1) this.cameraAnimation = null;
      else keepGoing = true;
      this.dirty = true;
    }

    if (this.dirty) {
      this.dirty = false;
      this.draw();
    }
    if (keepGoing && !this.frame) this.frame = requestAnimationFrame(this.tick);
  };

  private animateCamera(to: { x: number; y: number; scale: number }): void {
    this.cameraAnimation = { from: { ...this.camera }, to, start: performance.now(), duration: 450 };
    this.requestRender();
  }

  private resize(): void {
    const host = this.canvas.parentElement ?? this.canvas;
    this.width = host.clientWidth;
    this.height = host.clientHeight;
    this.dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
    this.requestRender();
  }

  private updateSelectedNeighbors(): void {
    this.selectedNeighbors = new Set();
    if (!this.selectedId) return;
    for (const e of this.edges) {
      if (e.source.id === this.selectedId) this.selectedNeighbors.add(e.target.id);
      if (e.target.id === this.selectedId) this.selectedNeighbors.add(e.source.id);
    }
  }

  private isEmphasized(id: string): boolean {
    if (this.selectedId && (id === this.selectedId || this.selectedNeighbors.has(id))) return true;
    if (this.ringMembers?.has(id)) return true;
    return false;
  }

  private draw(): void {
    const { ctx, width: W, height: H, dpr } = this;
    const { x: camX, y: camY, scale } = this.camera;
    const focusActive = this.selectedId !== null || this.ringMembers !== null;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    // Background grid that moves with the camera.
    const gridSize = 40 * scale;
    if (gridSize >= 8) {
      ctx.strokeStyle = "rgba(148,163,184,0.12)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      const offX = (((W / 2 + camX) % gridSize) + gridSize) % gridSize;
      const offY = (((H / 2 + camY) % gridSize) + gridSize) % gridSize;
      for (let gx = offX; gx < W; gx += gridSize) {
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, H);
      }
      for (let gy = offY; gy < H; gy += gridSize) {
        ctx.moveTo(0, gy);
        ctx.lineTo(W, gy);
      }
      ctx.stroke();
    }

    ctx.translate(W / 2 + camX, H / 2 + camY);
    ctx.scale(scale, scale);

    // Visible world rectangle, for culling.
    const margin = this.maxRadius * 2;
    const left = (-W / 2 - camX) / scale - margin;
    const right = (W / 2 - camX) / scale + margin;
    const top = (-H / 2 - camY) / scale - margin;
    const bottom = (H / 2 - camY) / scale + margin;
    const visible = (n: EngineNode) => n.x >= left && n.x <= right && n.y >= top && n.y <= bottom;

    // ── Edges (batched into one path per style) ───────────────────────────
    const lineWidth = Math.max(1.5, 0.8 / scale);
    const arrowLen = 12;
    const drawArrows = arrowLen * scale >= 3;
    const normal = new Path2D();
    const normalHeads = new Path2D();
    const strong = new Path2D();
    const strongHeads = new Path2D();

    for (const edge of this.edges) {
      const { source: src, target: tgt } = edge;
      if (
        Math.max(src.x, tgt.x) < left ||
        Math.min(src.x, tgt.x) > right ||
        Math.max(src.y, tgt.y) < top ||
        Math.min(src.y, tgt.y) > bottom
      ) {
        continue;
      }
      const dx = tgt.x - src.x;
      const dy = tgt.y - src.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < src.radius + tgt.radius) continue;
      const nx = dx / dist;
      const ny = dy / dist;

      const emphasized =
        focusActive &&
        ((this.selectedId !== null && (src.id === this.selectedId || tgt.id === this.selectedId)) ||
          (this.ringMembers !== null && this.ringMembers.has(src.id) && this.ringMembers.has(tgt.id)));
      const path = emphasized ? strong : normal;
      const heads = emphasized ? strongHeads : normalHeads;

      const startX = src.x + nx * src.radius;
      const startY = src.y + ny * src.radius;
      const tipX = tgt.x - nx * tgt.radius;
      const tipY = tgt.y - ny * tgt.radius;
      const baseX = tipX - nx * (drawArrows ? arrowLen : 0);
      const baseY = tipY - ny * (drawArrows ? arrowLen : 0);

      path.moveTo(startX, startY);
      path.lineTo(baseX, baseY);
      if (drawArrows) {
        const w = 5;
        heads.moveTo(tipX, tipY);
        heads.lineTo(baseX - ny * w, baseY + nx * w);
        heads.lineTo(baseX + ny * w, baseY - nx * w);
        heads.closePath();
      }
    }

    ctx.lineWidth = lineWidth;
    ctx.strokeStyle = "#64748b";
    ctx.fillStyle = "#64748b";
    ctx.globalAlpha = focusActive ? 0.12 : this.largeGraph ? 0.45 : 0.8;
    ctx.stroke(normal);
    ctx.fill(normalHeads);
    if (focusActive) {
      ctx.globalAlpha = 0.95;
      ctx.strokeStyle = "#1e293b";
      ctx.fillStyle = "#1e293b";
      ctx.lineWidth = lineWidth * 1.6;
      ctx.stroke(strong);
      ctx.fill(strongHeads);
    }
    ctx.globalAlpha = 1;

    // ── Nodes ─────────────────────────────────────────────────────────────
    const shadows = !this.largeGraph;
    const emphasizedNodes: EngineNode[] = [];
    for (const node of this.nodes) {
      if (!visible(node)) continue;
      if (focusActive && this.isEmphasized(node.id)) {
        emphasizedNodes.push(node);
        continue;
      }
      this.drawNode(node, focusActive ? 0.25 : 1, shadows && !focusActive);
    }
    // Draw emphasised nodes last so they sit on top.
    for (const node of emphasizedNodes) this.drawNode(node, 1, shadows);
  }

  private drawNode(node: EngineNode, alpha: number, shadow: boolean): void {
    const { ctx } = this;
    const scale = this.camera.scale;
    ctx.globalAlpha = alpha;

    if (shadow) {
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.22)";
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 3;
    }
    ctx.beginPath();
    ctx.arc(node.x, node.y, node.radius, 0, Math.PI * 2);
    ctx.fillStyle = node.color;
    ctx.fill();
    if (shadow) ctx.restore();

    ctx.lineWidth = Math.max(1.5, 1 / scale);
    ctx.strokeStyle = node.id === this.hoverId ? "rgba(15,23,42,0.75)" : "rgba(0,0,0,0.2)";
    ctx.stroke();

    if (this.ringMembers?.has(node.id)) {
      ctx.beginPath();
      ctx.arc(node.x, node.y, node.radius + 4 / scale, 0, Math.PI * 2);
      ctx.strokeStyle = "#7c3aed";
      ctx.lineWidth = 3 / scale;
      ctx.stroke();
    }
    if (node.id === this.selectedId) {
      ctx.beginPath();
      ctx.arc(node.x, node.y, node.radius + 7 / scale, 0, Math.PI * 2);
      ctx.strokeStyle = "#2563eb";
      ctx.lineWidth = 3.5 / scale;
      ctx.stroke();
    }

    // Label inside the node, only when it is large enough on screen to read.
    if (node.radius * scale >= 10) {
      const fontSize = Math.max(7, Math.min(11, node.radius * 0.48));
      ctx.font = `700 ${fontSize}px ui-monospace, 'Cascadia Code', monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = node.labelColor;
      if (node.displayLabel === null) node.displayLabel = this.fitLabel(node.label, node.radius * 1.75);
      ctx.fillText(node.displayLabel, node.x, node.y);
    }
    ctx.globalAlpha = 1;
  }

  private fitLabel(label: string, maxWidth: number): string {
    if (this.ctx.measureText(label).width <= maxWidth) return label;
    let lo = 0;
    let hi = label.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (this.ctx.measureText(`${label.slice(0, mid)}…`).width <= maxWidth) lo = mid;
      else hi = mid - 1;
    }
    return `${label.slice(0, lo)}…`;
  }

  // ── Pointer interaction ───────────────────────────────────────────────────

  private screenToWorld(px: number, py: number): { x: number; y: number } {
    const { x: camX, y: camY, scale } = this.camera;
    return { x: (px - this.width / 2 - camX) / scale, y: (py - this.height / 2 - camY) / scale };
  }

  private pointerPos(e: PointerEvent | WheelEvent): { px: number; py: number } {
    const rect = this.canvas.getBoundingClientRect();
    return { px: e.clientX - rect.left, py: e.clientY - rect.top };
  }

  private hitTest(px: number, py: number): EngineNode | null {
    const { x, y } = this.screenToWorld(px, py);
    const slack = 4 / this.camera.scale;
    for (let i = this.nodes.length - 1; i >= 0; i -= 1) {
      const n = this.nodes[i]!;
      const dx = n.x - x;
      const dy = n.y - y;
      const r = n.radius + slack;
      if (dx * dx + dy * dy <= r * r) return n;
    }
    return null;
  }

  private onPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    const { px, py } = this.pointerPos(e);
    const node = this.hitTest(px, py);
    this.canvas.setPointerCapture(e.pointerId);
    this.cameraAnimation = null;
    if (node) {
      this.drag = { kind: "node", pointerId: e.pointerId, startX: px, startY: py, node, moved: false };
    } else {
      this.drag = {
        kind: "pan",
        pointerId: e.pointerId,
        startX: px,
        startY: py,
        camX: this.camera.x,
        camY: this.camera.y,
        moved: false,
      };
      this.canvas.style.cursor = "grabbing";
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    const { px, py } = this.pointerPos(e);
    const drag = this.drag;

    if (drag && drag.pointerId === e.pointerId) {
      if (!drag.moved && Math.hypot(px - drag.startX, py - drag.startY) > CLICK_TOLERANCE_PX) {
        drag.moved = true;
        if (drag.kind === "node") this.alpha = Math.max(this.alpha, 0.3);
      }
      if (!drag.moved) return;
      if (drag.kind === "node") {
        const world = this.screenToWorld(px, py);
        drag.node.x = world.x;
        drag.node.y = world.y;
        drag.node.vx = 0;
        drag.node.vy = 0;
      } else {
        this.camera.x = drag.camX + (px - drag.startX);
        this.camera.y = drag.camY + (py - drag.startY);
        this.userMovedCamera = true;
      }
      this.requestRender();
      return;
    }

    const node = this.hitTest(px, py);
    const id = node?.id ?? null;
    if (id !== this.hoverId) {
      this.hoverId = id;
      this.canvas.style.cursor = node ? "pointer" : "grab";
      this.requestRender();
    }
    this.callbacks.onHover(node?.info ?? null, px, py, this.width, this.height);
  };

  private onPointerUp = (e: PointerEvent): void => {
    const drag = this.drag;
    if (!drag || drag.pointerId !== e.pointerId) return;
    this.drag = null;
    if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
    this.canvas.style.cursor = this.hoverId ? "pointer" : "grab";
    if (!drag.moved && e.type === "pointerup") {
      this.callbacks.onSelect(drag.kind === "node" ? drag.node.id : null);
    }
    this.requestRender();
  };

  private onPointerLeave = (): void => {
    if (this.hoverId !== null) {
      this.hoverId = null;
      this.requestRender();
    }
    this.callbacks.onHover(null, 0, 0, this.width, this.height);
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const { px, py } = this.pointerPos(e);
    const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    this.zoomAround(px, py, Math.exp(-clamp(delta, -100, 100) * 0.002));
  };

  private zoomAround(px: number, py: number, factor: number): void {
    const before = this.screenToWorld(px, py);
    const scale = clamp(this.camera.scale * factor, MIN_SCALE, MAX_SCALE);
    this.cameraAnimation = null;
    this.camera = {
      scale,
      x: px - this.width / 2 - before.x * scale,
      y: py - this.height / 2 - before.y * scale,
    };
    this.userMovedCamera = true;
    this.requestRender();
  }
}
