# Graph-Based Money Muling Detection and Analysis

---

## 1. Overview

**Graph-Based Money Muling Detection and Analysis** is a full-stack financial intelligence web application that detects, scores, and visualizes suspicious money movement patterns — including mule cycles, smurfing, and layered shell networks — from raw transaction CSV data.

The system constructs a directed transaction graph server-side, runs specialized detection algorithms, scores each account on a 0–100 suspicion scale, groups flagged accounts into fraud rings, and renders an interactive canvas-based visualization for analysts. Every score comes with a rule-by-rule breakdown. Optional AI layers (Groq and Gemini) turn the findings into an investigative report and plain-language explanations.

**Core design goals:**

- High-precision detection of laundering-like structures with no black-box classification
- Evidence-based, deterministic scoring that is fully explainable
- Efficient server-side graph analysis with temporal and amount constraints
- Analyst-friendly interactive UI with graph exploration, account drill-down, ring summaries, and AI reporting

---

## 2. Tech Stack

| Layer | Technology |
|---|---|
| Framework | Next.js 16 (App Router + Pages API) |
| Language | TypeScript |
| Styling | Tailwind CSS v4 |
| Graph Visualization | Custom HTML5 Canvas renderer and force layout (no graph library) |
| CSV Parsing | PapaParse |
| AI Report | Groq API — `openai/gpt-oss-120b` by default (`GROQ_MODEL`) |
| AI Account Explanations | Google Gemini — `gemini-flash-latest` by default (`GEMINI_MODEL`) |
| Markdown Rendering | react-markdown |
| Tests | Vitest |
| Deployment | Vercel |

---

## 3. System Architecture

The system is organized as a **modular, server-side pipeline** (`lib/pipeline.ts`) where each stage transforms the data and passes it to the next. The API route `pages/api/analyze.ts` is a thin wrapper around it.

### 3.1 Pipeline Overview

1. **CSV Upload & Validation** (`lib/csvParser.ts`)
   - User uploads a transaction CSV (up to 10 MB), or downloads the bundled sample dataset
   - Required columns, in this order: `transaction_id, sender_id, receiver_id, amount, timestamp` (header names are matched case-insensitively; a UTF-8 BOM and CRLF line endings are fine)
   - Supported timestamp formats: `YYYY-MM-DD HH:MM:SS`, `YYYY-MM-DD HH:MM`, `DD-MM-YYYY HH:MM:SS`, `DD-MM-YYYY HH:MM`, and ISO 8601 (`2025-01-01T10:00:00`, optional fractional seconds and `Z` or `±HH:MM` offset). Timestamps without an offset are read as UTC
   - Impossible dates (month 13, 30 February, hour 24…) and non-numeric amounts are rejected with the offending row number

2. **Graph Builder** (`lib/graphBuilder.ts`)
   - Constructs a directed temporal graph from parsed transactions
   - Computes adjacency maps, in/out transaction counts, amounts received and sent, timestamps, and per-account time series

3. **Pattern Detection** (three detectors, run in sequence)
   - **Cycle Detection** (`lib/sccDetection.ts`) — 3–5 hop mule cycles
   - **Smurfing Detection** (`lib/smurfingDetection.ts`) — fan-in / fan-out burst patterns
   - **Layered Shell Detection** (`lib/layeredDetection.ts`) — multi-hop relay chains through low-activity accounts. Chains that only run around a detected cycle are left to the cycle detector

4. **Ring Aggregation** (`lib/ringBuilder.ts`)
   - Merges all detected structures into fraud rings
   - Deduplicates rings by `(pattern_type, member_accounts)`
   - Resolves multi-ring account membership deterministically (highest risk wins; ties broken by pattern priority cycle > layered shell > smurfing, then member list)
   - Assigns sequential `RING_001…` IDs sorted by risk score descending

5. **Suspicion Scoring** (`lib/scoring.ts`)
   - Computes a 0–100 score per account from cycle length, smurfing intensity, shell membership, and high-velocity signals, plus a co-occurrence bonus and mitigations (see 4.2)
   - Records which rules added or removed points, so every score can be explained

