import { describe, expect, it } from "vitest";
import {
  normalizeTransactionRefLastDigits,
  resolvedTransactionRef,
  transactionRefError,
  transactionRefKindForMethod,
} from "./paymentReference";

describe("transactionRefKindForMethod", () => {
  it("maps card, transfer, and other to the matching evidence kind", () => {
    expect(transactionRefKindForMethod("card")).toBe("rrn");
    expect(transactionRefKindForMethod("bank_transfer")).toBe("sender_account");
    expect(transactionRefKindForMethod("other")).toBe("reference");
    expect(transactionRefKindForMethod("cash")).toBeNull();
  });
});

describe("normalizeTransactionRefLastDigits", () => {
  it("keeps the last four digits from a longer reference", () => {
    expect(normalizeTransactionRefLastDigits("RRN 1234-5678")).toBe("5678");
  });

  it("rejects a value with fewer than four digits", () => {
    expect(normalizeTransactionRefLastDigits("12")).toBeNull();
    expect(normalizeTransactionRefLastDigits(undefined)).toBeNull();
  });
});

describe("resolvedTransactionRef", () => {
  it("returns the stored last digits for a card payment", () => {
    expect(resolvedTransactionRef("card", "987654")).toEqual({
      transactionRefKind: "rrn",
      transactionRefLastDigits: "7654",
    });
  });

  it("asks for the RRN when a card payment has no digits", () => {
    expect(transactionRefError("card")).toBe(
      "Enter the last 4 digits of the RRN from the POS printout",
    );
    expect(resolvedTransactionRef("card", "12")).toEqual({
      error: "Enter the last 4 digits of the RRN from the POS printout",
    });
  });

  it("skips cash, which uses attestation instead of last digits", () => {
    expect(resolvedTransactionRef("cash", "1234")).toBeNull();
  });
});
