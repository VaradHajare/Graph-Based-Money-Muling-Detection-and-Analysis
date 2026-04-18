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

Write the report in professional AML analyst style. Be direct and specific — no filler text.`;
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<{ insights: string } | { error: string }>,
) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ error: "Method Not Allowed" });
    return;
  }

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    res.status(500).json({ error: "GROQ_API_KEY not configured." });
    return;
  }

  const { analysis } = (req.body ?? {}) as { analysis?: AnalysisResult };
  if (!analysis) {
    res.status(400).json({ error: "Missing analysis payload." });
    return;
  }

  try {
    const groq = new Groq({ apiKey });

    const completion = await groq.chat.completions.create({
      model: "llama-3.3-70b-versatile",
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
      max_tokens: 2500,
    });

    const insights = completion.choices[0]?.message?.content ?? "";
    res.status(200).json({ insights });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Groq API request failed.";
    res.status(500).json({ error: message });
  }
}
