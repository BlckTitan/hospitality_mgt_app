import { describe, expect, it } from "vitest";
import {
  addDateKey,
  eachOvernightNightKey,
  normalizeShortStayPrices,
  overnightNightCount,
  overnightNightsOverlap,
  overnightBlocksShortStay,
  checkedInStayBlocksNewStay,
  rangesOverlap,
  reminderDaysOf,
  stayKindOf,
} from "./stays";

describe("stayKindOf", () => {
  it("treats a missing stay kind as overnight", () => {
    expect(stayKindOf({})).toBe("overnight");
    expect(stayKindOf({ stayKind: "short" })).toBe("short");
  });
});

describe("overnight nights", () => {
  it("counts arrival inclusive and departure exclusive", () => {
    const checkIn = Date.UTC(2026, 2, 10);
    const checkOut = Date.UTC(2026, 2, 13);
    expect(eachOvernightNightKey(checkIn, checkOut, "UTC")).toEqual([
      "2026-03-10",
      "2026-03-11",
      "2026-03-12",
    ]);
    expect(overnightNightCount(checkIn, checkOut, "UTC")).toBe(3);
  });

  it("lets a departing guest leave on the morning the next guest arrives", () => {
    expect(
      overnightNightsOverlap(
        Date.UTC(2026, 2, 10),
        Date.UTC(2026, 2, 12),
        Date.UTC(2026, 2, 12),
        Date.UTC(2026, 2, 14),
        "UTC",
      ),
    ).toBe(false);
  });

  it("blocks two overnight stays that share a night", () => {
    expect(
      overnightNightsOverlap(
        Date.UTC(2026, 2, 10),
        Date.UTC(2026, 2, 13),
        Date.UTC(2026, 2, 12),
        Date.UTC(2026, 2, 14),
        "UTC",
      ),
    ).toBe(true);
  });
});

describe("rangesOverlap", () => {
  it("treats touching endpoints as free", () => {
    expect(rangesOverlap(0, 10, 10, 20)).toBe(false);
    expect(rangesOverlap(0, 11, 10, 20)).toBe(true);
  });
});

describe("overnightBlocksShortStay", () => {
  const overnight = {
    stayKind: "overnight" as const,
    status: "confirmed",
    checkInDate: Date.UTC(2026, 2, 10),
    checkOutDate: Date.UTC(2026, 2, 12),
  };

  it("blocks a short stay on a reserved overnight night", () => {
    expect(
      overnightBlocksShortStay(overnight, Date.UTC(2026, 2, 11, 14), Date.UTC(2026, 2, 11, 16), "UTC"),
    ).toBe(true);
  });

  it("allows a short stay on the overnight departure date", () => {
    expect(
      overnightBlocksShortStay(overnight, Date.UTC(2026, 2, 12, 14), Date.UTC(2026, 2, 12, 16), "UTC"),
    ).toBe(false);
  });

  it("keeps a checked-in overnight room blocked on the checkout date", () => {
    expect(
      overnightBlocksShortStay(
        { ...overnight, status: "checked-in" },
        Date.UTC(2026, 2, 12, 10),
        Date.UTC(2026, 2, 12, 12),
        "UTC",
      ),
    ).toBe(true);
  });
});

describe("checkedInStayBlocksNewStay", () => {
  const inHouse = {
    stayKind: "overnight" as const,
    status: "checked-in",
    checkInDate: Date.UTC(2026, 2, 10),
    checkOutDate: Date.UTC(2026, 2, 12),
  };

  it("blocks an overnight arrival on the checkout morning while the guest is still in", () => {
    expect(
      checkedInStayBlocksNewStay(
        inHouse,
        {
          stayKind: "overnight",
          checkInDate: Date.UTC(2026, 2, 12),
          checkOutDate: Date.UTC(2026, 2, 14),
        },
        "UTC",
        Date.UTC(2026, 2, 12, 9),
      ),
    ).toBe(true);
  });

  it("allows an overnight arrival after the in-house checkout date", () => {
    expect(
      checkedInStayBlocksNewStay(
        inHouse,
        {
          stayKind: "overnight",
          checkInDate: Date.UTC(2026, 2, 13),
          checkOutDate: Date.UTC(2026, 2, 15),
        },
        "UTC",
        Date.UTC(2026, 2, 11, 9),
      ),
    ).toBe(false);
  });
});

describe("normalizeShortStayPrices", () => {
  it("keeps priced lengths and drops zero amounts", () => {
    expect(
      normalizeShortStayPrices([
        { hours: 1, amount: 5000 },
        { hours: 2, amount: 0 },
      ]),
    ).toEqual([{ hours: 1, amount: 5000 }]);
  });

  it("rejects a length outside 1 to 7 hours", () => {
    expect(normalizeShortStayPrices([{ hours: 8, amount: 1000 }])).toBe(
      "Short stay length must be from 1 to 7 hours",
    );
  });
});

describe("reminderDaysOf", () => {
  it("defaults to one day and clamps to 0–7", () => {
    expect(reminderDaysOf(null)).toBe(1);
    expect(reminderDaysOf({ retainerReminderDays: 9 })).toBe(7);
    expect(reminderDaysOf({ retainerReminderDays: -2 })).toBe(0);
  });
});

describe("addDateKey", () => {
  it("moves across month boundaries", () => {
    expect(addDateKey("2026-03-31", 1)).toBe("2026-04-01");
  });
});
