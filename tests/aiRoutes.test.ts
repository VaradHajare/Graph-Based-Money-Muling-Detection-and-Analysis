import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NextApiRequest, NextApiResponse } from "next";
import type { AnalysisResult, NodeExplainerContext } from "@/types";

const groqCreate = vi.fn();
const geminiGenerate = vi.fn();
const geminiModelOptions = vi.fn();

vi.mock("groq-sdk", () => {
  class APIError extends Error {
    constructor(
      public status: number,
      message: string,
    ) {
      super(message);
    }
  }
  class Groq {
    static APIError = APIError;
    chat = { completions: { create: groqCreate } };
  }
  return { default: Groq };
});

vi.mock("@google/generative-ai", () => {
  class GoogleGenerativeAIFetchError extends Error {
    constructor(
      message: string,
      public status?: number,
    ) {
      super(message);
    }
  }
  class GoogleGenerativeAI {
    getGenerativeModel(options: unknown) {
      geminiModelOptions(options);
      return { generateContent: geminiGenerate };
    }
  }
  return { GoogleGenerativeAI, GoogleGenerativeAIFetchError };
});

const { default: insightsHandler } = await import("@/pages/api/insights");
const { default: explainHandler } = await import("@/pages/api/explain");
const Groq = (await import("groq-sdk")).default as unknown as { APIError: new (s: number, m: string) => Error };
const { GoogleGenerativeAIFetchError } = (await import("@google/generative-ai")) as unknown as {
  GoogleGenerativeAIFetchError: new (m: string, s?: number) => Error;
};

type Captured = { status: number; body: Record<string, unknown> };

async function call(
  handler: (req: NextApiRequest, res: NextApiResponse) => unknown,
  body: unknown,
): Promise<Captured> {
  const captured: Captured = { status: 0, body: {} };
  const res = {
    status(code: number) {
      captured.status = code;
      return this;
    },
    json(payload: Record<string, unknown>) {
      captured.body = payload;
      return this;
    },
    setHeader() {},
  };
  await handler({ method: "POST", body } as NextApiRequest, res as unknown as NextApiResponse);
  return captured;
}

const analysis: AnalysisResult = {
  suspicious_accounts: [],
  fraud_rings: [],
  summary: {
    total_accounts_analyzed: 0,
    suspicious_accounts_flagged: 0,
    fraud_rings_detected: 0,
    processing_time_seconds: 0,
  },
};

const context = {
  nodeId: "ACC_1",
  metrics: {},
  scoreBreakdown: [],
  observations: [],
} as unknown as NodeExplainerContext;

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("/api/insights", () => {
  it("explains how to set it up when GROQ_API_KEY is missing", async () => {
    vi.stubEnv("GROQ_API_KEY", "");
    const { status, body } = await call(insightsHandler, { analysis });
    expect(status).toBe(503);
    expect(body.error).toMatch(/GROQ_API_KEY/);
    expect(groqCreate).not.toHaveBeenCalled();
  });

  it("uses gpt-oss-120b by default with short hidden reasoning", async () => {
    vi.stubEnv("GROQ_API_KEY", "test");
    groqCreate.mockResolvedValue({
      model: "openai/gpt-oss-120b",
      choices: [{ message: { content: "## Report" }, finish_reason: "stop" }],
    });
    const { status, body } = await call(insightsHandler, { analysis });
    expect(status).toBe(200);
    expect(body).toEqual({ insights: "## Report", model: "openai/gpt-oss-120b" });
    expect(groqCreate.mock.calls[0]![0]).toMatchObject({
      model: "openai/gpt-oss-120b",
      reasoning_effort: "low",
      include_reasoning: false,
    });
  });

  it("asks for consistent Markdown tables without HTML", async () => {
    vi.stubEnv("GROQ_API_KEY", "test");
    groqCreate.mockResolvedValue({ model: "m", choices: [{ message: { content: "ok" } }] });
    await call(insightsHandler, { analysis });
    const prompt: string = groqCreate.mock.calls[0]![0].messages[1].content;
    expect(prompt).toContain("Do not use HTML tags");
    expect(prompt).toContain("| Rank | Account | Ring | Reason for Priority |");
  });

  it("uses GROQ_MODEL when set and sends no reasoning options to other models", async () => {
    vi.stubEnv("GROQ_API_KEY", "test");
    vi.stubEnv("GROQ_MODEL", "some/other-model");
    groqCreate.mockResolvedValue({ model: "some/other-model", choices: [{ message: { content: "ok" } }] });
    await call(insightsHandler, { analysis });
    const params = groqCreate.mock.calls[0]![0];
    expect(params.model).toBe("some/other-model");
    expect(params).not.toHaveProperty("reasoning_effort");
    expect(params).not.toHaveProperty("include_reasoning");
  });

  it("says to set GROQ_MODEL when the model does not exist", async () => {
    vi.stubEnv("GROQ_API_KEY", "test");
    vi.stubEnv("GROQ_MODEL", "llama-3.3-70b-versatile");
    groqCreate.mockRejectedValue(new Groq.APIError(404, "model_not_found"));
    const { status, body } = await call(insightsHandler, { analysis });
    expect(status).toBe(502);
    expect(body.error).toMatch(/"llama-3\.3-70b-versatile".*GROQ_MODEL/);
  });

  it("reports a rejected key", async () => {
    vi.stubEnv("GROQ_API_KEY", "bad");
    groqCreate.mockRejectedValue(new Groq.APIError(401, "invalid_api_key"));
    const { body } = await call(insightsHandler, { analysis });
    expect(body.error).toMatch(/rejected the API key/);
  });

  it("reports a report cut off by the token limit", async () => {
    vi.stubEnv("GROQ_API_KEY", "test");
    groqCreate.mockResolvedValue({ model: "m", choices: [{ message: { content: "" }, finish_reason: "length" }] });
    const { status, body } = await call(insightsHandler, { analysis });
    expect(status).toBe(502);
    expect(body.error).toMatch(/ran out of tokens/);
  });
});

describe("/api/explain", () => {
  it("explains how to set it up when GEMINI_API_KEY is missing", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    const { status, body } = await call(explainHandler, { context });
    expect(status).toBe(503);
    expect(body.error).toMatch(/GEMINI_API_KEY/);
  });

  it("uses gemini-flash-latest by default and GEMINI_MODEL when set", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test");
    geminiGenerate.mockResolvedValue({ response: { text: () => "Because." } });
    const first = await call(explainHandler, { context });
    expect(first.body).toEqual({ explanation: "Because." });
    expect(geminiModelOptions.mock.calls[0]![0]).toMatchObject({ model: "gemini-flash-latest" });

    vi.stubEnv("GEMINI_MODEL", "gemini-custom");
    await call(explainHandler, { context });
    expect(geminiModelOptions.mock.calls[1]![0]).toMatchObject({ model: "gemini-custom" });
  });

  it("says to set GEMINI_MODEL when the model does not exist", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test");
    vi.stubEnv("GEMINI_MODEL", "gemini-2.5-flash");
    geminiGenerate.mockRejectedValue(new GoogleGenerativeAIFetchError("not found", 404));
    const { status, body } = await call(explainHandler, { context });
    expect(status).toBe(502);
    expect(body.error).toMatch(/"gemini-2\.5-flash".*GEMINI_MODEL/);
  });

  it("reports a rejected key", async () => {
    vi.stubEnv("GEMINI_API_KEY", "bad");
    geminiGenerate.mockRejectedValue(new GoogleGenerativeAIFetchError("API key not valid", 400));
    const { body } = await call(explainHandler, { context });
    expect(body.error).toMatch(/rejected the API key/);
  });
});
