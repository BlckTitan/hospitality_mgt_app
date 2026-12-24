import { localDayBounds } from './billingPeriods';
import { roundMoney } from './staySettlement';
import {
  OVERNIGHT_CHECKOUT_CLOCK,
  addDateKey,
  eachOvernightNightKey,
  isShortStay,
  overnightNightCount,
  stayCalendarKey,
} from './stays';
import { zonedWallTimeToUtc } from './rotation';

/** A night already kept by a checked-in or checked-out guest. */
export type LodgingPostingKind = 'earned-room' | 'earned-short' | 'books-room' | 'books-short';

type LodgingStay = {
  status: string;
  stayKind?: string;
  rate: number;
  totalAmount: number;
  checkInDate: number;
  checkOutDate: number;
  checkedOutAt?: number;
};

/**
 * Agreed price of one night. When the folio total matches rate × nights, the
 * rate is that price. When the total was discounted, the discount is spread
 * across the nights so reports match the bill.
 */
export function agreedNightly(totalAmount: number, rate: number, stayNights: number): number {
  const nights = Math.max(1, stayNights);
  if (!(totalAmount > 0)) return rate > 0 ? rate : 0;
  if (rate > 0 && Math.abs(roundMoney(rate * nights) - roundMoney(totalAmount)) <= 0.02) {
    return rate;
  }
  return totalAmount / nights;
}

export function overnightTotal(rate: number, nights: number): number {
  return roundMoney(Math.max(0, rate) * Math.max(0, nights));
}

export function eachDateKey(startKey: string, endKey: string, cap = 4000): string[] {
  const keys: string[] = [];
  let cursor = startKey;
  while (cursor < endKey && keys.length < cap) {
    keys.push(cursor);
    cursor = addDateKey(cursor, 1);
  }
  return keys;
}

/** Past dates count every active room. Today and later also skip rooms blocked now. */
export function roomSellsOnDate(
  room: { isActive: boolean; status: string },
  dateKey: string,
  todayKey: string,
): boolean {
  if (!room.isActive) return false;
  if (dateKey < todayKey) return true;
  return room.status !== 'out-of-order' && room.status !== 'maintenance';
}

export function countAvailableRoomNights(
  rooms: Array<{ isActive: boolean; status: string }>,
  startKey: string,
  endKey: string,
  todayKey: string,
): number {
  let total = 0;
  for (const key of eachDateKey(startKey, endKey)) {
    for (const room of rooms) {
      if (roomSellsOnDate(room, key, todayKey)) total += 1;
    }
  }
  return total;
}

/** Current periods stop at tomorrow so occupancy counts nights through today. */
export function occupancyWindowEnd(startKey: string, endKey: string, todayKey: string): string {
  const tomorrow = addDateKey(todayKey, 1);
  if (startKey <= todayKey && endKey > tomorrow) return tomorrow;
  return endKey;
}

/**
 * Early checkout releases the unused nights. The departure morning is noon on
 * the property-local day the guest left. Leaving on the arrival date still
 * earns that night, because the room was not sold to anyone else.
 */
export function shortenOvernightToDeparture(input: {
  checkInDate: number;
  checkOutDate: number;
  checkedOutAt: number;
  rate: number;
  totalAmount: number;
  timeZone: string;
}): { checkOutDate: number; totalAmount: number; rate: number; shortened: boolean } {
  const arrivalKey = stayCalendarKey(input.checkInDate, input.timeZone);
  const bookedKey = stayCalendarKey(input.checkOutDate, input.timeZone);
  const actualKey = stayCalendarKey(input.checkedOutAt, input.timeZone);
  if (actualKey >= bookedKey) {
    return {
      checkOutDate: input.checkOutDate,
      totalAmount: input.totalAmount,
      rate: input.rate,
      shortened: false,
    };
  }
  const newKey = actualKey <= arrivalKey ? addDateKey(arrivalKey, 1) : actualKey;
  const newCheckOut =
    zonedWallTimeToUtc(`${newKey}T${OVERNIGHT_CHECKOUT_CLOCK}`, input.timeZone) ?? input.checkOutDate;
  const bookedNights = Math.max(1, overnightNightCount(input.checkInDate, input.checkOutDate, input.timeZone));
  const nightly = agreedNightly(input.totalAmount, input.rate, bookedNights);
  const newNights = Math.max(1, overnightNightCount(input.checkInDate, newCheckOut, input.timeZone));
  const nextTotal = roundMoney(nightly * newNights);
  const nextRate = roundMoney(nightly);
  const changed =
    newCheckOut !== input.checkOutDate ||
    nextTotal !== roundMoney(input.totalAmount) ||
    nextRate !== roundMoney(input.rate);
  if (!changed) {
    return {
      checkOutDate: input.checkOutDate,
      totalAmount: input.totalAmount,
      rate: input.rate,
      shortened: false,
    };
  }
  return { checkOutDate: newCheckOut, totalAmount: nextTotal, rate: nextRate, shortened: true };
}

function recognizeStay(stay: LodgingStay, timeZone: string): LodgingStay {
  if (stay.status !== 'checked-out' || stay.checkedOutAt == null || isShortStay(stay)) return stay;
  const next = shortenOvernightToDeparture({
    checkInDate: stay.checkInDate,
    checkOutDate: stay.checkOutDate,
    checkedOutAt: stay.checkedOutAt,
    rate: stay.rate,
    totalAmount: stay.totalAmount,
    timeZone,
  });
  if (!next.shortened) return stay;
  return { ...stay, checkOutDate: next.checkOutDate, totalAmount: next.totalAmount, rate: next.rate };
}

function overnightClass(status: string, nightKey: string, todayKey: string): 'earned' | 'books' | null {
  if ((status === 'checked-in' || status === 'checked-out') && nightKey <= todayKey) return 'earned';
  if (status === 'confirmed' && nightKey >= todayKey) return 'books';
  if (status === 'checked-in' && nightKey > todayKey) return 'books';
  return null;
}

function shortClass(status: string, arrivalKey: string, todayKey: string): 'earned' | 'books' | null {
  if ((status === 'checked-in' || status === 'checked-out') && arrivalKey <= todayKey) return 'earned';
  if (status === 'confirmed' && arrivalKey >= todayKey) return 'books';
  return null;
}

/** Post each earned night and each still-booked night inside the window. A short stay posts once, on its arrival business date. */
export function eachLodgingPosting(
  stay: LodgingStay,
  timeZone: string,
  todayKey: string,
  startKey: string,
  endKey: string,
  onPost: (dateKey: string, amount: number, kind: LodgingPostingKind) => void,
): void {
  if (stay.status === 'pending' || stay.status === 'cancelled') return;
  const recognized = recognizeStay(stay, timeZone);
  if (isShortStay(recognized)) {
    const key = localDayBounds(recognized.checkInDate, timeZone).dateKey;
    if (key < startKey || key >= endKey) return;
    const kind = shortClass(recognized.status, key, todayKey);
    if (!kind) return;
    onPost(key, recognized.totalAmount, kind === 'earned' ? 'earned-short' : 'books-short');
    return;
  }
  const nightKeys = eachOvernightNightKey(recognized.checkInDate, recognized.checkOutDate, timeZone);
  const nightly = agreedNightly(recognized.totalAmount, recognized.rate, nightKeys.length);
  for (const key of nightKeys) {
    if (key < startKey || key >= endKey) continue;
    const kind = overnightClass(recognized.status, key, todayKey);
    if (!kind) continue;
    onPost(key, nightly, kind === 'earned' ? 'earned-room' : 'books-room');
  }
}
