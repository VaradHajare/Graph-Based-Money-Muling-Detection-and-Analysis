import Papa from "papaparse";
import type { RawCsvRow, Transaction } from "@/types";

export const REQUIRED_COLUMNS = [
  "transaction_id",
  "sender_id",
  "receiver_id",
  "amount",
  "timestamp",
] as const;

export const SUPPORTED_TIMESTAMP_FORMATS = [
  "YYYY-MM-DD HH:MM:SS",
  "YYYY-MM-DD HH:MM",
  "DD-MM-YYYY HH:MM:SS",
  "DD-MM-YYYY HH:MM",
  "YYYY-MM-DDTHH:MM[:SS][.sss][Z|±HH:MM] (ISO 8601)",
] as const;

/** Thrown for any problem with the uploaded CSV; the message is safe to show to users. */
export class CsvValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CsvValidationError";
  }
}

// Year-first: "2024-01-21 3:01:00", "2024-01-21 03:01", "2024-01-21T03:01:00.000Z", "2024-01-21T03:01:00+05:30"
const YEAR_FIRST =
  /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})?$/;
// Day-first: "21-01-2024 3:01:00", "21-01-2024 03:01"
const DAY_FIRST = /^(\d{2})-(\d{2})-(\d{4}) (\d{1,2}):(\d{2})(?::(\d{2}))?$/;

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function buildUtcDate(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
): Date | null {
  if (month < 1 || month > 12) return null;
  if (day < 1 || day > daysInMonth(year, month)) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;
  return new Date(Date.UTC(year, month - 1, day, hour, minute, second));
}

function parseOffsetMinutes(offset: string): number | null {
  if (offset === "Z") return 0;
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec(offset);
  if (!m) return null;
  const hours = Number(m[2]);
  const minutes = Number(m[3]);
  if (hours > 14 || minutes > 59) return null;
  const total = hours * 60 + minutes;
  return m[1] === "-" ? -total : total;
}

/**
 * Parses a timestamp in one of the supported formats.
 * Timestamps without an explicit offset are treated as UTC.
 * Returns null for unsupported formats and for impossible dates (e.g. month 13, Feb 30).
 */
export function parseTimestamp(value: string): Date | null {
  const trimmed = value.trim();

  const ymd = YEAR_FIRST.exec(trimmed);
  if (ymd) {
    const [, y, mo, d, h, mi, s, offset] = ymd;
    const date = buildUtcDate(
      Number(y),
      Number(mo),
      Number(d),
      Number(h),
      Number(mi),
      s ? Number(s) : 0,
    );
    if (!date) return null;
    if (!offset) return date;
    const offsetMinutes = parseOffsetMinutes(offset);
    if (offsetMinutes === null) return null;
    return new Date(date.getTime() - offsetMinutes * 60_000);
  }

  const dmy = DAY_FIRST.exec(trimmed);
  if (dmy) {
    const [, d, mo, y, h, mi, s] = dmy;
    return buildUtcDate(
      Number(y),
      Number(mo),
      Number(d),
      Number(h),
      Number(mi),
      s ? Number(s) : 0,
    );
  }

  return null;
}

/**
 * Validates and parses transaction CSV text.
 * Column names are matched case-insensitively and ignoring surrounding spaces,
 * but they must appear in the documented order.
 * @throws CsvValidationError describing the first problem found.
 */
export function parseTransactionsCsv(csv: string): Transaction[] {
  if (csv.trim().length === 0) {
    throw new CsvValidationError("The CSV file is empty.");
  }

  const parsed = Papa.parse<RawCsvRow>(csv, {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (h) => h.trim().toLowerCase(),
  });

  const fields = parsed.meta.fields ?? [];
  const headerMatches =
    fields.length === REQUIRED_COLUMNS.length &&
    REQUIRED_COLUMNS.every((col, i) => fields[i] === col);
  if (!headerMatches) {
    throw new CsvValidationError(
      `Invalid CSV header. Expected "${REQUIRED_COLUMNS.join(",")}" but found "${fields.join(",")}".`,
    );
  }

  if (parsed.errors.length > 0) {
    const first = parsed.errors[0]!;
    const where = typeof first.row === "number" ? `CSV row ${first.row + 2}: ` : "";
    throw new CsvValidationError(`${where}${first.message}.`);
  }

  if (parsed.data.length === 0) {
    throw new CsvValidationError("The CSV file has a header but no transactions.");
  }

  const transactions: Transaction[] = [];

  for (let i = 0; i < parsed.data.length; i += 1) {
    const row = parsed.data[i]!;
    const rowNumber = i + 2; // row 1 is the header

    const transactionId = String(row.transaction_id ?? "").trim();
    const senderId = String(row.sender_id ?? "").trim();
    const receiverId = String(row.receiver_id ?? "").trim();
    const amountRaw = String(row.amount ?? "").trim();
    const timestampRaw = String(row.timestamp ?? "").trim();

    if (!transactionId || !senderId || !receiverId || !amountRaw || !timestampRaw) {
      throw new CsvValidationError(
        `CSV row ${rowNumber} has missing or empty values. Every row needs ${REQUIRED_COLUMNS.join(", ")}.`,
      );
    }

    const amount = Number(amountRaw);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new CsvValidationError(
        `CSV row ${rowNumber}: invalid amount "${amountRaw}". Amount must be a positive number.`,
      );
    }

    const timestamp = parseTimestamp(timestampRaw);
    if (!timestamp) {
      throw new CsvValidationError(
        `CSV row ${rowNumber}: invalid timestamp "${timestampRaw}". Supported formats are ${SUPPORTED_TIMESTAMP_FORMATS.map((f) => `"${f}"`).join(", ")}.`,
      );
    }

    transactions.push({ transactionId, senderId, receiverId, amount, timestamp });
  }

  return transactions;
}
