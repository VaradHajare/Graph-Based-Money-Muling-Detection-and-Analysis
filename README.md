# Graph-Based Money Muling Detection and Analysis

---

## 1. Overview

**Graph-Based Money Muling Detection and Analysis** is a full-stack financial intelligence web application that detects, scores, and visualizes suspicious money movement patterns — including mule cycles, smurfing, and layered shell networks — from raw transaction CSV data.

The system constructs a directed transaction graph server-side, runs specialized detection algorithms, scores each account on a 0–100 suspicion scale, groups flagged accounts into fraud rings, and renders an interactive canvas-based visualization for analysts. A Groq-powered AI layer then synthesizes all findings into a structured investigative report.

**Core design goals:**

- High-precision detection of laundering-like structures with no black-box classification
- Evidence-based, deterministic scoring that is fully explainable
- Efficient server-side graph analysis with temporal and amount constraints
- Analyst-friendly interactive UI with graph exploration, ring summaries, and AI reporting

---

## 2. Tech Stack

| Layer | Technology |
|---|---|
| Framework | Next.js 16 (App Router + Pages API) |
| Language | TypeScript |
| Styling | Tailwind CSS v4 |
| Graph Visualization | Custom HTML5 Canvas renderer (WebGL-free) |
| CSV Parsing | PapaParse |
| AI Insights | Groq API — `llama-3.3-70b-versatile` |
| Markdown Rendering | react-markdown |
| Deployment | Vercel |

---

## 3. System Architecture

The system is organized as a **modular, server-side pipeline** where each stage transforms the data and passes it to the next.

### 3.1 Pipeline Overview

1. **CSV Upload & Validation**
   - User uploads a transaction CSV (or downloads the bundled sample dataset)
   - Server validates schema: `transaction_id, sender_id, receiver_id, amount, timestamp`
   - Supports four timestamp formats (`YYYY-MM-DD HH:MM:SS`, `YYYY-MM-DD HH:MM`, `DD-MM-YYYY HH:MM:SS`, `DD-MM-YYYY HH:MM`)

2. **Graph Builder** (`lib/graphBuilder.ts`)
   - Constructs a directed temporal graph from parsed transactions
   - Computes adjacency maps, in/out degree, per-account transaction counts, timestamps, and time-series data

3. **Pattern Detection** (three independent detectors run in parallel)
   - **Cycle Detection** (`lib/sccDetection.ts`) — 3–5 hop mule cycles
   - **Smurfing Detection** (`lib/smurfingDetection.ts`) — fan-in / fan-out burst patterns
   - **Layered Shell Detection** (`lib/layeredDetection.ts`) — multi-hop relay chains

4. **Ring Aggregation** (`lib/ringBuilder.ts`)
   - Merges all detected structures into fraud rings
   - Deduplicates rings by `(pattern_type, member_accounts)`
   - Resolves multi-ring account membership deterministically (highest risk wins; ties broken by pattern priority then member list)
   - Assigns sequential `RING_001…` IDs sorted by risk score descending

5. **Suspicion Scoring** (`lib/scoring.ts`)
   - Computes a 0–100 score per account from cycle length, smurfing intensity, shell membership, and high-velocity signals
   - Applies a multi-pattern co-occurrence bonus (+20)
   - Applies hub mitigation (−40) only for unconfirmed accounts with in-degree > 50 and out-degree ≤ 5 (ring members are exempt)
   - Applies long-span mitigation (−20) for accounts active > 6 months

6. **Output Builder** (`lib/jsonBuilder.ts`)
   - Assembles the final `AnalysisResult` with suspicious accounts, fraud rings, and summary statistics

7. **AI Insights** (`pages/api/insights.ts`)
   - On demand, sends ring and account data to Groq (`llama-3.3-70b-versatile`)
   - Receives a structured 5-section AML investigative report
   - Rendered as formatted Markdown in the UI

8. **Interactive Visualization** (`components/GraphView.tsx`)
   - Custom force-directed canvas renderer — no third-party graph library
   - Nodes colored and sized by risk level; directed edges with arrowheads
   - Drag-to-pan, scroll-to-zoom, +/− zoom buttons with reset, drag-to-reposition nodes
   - Hover tooltip showing score, risk level, ring, and detected patterns

---

## 4. Features

### 4.1 Fraud Detection

#### Money Mule Cycle Detection
Identifies directed cycles of length **3, 4, or 5** where money flows in a loop with controlled decay, indicating deliberate circular laundering.

**Constraints enforced per cycle:**
- Strict temporal forward ordering (each edge timestamp > previous)
- Per-hop amount within `[prev × 0.82, prev × 1.05]`
- Cumulative decay (final ÷ first amount) within `[0.65, 1.05]`
- Total cycle duration ≤ 48 hours
- Node degree cap ≤ 100 (excludes high-traffic hubs)
- Canonicalization and subsumption suppression to eliminate duplicates

