'use client';

import { PageGuide } from '../../../../shared/pageGuide';

type GuidePage = 'hub' | 'occupancy' | 'summary' | 'room-types' | 'rooms' | 'reservations' | 'guests';

const DESCRIPTIONS: Record<GuidePage, string> = {
  hub: 'Lodging overview for roles with reports access: shift close, trends, room and staff results, and the month chart. Short-stay and retainer reminders are on this page and on Reservations. Housekeeping readiness is inferred from open tasks — room status is not dirty or cleaning.',
  occupancy:
    'Month tape chart of nights by room. Color is checked-in, confirmed, pending, short stay, or blocked (out-of-order / maintenance). A short stay is a 1–7 hour visit and does not count as a sold night. An amber dot means open housekeeping; Not ready means an open checkout-clean. Click a stay to open the reservation. Filter by room type. Occupancy % counts confirmed and in-house nights, not pending holds or short stays.',
  summary:
    'Lodging results for this property. Pick a date, then Day, Week, Month, or Year. Earned revenue is the agreed room charge for nights a guest has already stayed, through today. Confirmed nights still ahead are on the books and are kept out of lodging revenue, occupancy, ADR, and RevPAR. A guest who leaves early is charged only for the nights kept, and those nights can be sold again. Short stays earn their package price on the arrival day and are not sold nights. Collected is reservation money taken at the desk, each payment on one shift. Booked value is the full price of stays sold in the period, including nights that fall later. Past dates count every active room. A room that is out of order or in maintenance is left out of today and later dates.',
  'room-types':
    'Categories such as Standard or Deluxe: max guests, nightly base rate, short-stay prices for 1–7 hours, and amenities. Description in the list is a short two-line column. The 1-hour price is charged as entered here. Prices for 2 hours and longer are a starting amount the desk can change. A blank 1-hour price is not sold. Create a type before you add rooms. You cannot delete a type that still has rooms. Receptionists see the list without edit or delete, and the add button is disabled.',
  rooms:
    'Physical inventory. Status is available, occupied, out-of-order, or maintenance — not dirty or cleaning. Readiness comes from open housekeeping. Occupied is set on check-in, not when a future stay is confirmed. Floor and room number are required; numbers must be unique in the property. Receptionists see the list without edit or delete, and the add button is disabled.',
  reservations:
    'Reminders above the list show short stays ending within the hour and overnight guests near checkout. Book an overnight stay or a short stay of 1–7 hours. Overnight checkout is 12:00 PM on the departure date, and that morning is not an extra night. A 1-hour stay uses the room type’s price. A stay of 2 hours or longer uses the price entered on the booking. A short stay does not take the night. A room reserved for an overnight stay is not offered for a short stay on those nights, including the morning of arrival. Filter the list by status: pending, confirmed, checked in, checked out, or cancelled. Search for an existing guest or create one inline. Choosing a guest fills their name and contact details, and you can change those before you save. Then save as pending or confirmed. The receptionist on duty is recorded on the booking. An administrator chooses any receptionist at the property from the dropdown, including someone who is not on duty. The administrator is not in that list. An administrator can book a check-in that has already passed; a receptionist cannot. Use Confirm, Check in, Check out, or Cancel — do not pick status from a dropdown. Check-in occupies the room. Cash taken at check-in settles the room, and a balance left at zero is removed from the stay charge instead of remaining as a fee. Check-out frees the room, collects food, extra nights, and any balance still due, and opens a checkout-clean. Mark an overnight guest as “may extend” when their length of stay is uncertain. Any amount collected needs evidence: cash attestation at the desk, or a receipt / transfer file for other methods. Guest count cannot exceed the room type’s max.',
  guests:
    'Guest profiles (CRM). Enrich photo, loyalty, contact details, occupation, and state of origin here. Spouse biodata is optional and opens from a checkbox. Use Book stay to open a new reservation with that guest selected. You cannot delete a guest who still has a reservation.',
};

export function RoomPageGuide({ page }: { page: GuidePage }) {
  return <PageGuide text={DESCRIPTIONS[page]} />;
}
