import { describe, expect, it } from "vitest";
import {
  formatDeskPaymentSummaries,
  formatTransactionRef,
  paymentReferenceCopy,
  transactionRefError,
} from "./paymentReference";

describe("paymentReferenceCopy", () => {
  it("returns the card prompt used on the desk form", () => {
    expect(paymentReferenceCopy("card")?.label).toBe("Last 4 digits of RRN");
    expect(paymentReferenceCopy("cash")).toBeNull();
  });
});

describe("transactionRefError", () => {
  it("requires four digits for a transfer", () => {
    expect(transactionRefError("bank_transfer", "99")).toBe(
      "Enter the last 4 digits of the sending account",
    );
    expect(transactionRefError("bank_transfer", "001234")).toBeNull();
  });
});

describe("formatTransactionRef", () => {
  it("labels the stored last digits by kind", () => {
    expect(formatTransactionRef("rrn", "4321")).toBe("RRN ending 4321");
    expect(formatTransactionRef("sender_account", "1111")).toBe("Sending account ending 1111");
    expect(formatTransactionRef(undefined, undefined)).toBeNull();
  });
});

describe("formatDeskPaymentSummaries", () => {
  it("joins cash and card collections for the reservations list", () => {
    expect(
      formatDeskPaymentSummaries([
        { paymentMethod: "cash" },
        { paymentMethod: "card", transactionRefLastDigits: "4321" },
      ]),
    ).toBe("Cash, Card · 4321");
  });

  it("shows a dash when no desk payment was taken", () => {
    expect(formatDeskPaymentSummaries([])).toBe("—");
  });
});
