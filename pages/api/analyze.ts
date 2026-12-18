import type { NextApiRequest, NextApiResponse } from "next";
import type { AnalyzeApiResponse } from "@/types";
import { CsvValidationError } from "@/lib/csvParser";
import { analyzeCsv } from "@/lib/pipeline";

/** Largest accepted request body. Keep in sync with MAX_UPLOAD_BYTES in components/UploadForm.tsx. */
export const config = {
  api: {
    bodyParser: { sizeLimit: "10mb" },
  },
};

export default function handler(
  req: NextApiRequest,
  res: NextApiResponse<AnalyzeApiResponse | { error: string }>,
): void {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ error: "Method Not Allowed" });
    return;
  }

  const { csv } = (req.body ?? {}) as { csv?: unknown };
  if (!csv || typeof csv !== "string") {
    res.status(400).json({ error: "Missing CSV content in request body." });
    return;
  }

  try {
    res.status(200).json(analyzeCsv(csv));
  } catch (error) {
    if (error instanceof CsvValidationError) {
      res.status(400).json({ error: error.message });
      return;
    }
    console.error("Analysis failed", error);
    res.status(500).json({ error: "Analysis failed due to an internal error." });
  }
}