**Pipeline stages:**
- Stage 1: Fast-path triangle detection (3-cycles) via exhaustive enumeration
- Stage 2: Bounded temporal DFS for 4–5 cycles with lookahead pruning at penultimate depth
- Stage 3: Merge, canonicalize, suppress subsumed cycles, sort by decay

**Risk scoring:**
```
base = 95 (3-hop) | 90 (4-hop) | 85 (5-hop)
decayBonus = min(20, (1 - cumulativeDecay) × 20)
risk = min(100, base + decayBonus)
```

#### Smurfing Detection (Fan-In / Fan-Out)
Detects accounts that receive from or send to an unusually large number of **unique counterparties** within any 72-hour sliding window.

- Threshold: ≥ 10 unique counterparties in 72 hours
- Tracked separately for inbound (`smurfing_in`) and outbound (`smurfing_out`)
- Two-pointer sliding window — O(T) per account

**Ring risk scoring:**
```
intensity = max(maxInboundCount, maxOutboundCount)
risk = min(100, 85 + min(10, intensity / 2) + min(5, (size − 1) × 1.5))
```

#### Layered Shell Network Detection
Identifies paths `A → B → C → D` (depth 3) where the **two intermediate nodes** each have ≤ 3 total transactions — characteristic of disposable relay accounts used to obscure fund origins.

- BFS from every node up to `MAX_DEPTH = 3`
- Requires ≥ 2 consecutive shell intermediates
- All nodes in a qualifying path are flagged

**Ring risk scoring:**
```
risk = min(100, 90 + min(8, (size − 2) × 2))
```

---

### 4.2 Suspicion Scoring

Each flagged account receives a **0–100 suspicion score**:

| Signal | Points |
|---|---|
| 3-hop cycle membership | +45 |
| 4-hop cycle membership | +40 |
| 5-hop cycle membership | +35 |
| Smurfing (10–19 counterparties) | +25 |
| Smurfing (20–29 counterparties) | +35 |
| Smurfing (≥ 30 counterparties) | +45 |
| Layered shell membership | +40 |
| High velocity (> 8 tx in 72h) | +15 |
| Multi-pattern co-occurrence (≥ 2 patterns) | +20 |
| Hub mitigation (in-degree > 50, out ≤ 5, unconfirmed only) | −40 |
| Long activity span (> 6 months) | −20 |

**Risk classification:**

| Score | Level |
|---|---|
| 80–100 | Severe |
| 60–79 | High |
| 40–59 | Moderate |
| 20–39 | Low |
| 0–19 | Normal / Very Low |

---

### 4.3 Interactive Graph Visualization

- **Force-directed layout** with repulsion, edge attraction, and gravity — simulation cools over time and freezes
- **Color encoding** by risk level (green → yellow → orange → red → dark navy)
- **Size encoding** — higher-risk nodes are larger
- **Directed edges** with filled arrowheads at target node boundary
- **Drag to pan** the canvas; **scroll or +/− buttons** to zoom; **⊙** to reset view
- **Drag individual nodes** to reposition; simulation restarts so neighbours react
- **Hover tooltip** shows: account ID, suspicion score, risk level, ring ID, detected patterns
- **Subtle grid background** that moves with the camera
- **Risk legend** always visible in the top-right corner

---

### 4.4 Account Explorer

Replaces the original dropdown with a **scrollable, filterable account list**:

- Every account visible as a clickable row — no hidden menus
- Each row shows: account ID, ring membership, pattern badges, risk score badge
- **Min score slider** filters the list in real time
- **Pattern dropdown** filters by specific detected pattern
- **Account count** (`X of N accounts`) updates live
- Selected row is highlighted; clicking any row sets it as the active account

---

### 4.5 Fraud Ring Summary Table

Tabular view of all detected rings, sorted by risk score descending:

| Column | Description |
|---|---|
| Ring | Ring ID (RING_001, RING_002, …) |
| Pattern | Money Mule Cycle / Smurfing / Layered Shell |
| Risk Score | Numeric score with Severe / High / Moderate badge |
| Members | Count of accounts in the ring |
| Accounts | Individual account ID chips |

---

### 4.6 AI Investigative Report (Groq)

After analysis, analysts can click **Generate Report** to send all ring and account data to Groq's `llama-3.3-70b-versatile` model. The model returns a structured **5-section AML investigative report**:

