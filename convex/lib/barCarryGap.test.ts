import { describe, expect, it } from "vitest";
import { canFillCarryFromPriorClose, carryGapMessage, isUncountedZeroOpening, nextDateKey } from "./barStock";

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

describe("canFillCarryFromPriorClose", () => {
  it("fills the next day after the last close when that day was never opened", () => {
    expect(nextDateKey("2026-12-29")).toBe("2026-12-30");
    expect(
      canFillCarryFromPriorClose({
        today: "2026-12-31",
        logDate: "2026-12-30",
        latestPriorDate: "2026-12-29",
        latestPriorOpen: false,
      }),
    ).toBe(true);
  });

  it("fills the latest sheet while it is still open", () => {
    expect(
      canFillCarryFromPriorClose({
        today: "2026-12-31",
        logDate: "2026-12-30",
        latestPriorDate: "2026-12-30",
        latestPriorOpen: true,
      }),
    ).toBe(true);
  });

  it("refuses an older day once a later sheet exists", () => {
    expect(
      canFillCarryFromPriorClose({
        today: "2026-12-31",
        logDate: "2026-12-29",
        latestPriorDate: "2026-12-30",
        latestPriorOpen: true,
      }),
    ).toBe(false);
  });

  it("refuses the next day while the last sheet is still open", () => {
    expect(
      canFillCarryFromPriorClose({
        today: "2026-12-31",
        logDate: "2026-12-30",
        latestPriorDate: "2026-12-29",
        latestPriorOpen: true,
      }),
    ).toBe(false);
  });
});
