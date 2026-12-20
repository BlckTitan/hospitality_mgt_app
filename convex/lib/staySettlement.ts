import { MutationCtx, QueryCtx } from '../_generated/server';
import { Doc } from '../_generated/dataModel';

/** Ignore sub-cent differences when comparing money. */
export const MONEY_EPSILON = 0.009;

const ROOM_CHARGE_TYPES = new Set(['fnb_room_charge', 'restaurant_room_charge']);

export function roundMoney(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount * 100) / 100;
}

export type LodgingPayment = {
  amount: number;
  paymentType?: string;
  status?: string;
  paidAt?: number;
  /**
   * false: desk cash recorded on its own, not copied into depositAmount.
   * Missing: older check-in rows, which did copy the amount into the deposit.
   */
  includedInDeposit?: boolean;
};

export type StaySettlement = {
  /** Agreed room charge for the current length of stay. */
  stayCharge: number;
  /** Food and beverage posted to the room. Collected at checkout, not a deposit. */
  incidentals: number;
  /** Money paid before arrival. Desk cash is not included again. */
  deposit: number;
  /** Completed cash, card, or transfer taken at the desk. Counted once. */
  counterReceived: number;
  /** Deposit plus desk collections. */
  covered: number;
  /** Room charge plus incidentals, minus deposit and desk collections. Negative is a credit due. */
  balance: number;
  /** The booking deposit already pays the room charge, and nothing incidental is due. */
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

function isCompleted(payment: LodgingPayment): boolean {
  return payment.status == null || payment.status === 'completed';
}

/**
 * Older check-ins stored the same cash in depositAmount and in a payment.
 * Checkout cash was only a payment. New payments set includedInDeposit to false.
 * A missing flag folds when the payment sits closer to check-in than to checkout.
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
  if (checkedOutAt == null) return true;
  return Math.abs(payment.paidAt - checkedInAt) <= Math.abs(payment.paidAt - checkedOutAt);
}

export function incidentalTotal(payments: LodgingPayment[]): number {
  let total = 0;
  for (const payment of payments) {
    if (!isCompleted(payment)) continue;
    if (!ROOM_CHARGE_TYPES.has(payment.paymentType ?? '')) continue;
    total = roundMoney(total + Math.max(0, payment.amount));
  }
  return total;
}

export function reconcileStay(input: StayMoneyInput): StaySettlement {
  const stayCharge = roundMoney(Math.max(0, input.totalAmount));
  const storedDeposit = roundMoney(Math.max(0, input.depositAmount ?? 0));
  let counter = 0;
  let folded = 0;
  let roomCharges = 0;

  for (const payment of input.payments) {
    if (!isCompleted(payment)) continue;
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

  const deposit = roundMoney(Math.max(0, storedDeposit - folded));
  const covered = roundMoney(deposit + counter);
  const balance = roundMoney(stayCharge + roomCharges - covered);
  const depositCoversStay = deposit + MONEY_EPSILON >= stayCharge && roomCharges <= MONEY_EPSILON;

  return {
    stayCharge,
    incidentals: roomCharges,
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

/**
 * Cash at check-in pays the room balance first. Whatever room balance is not
 * collected is removed from the stay charge, so it is not left on the reservation fee.
 * Food and beverage stay on the folio.
 */
export function checkInRoomSettlement(
  settlement: StaySettlement,
  amountCollected: number,
): { stayCharge: number; writtenOff: number } {
  const amount = roundMoney(Math.max(0, Number.isFinite(amountCollected) ? amountCollected : 0));
  const roomDue = roundMoney(
    Math.max(0, settlement.stayCharge - settlement.deposit - settlement.counterReceived),
  );
  const appliedToRoom = roundMoney(Math.min(amount, roomDue));
  const writtenOff = roundMoney(Math.max(0, roomDue - appliedToRoom));
  return {
    stayCharge: roundMoney(Math.max(0, settlement.stayCharge - writtenOff)),
    writtenOff,
  };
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

export type DeskPaymentSummary = {
  paymentMethod: string;
  transactionRefKind: string | null;
  transactionRefLastDigits: string | null;
};

function isDeskCollection(payment: Doc<'payments'>): boolean {
  if (payment.status !== 'completed') return false;
  if (payment.amount <= 0) return false;
  return !payment.paymentType || payment.paymentType === 'reservation';
}

/** Desk collections for the reservations list: method, plus last 4 digits for card or transfer. */
export async function loadDeskPaymentSummaries(
  ctx: DbCtx,
  reservationId: Doc<'reservations'>['_id'],
): Promise<DeskPaymentSummary[]> {
  const [payments, evidenceRows] = await Promise.all([
    ctx.db
      .query('payments')
      .withIndex('by_reference', (q) =>
        q.eq('referenceType', 'Reservation').eq('referenceId', reservationId),
      )
      .collect(),
    ctx.db
      .query('reservationPaymentDocuments')
      .withIndex('by_reservationId', (q) => q.eq('reservationId', reservationId))
      .collect(),
  ]);
  const evidenceByPayment = new Map(evidenceRows.map((row) => [row.paymentId, row]));
  return payments
    .filter(isDeskCollection)
    .sort((a, b) => (a.paidAt ?? a.createdAt) - (b.paidAt ?? b.createdAt))
    .map((payment) => {
      const evidence = evidenceByPayment.get(payment._id);
      return {
        paymentMethod: payment.paymentMethod,
        transactionRefKind: payment.transactionRefKind ?? evidence?.transactionRefKind ?? null,
        transactionRefLastDigits:
          payment.transactionRefLastDigits ?? evidence?.transactionRefLastDigits ?? null,
      };
    });
}

/**
 * Deposits cannot exceed the room charge, except an unchanged legacy value already stored higher.
 * A 1-hour short stay accepts any non-negative deposit. Pass capAtStay: false.
 */
export function depositAboveStay(
  deposit: number | undefined,
  total: number,
  previous?: number,
  capAtStay = true,
  overCapMessage = 'Deposit cannot be more than the stay charge. Add extra nights from the retainer list after the guest checks in.',
): string | null {
  const amount = deposit ?? 0;
  if (!Number.isFinite(amount) || amount < -MONEY_EPSILON) return 'Deposit cannot be negative';
  if (!capAtStay) return null;
  if (amount <= total + MONEY_EPSILON) return null;
  if (previous !== undefined && amount <= previous + MONEY_EPSILON) return null;
  return overCapMessage;
}

export function collectionRefusal(amount: number, settlement: StaySettlement, when: 'check-in' | 'check-out'): string | null {
  if (!Number.isFinite(amount) || amount < -MONEY_EPSILON) return 'Amount collected cannot be negative';
  if (amount <= MONEY_EPSILON) return null;
  if (settlement.balance <= MONEY_EPSILON) {
    if (settlement.balance < -MONEY_EPSILON) {
      return when === 'check-out'
        ? 'This stay has a credit. Check out without taking more money.'
        : 'This stay is already covered. Check in without taking cash.';
    }
    return when === 'check-in'
      ? 'This stay is already covered by the deposit. Check in without taking cash. Extra nights are added on the retainer list and collected at checkout.'
      : 'Nothing is due. The deposit and cash already taken cover this stay.';
  }
  if (collectionExceedsBalance(amount, settlement.balance)) {
    return 'Cash collected cannot be more than the balance still due for this stay.';
  }
  return null;
}