6. **Output Builder** (`lib/jsonBuilder.ts`, `lib/explainerContext.ts`)
   - Assembles the final `AnalysisResult` with suspicious accounts, fraud rings, and summary statistics
   - Adds graph nodes and edges, per-account timestamps, per-stage timings, and a score breakdown for every flagged account

7. **AI Layers** (optional)
   - `pages/api/insights.ts` sends ring and account data to Groq and returns a structured 5-section AML investigative report
   - `pages/api/explain.ts` sends one account's metrics and score breakdown to Gemini and returns a grounded explanation of that score

8. **Interactive Visualization** (`components/GraphView.tsx`, `components/graph/`)
   - Custom force-directed canvas renderer — no third-party graph library
   - Draws only while something changes, so an idle graph uses no CPU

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
- Node degree cap ≤ 100 distinct counterparties (excludes high-traffic hubs)
- Canonicalization and subsumption suppression to eliminate duplicates

**Pipeline stages:**
- Stage 1: Fast-path triangle detection (3-cycles) via exhaustive enumeration
- Stage 2: Bounded temporal DFS for 4–5 cycles with lookahead pruning at penultimate depth
- Stage 3: Merge, canonicalize, suppress subsumed cycles, sort by decay

**Risk scoring:**
```
base = 95 (3-hop) | 90 (4-hop) | 85 (5-hop)
decayBonus = (1 - cumulativeDecay) × 20
risk = min(100, base + decayBonus)
```

An account keeps its `cycle_length_N` pattern even if ring aggregation places it in a different, higher-risk ring.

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

When every member of the ring has one-way money flow and no cycle or layered chain (the same test as the one-way flow rule in 4.2), the ring loses 40 points, so rings around merchants and payroll accounts sort to the bottom of the ring table.

#### Layered Shell Network Detection
Identifies paths `A → B → C → D` (depth 3) where the **two intermediate nodes** each have ≤ 3 total transactions — characteristic of disposable relay accounts used to obscure fund origins.

- Depth-first search from every account, only extending paths through shell accounts
- Requires ≥ 2 consecutive shell intermediates
- All nodes in a qualifying path are flagged
- A path made only of edges from a detected cycle is skipped: a closed loop of low-activity accounts is a cycle, not a layering chain

**Ring risk scoring:**
```
risk = min(100, 90 + min(8, (size − 2) × 2))
```

---

### 4.2 Suspicion Scoring

Each account in a fraud ring receives a **0–100 suspicion score**:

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
| One-way flow (see below) | −40 |
| Long activity span (> 6 months) | −20 |

For smurfing, the larger of the fan-in and fan-out tiers is used. Scores are clamped to 0–100, and accounts scoring above 0 are flagged. The rules and their points live in `SCORING_RULES` in `lib/scoring.ts`.

**One-way flow.** Fan-in or fan-out on its own looks the same for a smurfing account as for a busy merchant or a payroll account. The difference is usually where the money goes next: a mule passes it on, a merchant keeps it, a payroll account only pays out. When fan-in or fan-out is an account's only structural pattern (no cycle and no layered chain) and it passes on less than 10% of the money it receives, or receives less than 10% of what it sends, it loses 40 points. It stays flagged for review, just lower in the list. On `money_muling_10k_dataset.csv` this moves the 30 decoy merchants and payroll accounts from 80 to 40, below the planted smurfing hubs that do pass money on, and their rings from 95 to 55.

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