1. **Executive Summary** — high-level threat overview
2. **Ring-by-Ring Analysis** — methodology, operational mechanics, critical nodes
3. **Network-Level Risk Assessment** — cross-ring relationships, sophistication, estimated exposure
4. **Priority Investigation Targets** — top 5 accounts with justification
5. **Recommended Next Steps** — accounts to freeze, records to subpoena, external databases to cross-reference

The report renders as formatted Markdown (headings, bullet lists, bold text, code spans) directly in the UI.

---

### 4.7 Sample Dataset

A bundled sample dataset (`money-mulling.csv`, 279 transactions) is available via the **Sample Dataset** download button in the header. It contains:

- Three 3-hop money mule cycles (`ACC_00123/456/789`, `ACC_00234/567/890`, `ACC_00345/678/901`)
- A smurfing fan-in pattern: 12 feeders → `SMURF_01` within 6 hours
- A high-velocity merchant pattern: 20 unique senders → `MERCHANT_01` within 20 hours
- 238 background transactions between generic accounts

---

## 5. Detection Accuracy Fixes

Two correctness bugs were identified and fixed during development:

**Bug 1 — Hub mitigation incorrectly penalized ring members** (`lib/scoring.ts`)
The −40 hub mitigation (designed to reduce false positives for legitimate payment aggregators) was applied to accounts already confirmed as fraud ring members. Fix: mitigation now skipped when `ctx.ringId` is set.

**Bug 2 — Non-deterministic ring assignment for tied rings** (`lib/ringBuilder.ts`)
When two rings had equal risk scores and pattern priority, which ring an account ended up in depended on Map iteration order. Fix: `deduped` array is sorted by risk → pattern priority → member list before the assignment loop.

---

## 6. API Routes

| Route | Method | Description |
|---|---|---|
| `/api/analyze` | POST | Accepts `{ csv: string }`, runs full detection pipeline, returns `AnalyzeApiResponse` |
| `/api/insights` | POST | Accepts `{ analysis: AnalysisResult }`, calls Groq, returns `{ insights: string }` |

---

## 7. Project Structure

```
├── app/
│   ├── layout.tsx          # Root layout, page title
│   └── page.tsx            # Main page — state, filters, all UI sections
├── components/
│   ├── GraphView.tsx       # Canvas-based force-directed graph renderer
│   ├── RingTable.tsx       # Fraud ring summary table
│   ├── SummaryPanel.tsx    # Analysis summary stats
│   └── UploadForm.tsx      # CSV drag-and-drop upload form
├── lib/
│   ├── graphBuilder.ts     # Directed graph construction
│   ├── sccDetection.ts     # Money mule cycle detection (3–5 hop)
│   ├── smurfingDetection.ts# Fan-in / fan-out smurfing detection
│   ├── layeredDetection.ts # Layered shell network detection
│   ├── ringBuilder.ts      # Ring aggregation and conflict resolution
│   ├── scoring.ts          # Account suspicion scoring
│   ├── jsonBuilder.ts      # Final result assembly
│   └── explainerContext.ts # Per-node context builder (for AI)
├── pages/api/
│   ├── analyze.ts          # Main analysis API route
│   └── insights.ts         # Groq AI insights API route
├── public/
│   └── sample-transactions.csv  # Bundled sample dataset
├── types/
│   └── index.ts            # All shared TypeScript types
└── .env.local              # GROQ_API_KEY (not committed)
```

---

## 8. Installation & Setup

### Prerequisites

- Node.js 18+
- npm

### Setup

```bash
git clone <repository-url>
cd Financial-Forencics-Engine-main
npm install
```

Create `.env.local` in the project root:

```env
GROQ_API_KEY=your_groq_api_key_here
```

Start the development server:

```bash
npm run dev
```

Open in browser:

```
http://localhost:3000
```

---

## 9. Usage

1. Open the app and download the **Sample Dataset** from the header, or prepare your own CSV with columns: `transaction_id, sender_id, receiver_id, amount, timestamp`
2. Drag and drop the CSV onto the upload zone, or click to browse
3. Click **Run Analysis** — the pipeline runs server-side in milliseconds
4. Explore the **interactive graph** — hover nodes for details, drag to pan, scroll or use +/− to zoom
5. Use the **Account Explorer** to filter by risk score or pattern and select individual accounts
6. Review the **Fraud Ring Summary** table for a structured view of all detected rings
7. Click **Generate Report** to get a Groq-powered AML investigative report

---

## 10. Known Limitations

- Detection is pattern-based and structural — it does not incorporate probabilistic models or ground-truth labels
- Adaptive adversaries can attempt to evade fixed structural heuristics (e.g., slightly violating the 72-hour window)
- Very large datasets (> 10,000 accounts) may increase server-side processing time
- The system does not incorporate KYC data, device/IP/geo intelligence, or cross-platform identity resolution
- AI insights require a valid Groq API key and a live internet connection

