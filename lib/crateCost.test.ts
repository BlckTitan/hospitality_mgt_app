import { describe, expect, it } from "vitest";
import { cratePurchaseError, landedCratePurchase, normalizeSupplyCosts } from "./crateCost";

describe("landedCratePurchase", () => {
  it("spreads crate price and supply costs across every bottle", () => {
    const result = landedCratePurchase({
      packQty: 2,
      packPrice: 12000,
      unitsPerPack: 12,
      supplyCosts: [{ label: "Transport", amount: 1500 }],
    });

    expect(cratePurchaseError(result)).toBe(false);
    if (cratePurchaseError(result)) return;
    expect(result.qty).toBe(24);
    expect(result.goodsCost).toBe(24000);
    expect(result.supplyTotal).toBe(1500);
    expect(result.totalCost).toBe(25500);
    expect(result.unitCost).toBe(1062.5);
  });

  it("rejects a receipt with no crates", () => {
    expect(landedCratePurchase({ packQty: 0, packPrice: 1000, unitsPerPack: 12 })).toEqual({
      error: "Enter the number of crates",
    });
  });
});

describe("normalizeSupplyCosts", () => {
  it("ignores blank rows and requires a name when an amount is filled", () => {
    expect(normalizeSupplyCosts([{ amount: undefined }])).toEqual([]);
    expect(normalizeSupplyCosts([{ amount: 200 }])).toEqual({
      error: "Each supply cost needs a name",
    });
  });
});
