import { describe, expect, it } from "vitest";
import { CsvValidationError, parseTimestamp, parseTransactionsCsv } from "@/lib/csvParser";

const HEADER = "transaction_id,sender_id,receiver_id,amount,timestamp";

describe("parseTimestamp", () => {
  it.each([
    ["2024-01-21 03:01:00", "2024-01-21T03:01:00.000Z"],
    ["2024-01-21 3:01:00", "2024-01-21T03:01:00.000Z"],
    ["2024-01-21 03:01", "2024-01-21T03:01:00.000Z"],
    ["21-01-2024 03:01:00", "2024-01-21T03:01:00.000Z"],
    ["21-01-2024 3:01", "2024-01-21T03:01:00.000Z"],
    ["2024-01-21T03:01:00", "2024-01-21T03:01:00.000Z"],
    ["2024-01-21T03:01:00Z", "2024-01-21T03:01:00.000Z"],
    ["2024-01-21T03:01:00.123Z", "2024-01-21T03:01:00.000Z"],
    ["2024-01-21T08:31:00+05:30", "2024-01-21T03:01:00.000Z"],
    ["2024-01-20T22:01:00-05:00", "2024-01-21T03:01:00.000Z"],
    ["2024-02-29 12:00:00", "2024-02-29T12:00:00.000Z"],
  ])("parses %s", (input, expected) => {
    expect(parseTimestamp(input)?.toISOString()).toBe(expected);
  });

  it.each([
    "2025-13-01 10:00:00", // month 13
    "2025-00-10 10:00:00", // month 0
    "2025-02-29 10:00:00", // not a leap year
    "2025-04-31 10:00:00", // April has 30 days
    "2025-01-01 24:00:00",
    "2025-01-01 10:60:00",
    "2025-01-01 10:00:60",
    "2025/01/01 10:00:00",
    "01/01/2025 10:00",
    "2025-01-01",
    "not a date",
    "",
  ])("rejects %s", (input) => {
    expect(parseTimestamp(input)).toBeNull();
  });
});

describe("parseTransactionsCsv", () => {
  it("parses valid rows", () => {
    const csv = `${HEADER}\nT1,A,B,100.50,2025-01-01 10:00:00\nT2,B,C,95,2025-01-01 11:00\n`;
    const txs = parseTransactionsCsv(csv);
    expect(txs).toHaveLength(2);
    expect(txs[0]).toEqual({
      transactionId: "T1",
      senderId: "A",
      receiverId: "B",
      amount: 100.5,
      timestamp: new Date("2025-01-01T10:00:00Z"),
    });
  });

  it("accepts a UTF-8 BOM, CRLF line endings and header case/spacing differences", () => {
    const csv = `\uFEFFTransaction_ID, Sender_ID, Receiver_ID, Amount, Timestamp\r\nT1,A,B,10,2025-01-01 10:00:00\r\n`;
    expect(parseTransactionsCsv(csv)).toHaveLength(1);
  });

  it("rejects a wrong header", () => {
    expect(() => parseTransactionsCsv("id,from,to,amount,time\nT1,A,B,10,2025-01-01 10:00:00")).toThrow(
      /Invalid CSV header/,
    );
  });

  it("rejects columns in the wrong order", () => {
    expect(() =>
      parseTransactionsCsv("transaction_id,receiver_id,sender_id,amount,timestamp\nT1,A,B,10,2025-01-01 10:00:00"),
    ).toThrow(CsvValidationError);
  });

  it("rejects empty input and header-only input", () => {
    expect(() => parseTransactionsCsv("   ")).toThrow(/empty/);
    expect(() => parseTransactionsCsv(`${HEADER}\n`)).toThrow(/no transactions/);
  });

  it("reports the row number for a bad amount", () => {
    const csv = `${HEADER}\nT1,A,B,10,2025-01-01 10:00:00\nT2,A,B,-5,2025-01-01 10:00:00`;
    expect(() => parseTransactionsCsv(csv)).toThrow(/row 3: invalid amount "-5"/);
  });

  it("rejects amounts with trailing garbage", () => {
    const csv = `${HEADER}\nT1,A,B,100abc,2025-01-01 10:00:00`;
    expect(() => parseTransactionsCsv(csv)).toThrow(/invalid amount/);
  });

  it("reports the row number for an impossible date", () => {
    const csv = `${HEADER}\nT1,A,B,10,2025-13-45 10:00:00`;
    expect(() => parseTransactionsCsv(csv)).toThrow(/row 2: invalid timestamp/);
  });

  it("reports missing values", () => {
    const csv = `${HEADER}\nT1,,B,10,2025-01-01 10:00:00`;
    expect(() => parseTransactionsCsv(csv)).toThrow(/row 2 has missing or empty values/);
  });

  it("reports rows with the wrong number of fields", () => {
    const csv = `${HEADER}\nT1,A,B,10`;
    expect(() => parseTransactionsCsv(csv)).toThrow(/row 2/);
  });
});