- **Force-directed layout** with repulsion, edge springs, and gravity. The layout cools and freezes, then the view fits itself to the graph
- **Focus view for large datasets** — above 400 accounts the graph opens on suspicious accounts and their direct counterparties, with a **Show all** toggle
- **Color encoding** by risk level (green → yellow → orange → red → dark navy); **size encoding** by score
- **Directed edges** with arrowheads (hidden when zoomed far out)
- **Scroll to zoom** toward the cursor, **drag to pan**, **+/−** buttons, and **⤢** to fit the graph
- **Drag individual nodes** to reposition; the layout reacts around them
- **Click a node** to open its details; the account and its direct links are emphasized and everything else is dimmed
- **Hover tooltip** with score, risk level, ring, transaction counts, amounts received and sent, and patterns
- Sharp rendering on high-DPI screens; repulsion uses a spatial grid so layout cost grows roughly linearly with node count

---

### 4.4 Account Explorer

- Every account as a clickable row, sorted by score (highest first)
- **Search** by account ID, **min score slider**, and **pattern filter**
- Live count (`X of N accounts`); long lists load 200 rows at a time
- Selecting an account opens it in the detail panel and centres it in the graph

---

### 4.5 Account Detail Panel

- Score, risk level, ring (click to highlight the ring) and detected patterns
- Incoming and outgoing transaction counts, amounts received and sent, active date range
- **Why this score** — each rule that added or removed points, and the total
- **Activity chart** — transactions in the trailing 72 hours over time, with the high-velocity threshold marked
- **Top counterparties** by amount, in both directions; click one to jump to it
- **Explain with AI** (flagged accounts) — a Gemini explanation grounded only in this account's metrics and score breakdown

---

### 4.6 Fraud Ring Summary Table

Tabular view of all detected rings, sorted by risk score descending. Click a ring to highlight its members in the graph; click an account chip to open it.

| Column | Description |
|---|---|
| Ring | Ring ID (RING_001, RING_002, …) |
| Pattern | Money Mule Cycle / Smurfing / Layered Shell |
| Risk Score | Numeric score with Severe / High / Moderate badge |
| Members | Count of accounts in the ring |
| Accounts | Individual account ID chips |

---

### 4.7 AI Investigative Report (Groq)

After analysis, analysts can click **Generate Report** to send all ring and account data to a Groq model (`openai/gpt-oss-120b` unless `GROQ_MODEL` says otherwise). The model returns a structured **5-section AML investigative report**:

1. **Executive Summary** — high-level threat overview
2. **Ring-by-Ring Analysis** — methodology, operational mechanics, critical nodes
3. **Network-Level Risk Assessment** — cross-ring relationships, sophistication, estimated exposure
4. **Priority Investigation Targets** — top 5 accounts with justification
5. **Recommended Next Steps** — accounts to freeze, records to subpoena, external databases to cross-reference

The report renders as formatted Markdown directly in the UI.

---

### 4.8 Exports

- **Download JSON** — the full `AnalysisResult`
- **Export Accounts CSV** — flagged accounts with score, patterns and ring

---

### 4.9 Sample Datasets

The **Sample Dataset** button in the header downloads `public/sample-transactions.csv` (a copy of `datasets/money-mulling.csv`, 278 transactions). It contains:

- Three 3-hop money mule cycles (`ACC_00123/456/789`, `ACC_00234/567/890`, `ACC_00345/678/901`)
- A smurfing fan-in pattern: 12 feeders → `SMURF_01` within 6 hours
- A high-velocity merchant pattern: 20 unique senders → `MERCHANT_01` within 20 hours
- Background transactions between generic accounts

More datasets live in `datasets/`:

| File | Transactions | Contents |
|---|---|---|
| `sample-transactions.csv` | 27 | One cycle, one layering chain, fan-in and fan-out |
| `sample_transactions.csv` | 20 | Payroll and ordinary transfers (nothing should be flagged) |
| `money-mulling.csv` | 278 | The bundled sample described above |
| `aml_test_dataset.csv` | 5,046 | Planted 3, 4 and 5-hop cycles, a layering chain and a smurfing aggregator among background traffic |
| `money_muling_10k_dataset.csv` | 10,000 | 20 four-hop cycles, 20 layering chains, smurfing hubs, plus legitimate merchants and payroll as decoys |

---

## 5. Detection Accuracy Fixes

