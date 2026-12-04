import { MutationCtx, QueryCtx } from '../_generated/server';
import { Doc } from '../_generated/dataModel';

/** Ignore sub-cent differences when comparing money. */
export const MONEY_EPSILON = 0.009;

/** Legacy check-in copied desk cash into depositAmount in the same mutation. */
const FOLD_WINDOW_MS = 60_000;

const ROOM_CHARGE_TYPES = new Set(['fnb_room_charge', 'restaurant_room_charge']);

export function roundMoney(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount * 100) / 100;
}

export type LodgingPayment = {
  amount: number;
  paymentType?: string;
  paidAt?: number;
  /**
   * false: desk cash recorded on its own, not copied into depositAmount.
   * Missing: older check-in rows, which did copy the amount into the deposit.
   */
  includedInDeposit?: boolean;
};

export type StaySettlement = {
  /** Charge for the current length of stay. */
  stayCharge: number;
  /** Money paid before arrival. Desk cash is not included again. */
  deposit: number;
  /** Cash, card, or transfer taken at the desk. Counted once. */
  counterReceived: number;
  /** Deposit plus desk collections. */
  covered: number;
  /** Still owed for this stay length. */
  balance: number;
  /** The booking deposit already pays the current stay, so check-in takes no cash. */
  depositCoversStay: boolean;
};

type StayMoneyInput = {
  totalAmount: number;
  depositAmount?: number | null;
  checkedInAt?: number | null;
  checkedOutAt?: number | null;
  payments: LodgingPayment[];
};

function isDeskPayment(payment: LodgingPayment): boolean {
  return !payment.paymentType || payment.paymentType === 'reservation';
}

/**
 * Older check-ins stored the same cash in depositAmount and in a payment.
 * Checkout cash was only a payment. New payments set includedInDeposit to false.
 */
function paymentFoldedIntoDeposit(
  payment: LodgingPayment,
  checkedInAt?: number | null,
  checkedOutAt?: number | null,
): boolean {
  if (!isDeskPayment(payment)) return false;
  if (payment.includedInDeposit === false) return false;
  if (payment.includedInDeposit === true) return true;
  if (checkedInAt == null || payment.paidAt == null) return false;
  const fromCheckIn = Math.abs(payment.paidAt - checkedInAt);
  if (fromCheckIn > FOLD_WINDOW_MS) return false;
  if (checkedOutAt == null) return true;
  return fromCheckIn <= Math.abs(payment.paidAt - checkedOutAt);
}

export function reconcileStay(input: StayMoneyInput): StaySettlement {
  const stayCharge = roundMoney(Math.max(0, input.totalAmount));
  const storedDeposit = roundMoney(Math.max(0, input.depositAmount ?? 0));
  let counter = 0;
  let folded = 0;
  let roomCharges = 0;

  for (const payment of input.payments) {
    const amount = roundMoney(Math.max(0, payment.amount));
    if (amount <= 0) continue;
    if (ROOM_CHARGE_TYPES.has(payment.paymentType ?? '')) {
      roomCharges = roundMoney(roomCharges + amount);
      continue;
    }
    if (!isDeskPayment(payment)) continue;
    counter = roundMoney(counter + amount);
    if (paymentFoldedIntoDeposit(payment, input.checkedInAt, input.checkedOutAt)) {
      folded = roundMoney(folded + amount);
    }
  }

  const deposit = roundMoney(Math.max(0, storedDeposit - roomCharges - folded));
  const covered = roundMoney(deposit + counter);
  const balance = roundMoney(Math.max(0, stayCharge - covered));
  const depositCoversStay = deposit + MONEY_EPSILON >= stayCharge;

  return {
    stayCharge,
    deposit,
    counterReceived: counter,
    covered,
    balance,
    depositCoversStay,
  };
}

export function collectionExceedsBalance(amount: number, balance: number): boolean {
  return roundMoney(amount) > roundMoney(balance) + MONEY_EPSILON;
}

type DbCtx = QueryCtx | MutationCtx;

export async function loadStaySettlement(
  ctx: DbCtx,
  reservation: Pick<Doc<'reservations'>, '_id' | 'totalAmount' | 'depositAmount' | 'checkedInAt' | 'checkedOutAt'>,
): Promise<StaySettlement> {
  const payments = await ctx.db
    .query('payments')
    .withIndex('by_reference', (q) =>
      q.eq('referenceType', 'Reservation').eq('referenceId', reservation._id),
    )
    .collect();
  return reconcileStay({
    totalAmount: reservation.totalAmount,
    depositAmount: reservation.depositAmount,
    checkedInAt: reservation.checkedInAt,
    checkedOutAt: reservation.checkedOutAt,
    payments,
  });
}

/** Deposit above the booked stay is rejected, except an unchanged legacy value already stored higher. */
export function depositAboveStay(deposit: number | undefined, total: number, previous?: number): string | null {
  const amount = deposit ?? 0;
  if (!Number.isFinite(amount) || amount < -MONEY_EPSILON) return 'Deposit cannot be negative';
  if (amount <= total + MONEY_EPSILON) return null;
  if (previous !== undefined && amount <= previous + MONEY_EPSILON) return null;
  return 'Deposit cannot be more than the stay charge. Add extra nights from the retainer list after the guest checks in.';
}

export function collectionRefusal(amount: number, settlement: StaySettlement, when: 'check-in' | 'check-out'): string | null {
  if (!Number.isFinite(amount) || amount < -MONEY_EPSILON) return 'Amount collected cannot be negative';
  if (amount <= MONEY_EPSILON) return null;
  if (settlement.balance <= MONEY_EPSILON) {
    return when === 'check-in'
      ? 'This stay is already covered by the deposit. Check in without taking cash. Extra nights are added on the retainer list and collected at checkout.'
      : 'Nothing is due. The deposit and cash already taken cover this stay.';
  }
  if (collectionExceedsBalance(amount, settlement.balance)) {
    return 'Cash collected cannot be more than the balance still due for this stay.';
  }
  return null;
}
