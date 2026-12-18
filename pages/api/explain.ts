import type { NextApiRequest, NextApiResponse } from "next";
import type { NodeExplainerContext } from "@/types";
import { GoogleGenerativeAI, GoogleGenerativeAIFetchError } from "@google/generative-ai";
import { SCORING_RULES_TEXT } from "@/lib/scoring";

/**
 * Used when GEMINI_MODEL is not set. This alias always points at Google's newest
 * Flash model, so it keeps working when a dated model is retired.
 */
const DEFAULT_GEMINI_MODEL = "gemini-flash-latest";

const SYSTEM_INSTRUCTION = `You are an explainer for a transaction risk analysis system. Your role is only to explain. You must NOT compute scores, infer missing data, or generalize beyond the provided inputs. Use only the metrics, thresholds, decision, and observations given. Every claim must trace back to the provided data. Be structured, factual, and precise. No marketing tone, no speculation, no filler.`;

function buildPrompt(ctx: NodeExplainerContext): string {
  const parts = [
    "## metrics",
    JSON.stringify(ctx.metrics, null, 2),
    "",
    "## score breakdown (rules that added or removed points, in order)",
    ctx.scoreBreakdown.length
      ? ctx.scoreBreakdown.map((c) => `${c.points > 0 ? "+" : ""}${c.points}  ${c.rule}`).join("\n")
      : "None.",
    "",
    "## scoring rules (for reference only)",
    JSON.stringify(SCORING_RULES_TEXT, null, 2),
    "",
    "## decision",
    JSON.stringify(ctx.decision, null, 2),
    "",
    "## observations (from the pipeline)",
    ctx.observations.length ? ctx.observations.join("\n") : "None.",
    "",
    "## instructions",
    "Explain only this node's risk score. Cover: (1) what the key metrics are, (2) what patterns were observed (e.g. spikes, consistency, anomalies), (3) why these patterns increased or decreased the risk score, (4) why the node was or was not flagged. Use only the data above. Do not infer, guess, or hallucinate.",
  ];
  return parts.join("\n");
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<{ explanation?: string; error?: string }>,
): Promise<void> {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ error: "Method Not Allowed" });
    return;
  }

  const modelName = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;

  try {
    const body = req.body as { context?: NodeExplainerContext };
    const context = body?.context;

    if (
      !context ||
      typeof context !== "object" ||
      typeof context.nodeId !== "string" ||
      typeof context.metrics !== "object" ||
      !Array.isArray(context.scoreBreakdown) ||
      !Array.isArray(context.observations)
    ) {
      res.status(400).json({
        error:
          "Missing or invalid context (expected { context: NodeExplainerContext }).",
      });
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      res.status(503).json({
        error: "AI explanations are not set up. Set GEMINI_API_KEY on the server.",
      });
      return;
    }

    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({
      model: modelName,
      systemInstruction: SYSTEM_INSTRUCTION,
    });

    const prompt = buildPrompt(context);
    const result = await model.generateContent(prompt);
    const explanation = result.response.text().trim();

    if (!explanation) {
      res.status(502).json({ error: "Empty or invalid Gemini response." });
      return;
    }

    res.status(200).json({ explanation });
  } catch (error) {
    console.error("Gemini explain request failed", error);
    const { status, error: message } = describeGeminiError(error, modelName);
    res.status(status).json({ error: message });
  }
}

/** Turns a Gemini API failure into a message that says what to fix. */
function describeGeminiError(err: unknown, model: string): { status: number; error: string } {
  if (err instanceof GoogleGenerativeAIFetchError) {
    // An invalid key comes back as 400 with "API key not valid" in the message.
    if (err.status === 401 || err.status === 403 || (err.status === 400 && /api key/i.test(err.message))) {
      return { status: 502, error: "Gemini rejected the API key. Check GEMINI_API_KEY." };
    }
    if (err.status === 404) {
      return {
        status: 502,
        error: `Gemini has no model "${model}" for this API key. It may have been retired. Set GEMINI_MODEL to a current model.`,
      };
    }
    if (err.status === 429) {
      return { status: 503, error: "Gemini rate limit reached. Wait a minute and try again." };
    }
  }
  return { status: 502, error: err instanceof Error ? err.message : "Gemini request failed." };
}
