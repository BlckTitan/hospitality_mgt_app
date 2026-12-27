import { describe, expect, it } from "vitest";
import { carryGapMessage, isUncountedZeroOpening } from "./barStock";

describe("isUncountedZeroOpening", () => {
  const openZero = {
    isFinalized: false,
    openingStock: 0,
    newStockReceived: 0,
    totalStock: 0,
    closingStock: 0,
    salesQuantity: 0,
    wasteQuantity: 0,
    compQuantity: 0,
  };

  it("repairs a row that opened at zero and has not been touched", () => {
    expect(isUncountedZeroOpening(openZero)).toBe(true);
  });

  it("leaves a row that already received stock or was counted", () => {
    expect(isUncountedZeroOpening({ ...openZero, newStockReceived: 12, totalStock: 12, closingStock: 12 })).toBe(false);
    expect(isUncountedZeroOpening({ ...openZero, openingStock: 4, totalStock: 4, closingStock: 3, salesQuantity: 1 })).toBe(false);
    expect(isUncountedZeroOpening({ ...openZero, isFinalized: true })).toBe(false);
  });
});

describe("carryGapMessage", () => {
  it("names the drinks that are still missing from the previous close", () => {
    const message = carryGapMessage(
      {
        expectedCount: 17,
        presentCount: 11,
        missing: [
          { beverageId: "bev1" as never, name: "Star", closingStock: 11 },
          { beverageId: "bev2" as never, name: "Gulder", closingStock: 4 },
        ],
        zeroCloses: [],
      },
      "2026-12-26",
    );
    expect(message).toContain("2026-12-26");
    expect(message).toContain("Star");
    expect(message).toContain("Gulder");
  });

  it("returns nothing when every carry-over drink is on the sheet", () => {
    expect(
      carryGapMessage(
        { expectedCount: 17, presentCount: 17, missing: [], zeroCloses: [] },
        "2026-12-26",
      ),
    ).toBeNull();
  });
});
