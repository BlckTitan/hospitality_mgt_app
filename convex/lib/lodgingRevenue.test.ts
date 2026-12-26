import { describe, expect, it } from "vitest";
import { agreedNightly, overnightTotal, roomSellsOnDate } from "./lodgingRevenue";

describe("agreedNightly", () => {
  it("keeps the quoted rate when it matches the folio total", () => {
    expect(agreedNightly(75000, 25000, 3)).toBe(25000);
  });

  it("spreads a discounted total across the nights", () => {
    expect(agreedNightly(60000, 25000, 3)).toBe(20000);
  });
});

describe("overnightTotal", () => {
  it("multiplies the nightly rate by the night count", () => {
    expect(overnightTotal(25000, 2)).toBe(50000);
    expect(overnightTotal(-10, 2)).toBe(0);
  });
});

describe("roomSellsOnDate", () => {
  it("counts past nights even if the room is blocked now", () => {
    expect(roomSellsOnDate({ isActive: true, status: "maintenance" }, "2026-03-01", "2026-03-10")).toBe(
      true,
    );
  });

  it("skips a room that is out of order from today onward", () => {
    expect(roomSellsOnDate({ isActive: true, status: "out-of-order" }, "2026-03-10", "2026-03-10")).toBe(
      false,
    );
    expect(roomSellsOnDate({ isActive: false, status: "available" }, "2026-03-01", "2026-03-10")).toBe(
      false,
    );
  });
});
