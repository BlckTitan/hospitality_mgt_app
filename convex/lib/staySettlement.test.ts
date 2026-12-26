import { describe, expect, it } from "vitest";
import {
  checkInRoomSettlement,
  collectionExceedsBalance,
  collectionRefusal,
  depositAboveStay,
  incidentalTotal,
  reconcileStay,
  roundMoney,
} from "./staySettlement";

describe("roundMoney", () => {
  it("rounds to the nearest kobo", () => {
    expect(roundMoney(10.126)).toBe(10.13);
    expect(roundMoney(10.124)).toBe(10.12);
  });

  it("treats non-finite amounts as zero", () => {
    expect(roundMoney(Number.NaN)).toBe(0);
    expect(roundMoney(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe("reconcileStay", () => {
  it("leaves the full stay charge due when nothing has been paid", () => {
    expect(
      reconcileStay({
        totalAmount: 50000,
        depositAmount: 0,
        payments: [],
      }),
    ).toMatchObject({
      stayCharge: 50000,
      deposit: 0,
      counterReceived: 0,
      covered: 0,
      balance: 50000,
      depositCoversStay: false,
    });
  });

  it("does not count a booking deposit twice when check-in cash was folded into it", () => {
    const checkedInAt = 1_000;
    const settlement = reconcileStay({
      totalAmount: 50000,
      depositAmount: 20000,
      checkedInAt,
      payments: [
        {
          amount: 20000,
          paymentType: "reservation",
          status: "completed",
          paidAt: checkedInAt,
        },
      ],
    });

    expect(settlement.deposit).toBe(0);
    expect(settlement.counterReceived).toBe(20000);
    expect(settlement.covered).toBe(20000);
    expect(settlement.balance).toBe(30000);
  });

  it("keeps a booking deposit separate from later desk cash", () => {
    const settlement = reconcileStay({
      totalAmount: 50000,
      depositAmount: 20000,
      checkedInAt: 1_000,
      checkedOutAt: 10_000,
      payments: [
        {
          amount: 15000,
          paymentType: "reservation",
          status: "completed",
          paidAt: 9_500,
          includedInDeposit: false,
        },
      ],
    });

    expect(settlement.deposit).toBe(20000);
    expect(settlement.counterReceived).toBe(15000);
    expect(settlement.balance).toBe(15000);
  });

  it("adds room charges to the balance without treating them as a deposit", () => {
    const settlement = reconcileStay({
      totalAmount: 50000,
      depositAmount: 50000,
      payments: [
        { amount: 3500, paymentType: "fnb_room_charge", status: "completed" },
        { amount: 1500, paymentType: "restaurant_room_charge", status: "completed" },
      ],
    });

    expect(settlement.incidentals).toBe(5000);
    expect(settlement.depositCoversStay).toBe(false);
    expect(settlement.balance).toBe(5000);
  });

  it("ignores pending and zero-amount payments", () => {
    const settlement = reconcileStay({
      totalAmount: 10000,
      payments: [
        { amount: 4000, paymentType: "reservation", status: "pending" },
        { amount: 0, paymentType: "reservation", status: "completed" },
      ],
    });

    expect(settlement.counterReceived).toBe(0);
    expect(settlement.balance).toBe(10000);
  });
});

describe("incidentalTotal", () => {
  it("sums completed food and beverage room charges", () => {
    expect(
      incidentalTotal([
        { amount: 2000, paymentType: "fnb_room_charge", status: "completed" },
        { amount: 500, paymentType: "reservation", status: "completed" },
        { amount: 800, paymentType: "restaurant_room_charge", status: "pending" },
      ]),
    ).toBe(2000);
  });
});

describe("depositAboveStay", () => {
  it("rejects a negative deposit", () => {
    expect(depositAboveStay(-1, 10000)).toBe("Deposit cannot be negative");
  });

  it("rejects a deposit larger than the stay charge", () => {
    expect(depositAboveStay(12000, 10000)).toMatch(/cannot be more than the stay charge/);
  });

  it("allows an unchanged legacy deposit that is already above the stay", () => {
    expect(depositAboveStay(12000, 10000, 12000)).toBeNull();
  });
});

describe("collectionRefusal", () => {
  const unpaid = reconcileStay({ totalAmount: 10000, payments: [] });
  const covered = reconcileStay({
    totalAmount: 10000,
    depositAmount: 10000,
    payments: [],
  });

  it("rejects cash above the remaining balance", () => {
    expect(collectionRefusal(10000.02, unpaid, "check-in")).toMatch(/cannot be more than the balance/);
    expect(collectionExceedsBalance(10000.02, unpaid.balance)).toBe(true);
  });

  it("tells the desk not to take cash when the deposit already covers the stay", () => {
    expect(collectionRefusal(1000, covered, "check-in")).toMatch(/already covered by the deposit/);
  });
});

describe("checkInRoomSettlement", () => {
  it("writes off the unpaid room balance that was not collected at check-in", () => {
    const settlement = reconcileStay({ totalAmount: 50000, depositAmount: 10000, payments: [] });
    expect(checkInRoomSettlement(settlement, 15000)).toEqual({
      stayCharge: 25000,
      writtenOff: 25000,
    });
  });
});