**Bug 1 — Hub mitigation incorrectly penalized ring members** (`lib/scoring.ts`)
The −40 hub mitigation (designed to reduce false positives for legitimate payment aggregators) was applied to accounts already confirmed as fraud ring members. Fix: mitigation now skipped when the account is in a ring. Because every fan-in account forms its own smurfing ring, the rule could then never fire, and merchants and payroll accounts topped the results. It has been replaced by the one-way flow mitigation (4.2), which looks at where the money goes instead.

**Bug 2 — Non-deterministic ring assignment for tied rings** (`lib/ringBuilder.ts`)
When two rings had equal risk scores and pattern priority, which ring an account ended up in depended on Map iteration order. Fix: rings are sorted by risk → pattern priority → member list before the assignment loop.

**Bug 3 — Cycles reported as layered shells** (`lib/layeredDetection.ts`, `lib/pipeline.ts`)
Cycle members usually have only two transactions each, so they also qualified as shells, and every rotation of the loop looked like a layering chain. The layered ring (risk 94) outranked a 4-hop cycle ring (≈ 91), took all its members, and the cycle ring disappeared. Cycle lengths were also read from the ring's member count after that reassignment, so the accounts lost their cycle pattern too. On `money_muling_10k_dataset.csv` none of the 20 planted cycles was reported as a cycle, and on `aml_test_dataset.csv` the planted 4 and 5-hop cycles were mislabeled the same way. Fix: chains made only of cycle edges are not counted as layering, and cycle lengths come straight from the cycle detector. Regression tests cover both datasets.

---

## 6. API Routes

| Route | Method | Description |
|---|---|---|
| `/api/analyze` | POST | Accepts `{ csv: string }` (request body up to 10 MB), runs the full detection pipeline, returns `AnalyzeApiResponse`. Invalid CSVs return 400 with a message naming the problem row |
| `/api/insights` | POST | Accepts `{ analysis: AnalysisResult }`, calls Groq, returns `{ insights: string, model: string }`. Needs `GROQ_API_KEY` (returns 503 without it) |
| `/api/explain` | POST | Accepts `{ context: NodeExplainerContext }` for one flagged account, calls Gemini, returns `{ explanation: string }`. Needs `GEMINI_API_KEY` (returns 503 without it) |

`AnalyzeApiResponse` contains:

- `analysis` — suspicious accounts, fraud rings and summary
- `graphNodes` — every account with score, patterns, ring, transaction counts and amounts
- `graphEdges` — one edge per sender → receiver pair with transaction count and total amount
- `nodeTimestamps` — each account's transaction times (ms, ascending)
- `timingBreakdown` — time spent in each pipeline stage
- `nodeExplainerContext` — metrics, score breakdown and observations for each flagged account

---

## 7. Project Structure

```
├── app/
│   ├── layout.tsx              # Root layout, page title
│   └── page.tsx                # Main page: state, explorer, detail panel, rings, AI report
├── components/
│   ├── GraphView.tsx           # Graph container: focus toggle, tooltip, controls, legend
│   ├── graph/
│   │   ├── GraphEngine.ts      # Canvas renderer, camera and pointer handling
│   │   └── layout.ts           # Force-directed layout step
│   ├── AccountDetail.tsx       # Selected account: breakdown, activity, counterparties, AI explanation
│   ├── TransactionGraph.tsx    # Rolling 72h activity chart
│   ├── RingTable.tsx           # Fraud ring summary table
│   ├── SummaryPanel.tsx        # Analysis summary stats
│   ├── Markdown.tsx            # Markdown rendering for AI output
│   └── UploadForm.tsx          # CSV drag-and-drop upload form
├── lib/
│   ├── pipeline.ts             # Runs the whole analysis (CSV → response)
│   ├── csvParser.ts            # CSV and timestamp validation
│   ├── graphBuilder.ts         # Directed graph construction
│   ├── sccDetection.ts         # Money mule cycle detection (3–5 hop)
│   ├── smurfingDetection.ts    # Fan-in / fan-out smurfing detection
│   ├── layeredDetection.ts     # Layered shell network detection
│   ├── ringBuilder.ts          # Ring aggregation and conflict resolution
│   ├── scoring.ts              # Account suspicion scoring and score breakdowns
│   ├── jsonBuilder.ts          # Final result assembly
│   ├── explainerContext.ts     # Per-account context for the detail panel and AI
│   ├── transactionTimeSeries.ts# Rolling 72h activity series
│   └── riskDisplay.ts          # Shared risk colors, labels and formatting
├── pages/api/
│   ├── analyze.ts              # Analysis API route
│   ├── insights.ts             # Groq investigative report
│   └── explain.ts              # Gemini per-account explanation
├── tests/                      # Vitest unit and end-to-end pipeline tests
├── datasets/                   # Test datasets (see 4.9)
├── public/
│   └── sample-transactions.csv # Bundled sample dataset
├── types/
│   └── index.ts                # Shared TypeScript types
└── .env.example                # API keys template (copy to .env.local)
```

