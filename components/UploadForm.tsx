"use client";

import { useState, useRef, useCallback } from "react";
import type { AnalyzeApiResponse } from "@/types";

/** Largest request body the API accepts. Keep in sync with the bodyParser limit in pages/api/analyze.ts. */
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

function tooLargeMessage(bytes: number): string {
  return `This file is ${(bytes / 1024 / 1024).toFixed(1)} MB once encoded for upload. The limit is 10 MB.`;
}

type UploadFormProps = {
  onAnalysisComplete: (result: AnalyzeApiResponse) => void;
  onError: (message: string) => void;
};

export function UploadForm({ onAnalysisComplete, onError }: UploadFormProps) {
  const [file, setFile] = useState<File | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const acceptFile = useCallback((f: File) => {
    if (!f.name.endsWith(".csv") && f.type !== "text/csv") {
      onError("Please upload a .csv file.");
      return;
    }
    setFile(f);
    onError("");
  }, [onError]);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => setIsDragging(false);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const dropped = e.dataTransfer.files[0];
    if (dropped) acceptFile(dropped);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!file) {
      onError("Please select a CSV file.");
      return;
    }

    setIsSubmitting(true);
    onError("");

    try {
      const text = await file.text();
      const body = JSON.stringify({ csv: text });
      const bodyBytes = new Blob([body]).size;
      if (bodyBytes > MAX_UPLOAD_BYTES) {
        onError(tooLargeMessage(bodyBytes));
        return;
      }

      const response = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
      });

      if (response.status === 413) {
        onError(tooLargeMessage(bodyBytes));
        return;
      }
      if (!response.ok) {
        const errorBody = (await response.json().catch(() => null)) as { error?: string } | null;
        onError(errorBody?.error ?? "Analysis failed. Please check your CSV.");
        return;
      }

      const data = (await response.json()) as AnalyzeApiResponse;
      onAnalysisComplete(data);
    } catch (error) {
      onError(error instanceof Error ? error.message : "Unexpected upload error.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="flex flex-col gap-4 rounded-lg border border-zinc-200 bg-white p-4 shadow-sm"
    >
      <div>
        <label className="block text-sm font-medium text-zinc-800">
          Transaction CSV
        </label>
        <p className="mt-1 text-xs text-zinc-500">
          Required columns (exact order):{" "}
          <code className="rounded bg-zinc-100 px-1 py-0.5 text-[11px]">
            transaction_id, sender_id, receiver_id, amount, timestamp
          </code>
        </p>
      </div>

      {/* Drag-and-drop zone */}
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={() => inputRef.current?.click()}
        className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed px-4 py-6 text-center transition-colors ${
          isDragging
            ? "border-zinc-500 bg-zinc-50"
            : "border-zinc-200 hover:border-zinc-400 hover:bg-zinc-50"
        }`}
      >
        <svg
          className={`h-8 w-8 transition-colors ${isDragging ? "text-zinc-600" : "text-zinc-300"}`}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" />
        </svg>
        {file ? (
          <div className="space-y-0.5">
            <div className="text-sm font-medium text-zinc-800">{file.name}</div>
            <div className="text-xs text-zinc-400">
              {(file.size / 1024).toFixed(1)} KB — click to change
            </div>
          </div>
        ) : (
          <div className="space-y-0.5">
            <div className="text-sm font-medium text-zinc-600">
              Drop CSV here or click to browse
            </div>
            <div className="text-xs text-zinc-400">.csv files up to 10 MB</div>
          </div>
        )}
      </div>

      {/* Hidden file input */}
      <input
        ref={inputRef}
        id="csv"
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        onChange={(e) => {
          const selected = e.target.files?.[0];
          if (selected) acceptFile(selected);
        }}
      />

      <button
        type="submit"
        disabled={isSubmitting || !file}
        className="inline-flex items-center justify-center gap-2 rounded-md bg-zinc-900 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-zinc-700 disabled:cursor-not-allowed disabled:bg-zinc-400"
      >
        {isSubmitting ? (
          <>
            <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
            </svg>
            Analyzing…
          </>
        ) : (
          "Run Analysis"
        )}
      </button>
    </form>
  );
}
