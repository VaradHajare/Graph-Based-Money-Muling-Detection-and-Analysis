import type { NextApiRequest, NextApiResponse } from "next";
import Groq from "groq-sdk";
import type { AnalysisResult } from "@/types";

const PATTERN_LABELS: Record<string, string> = {
  cycle: "Money Mule Cycle",
  smurfing: "Smurfing",
  layered_shell: "Layered Shell",
  cycle_length_3: "3-hop Cycle",
  cycle_length_4: "4-hop Cycle",
  cycle_length_5: "5-hop Cycle",
  smurfing_in: "Smurfing In",
  smurfing_out: "Smurfing Out",
  high_velocity: "High Velocity",
};

function buildPrompt(analysis: AnalysisResult): string {
  const { summary, fraud_rings, suspicious_accounts } = analysis;

  const ringSummary = fraud_rings
    .map((r) => {
      const patternLabel = PATTERN_LABELS[r.pattern_type] ?? r.pattern_type;
      return `  - ${r.ring_id}: ${patternLabel}, Risk Score ${r.risk_score}/100, ${r.member_accounts.length} member(s): [${r.member_accounts.join(", ")}]`;
    })
    .join("\n");

  const topAccounts = suspicious_accounts
    .slice(0, 15)
    .map((a) => {
      const patterns = a.detected_patterns.map((p) => PATTERN_LABELS[p] ?? p).join(", ");
      return `  - ${a.account_id} (Ring: ${a.ring_id || "None"}) — Score: ${a.suspicion_score}/100 — Patterns: ${patterns || "None"}`;
    })
    .join("\n");

  return `You are a senior AML (Anti-Money Laundering) analyst at a financial intelligence unit. You have just received the output of an automated graph-based fraud detection system. Provide a detailed, structured investigative report.

## DETECTION SYSTEM OUTPUT

### Summary
- Total accounts analysed: ${summary.total_accounts_analyzed}
- Suspicious accounts flagged: ${summary.suspicious_accounts_flagged}
- Fraud rings detected: ${summary.fraud_rings_detected}
- Processing time: ${summary.processing_time_seconds}s

### Detected Fraud Rings
${ringSummary || "  None"}

### Top Suspicious Accounts (by score)
${topAccounts || "  None"}

---

## YOUR TASK

Write a comprehensive AML investigative report with the following sections. Be specific, reference the actual ring IDs and account IDs from the data above, and use precise financial crime terminology.

**1. Executive Summary** (3–4 sentences)
High-level overview of the threat landscape detected in this dataset.

**2. Ring-by-Ring Analysis**
For each detected fraud ring, explain: the likely criminal methodology, how the pattern works operationally, what the risk score indicates, and which accounts are the most critical nodes (entry points, intermediaries, exit points).

**3. Network-Level Risk Assessment**
Analyse cross-ring relationships, whether any accounts appear across multiple rings, the overall sophistication of the operation, and estimated financial exposure based on typical transaction values for these pattern types.

**4. Priority Investigation Targets**
List the top 5 accounts that investigators should focus on first, and explain why each is high-priority.

**5. Recommended Next Steps**
Concrete investigative actions: which accounts to freeze, what transaction records to subpoena, what external databases to cross-reference (OFAC, PEP lists, shell company registries), and what additional monitoring to put in place.

Write the report in professional AML analyst style. Be direct and specific — no filler text.

## FORMATTING RULES
- Use Markdown headings, lists and bold text. Do not use HTML tags.
- If you use a table, every row must have exactly the same number of cells as the header row, in the same order. Keep each cell to one short line; put longer explanations in the text below the table.
- For section 4, use a table with exactly these columns: | Rank | Account | Ring | Reason for Priority |`;
}

/** Used when GROQ_MODEL is not set. Groq retires models regularly; see console.groq.com/docs/deprecations. */
const DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b";

type InsightsResponse = { insights: string; model: string } | { error: string };

/** Turns a Groq API failure into a message that says what to fix. */
function describeGroqError(err: unknown, model: string): { status: number; error: string } {
  if (err instanceof Groq.APIError) {
    if (err.status === 401) {
      return { status: 502, error: "Groq rejected the API key. Check GROQ_API_KEY." };
    }
    if (err.status === 404) {
      return {
        status: 502,
        error: `Groq has no model "${model}" for this API key. It may have been retired. Set GROQ_MODEL to a model listed in your Groq console.`,
      };
    }
    if (err.status === 429) {
      return { status: 503, error: "Groq rate limit reached. Wait a minute and try again." };
    }
  }
  return { status: 502, error: err instanceof Error ? err.message : "Groq API request failed." };
}

export default async function handler(req: NextApiRequest, res: NextApiResponse<InsightsResponse>) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ error: "Method Not Allowed" });
    return;
  }

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    res.status(503).json({ error: "Report generation is not set up. Set GROQ_API_KEY on the server." });
    return;
  }

  const { analysis } = (req.body ?? {}) as { analysis?: AnalysisResult };
  if (!analysis) {
    res.status(400).json({ error: "Missing analysis payload." });
    return;
  }

  const model = process.env.GROQ_MODEL?.trim() || DEFAULT_GROQ_MODEL;
  // gpt-oss models think before answering and that counts toward the token limit,
  // so keep the thinking short and leave it out of the response.
  const reasoningOptions = model.startsWith("openai/gpt-oss")
    ? { reasoning_effort: "low" as const, include_reasoning: false }
    : {};

  try {
    const groq = new Groq({ apiKey });

    const completion = await groq.chat.completions.create({
      model,
      messages: [
        {
          role: "system",
          content:
            "You are a senior AML analyst. Write precise, professional investigative reports grounded strictly in the data provided. Do not hallucinate account IDs or ring details not present in the input.",
        },
        {
          role: "user",
          content: buildPrompt(analysis),
        },
      ],
      temperature: 0.2,
      max_completion_tokens: 6000,
      ...reasoningOptions,
    });

    const choice = completion.choices[0];
    const insights = choice?.message?.content?.trim() ?? "";
    if (!insights) {
      res.status(502).json({
        error:
          choice?.finish_reason === "length"
            ? "The model ran out of tokens before writing the report. Try again or set GROQ_MODEL to another model."
            : "Groq returned an empty report.",
      });
      return;
    }
    res.status(200).json({ insights, model: completion.model || model });
  } catch (err) {
    const { status, error } = describeGroqError(err, model);
    console.error("Groq insights request failed", err);
    res.status(status).json({ error });
  }
}