---

## 8. Installation & Setup

### Prerequisites

- Node.js 20.9 or later
- npm

### Setup

```bash
git clone https://github.com/VaradHajare/Graph-Based-Money-Muling-Detection-and-Analysis.git
cd Graph-Based-Money-Muling-Detection-and-Analysis
npm install
```

Optionally, enable the AI features by copying `.env.example` to `.env.local` and adding your keys:

```env
GROQ_API_KEY=your_groq_api_key_here      # "Generate Report"
GEMINI_API_KEY=your_gemini_api_key_here  # "Explain with AI"
```

Groq and Google retire models every few months. If a button reports that a model no longer exists, set `GROQ_MODEL` or `GEMINI_MODEL` to a current model ID from the provider's model list. No code change is needed. On Vercel, add the same variables under Settings → Environment Variables for both Production and Preview, then redeploy.

Detection, scoring and the UI work without either key.

Start the development server:

```bash
npm run dev
```

Open in browser:

```
http://localhost:3000
```

### Checks

```bash
npm test            # unit and pipeline tests (Vitest)
npm run lint        # ESLint
npm run typecheck   # TypeScript
npm run build       # production build
```

GitHub Actions runs all four on every push to `master` and on pull requests (`.github/workflows/ci.yml`).

---

## 9. Usage

1. Open the app and download the **Sample Dataset** from the header, or prepare your own CSV with columns: `transaction_id, sender_id, receiver_id, amount, timestamp`
2. Drag and drop the CSV onto the upload zone, or click to browse
3. Click **Run Analysis** — the pipeline runs server-side
4. Explore the **interactive graph** — hover nodes for details, scroll to zoom, drag to pan, click a node to inspect it
5. Use the **Account Explorer** to search and filter accounts; the **detail panel** shows why each account was scored
6. Click a ring in the **Fraud Ring Summary** to highlight it in the graph
7. Click **Generate Report** for a Groq-powered AML investigative report, or **Explain with AI** on a flagged account

---

## 10. Known Limitations

- Detection is pattern-based and structural — it does not incorporate probabilistic models or ground-truth labels
- Fan-in and fan-out alone cannot tell a smurfing account from a legitimate merchant or payroll account. The one-way flow rule lowers accounts that only receive or only send, but it also lowers smurfs that collect money without moving it on yet (such as `SMURF_01` in the sample), and payroll funded by a single large deposit still looks like a relay
- Adaptive adversaries can attempt to evade fixed structural heuristics (e.g., slightly violating the 72-hour window)
- Uploads are limited to 10 MB (roughly 140,000 transactions). Large files take a few seconds to analyze and can approach serverless function time limits on some hosting plans
- Graphs with more than ~10,000 visible accounts lay out noticeably slower in the browser
- The system does not incorporate KYC data, device/IP/geo intelligence, or cross-platform identity resolution
- AI features require API keys and a live internet connection
