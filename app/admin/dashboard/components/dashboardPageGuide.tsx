'use client';

import { GuideSection, PageGuide } from '../../../../shared/pageGuide';

export const DASHBOARD_GUIDE_ID = 'dashboard';

const SECTIONS: GuideSection[] = [
  {
    id: 'period',
    title: 'P&L / RevPAR',
    body: 'These figures follow the day, week, month, or year you select for this property.',
  },
  {
    id: 'occupancy',
    title: 'Occupancy',
    body: 'Nights a guest has already stayed, divided by nights you could have sold, through today when the selected period is still open. A confirmed booking that has not checked in is on the books, not occupied. A short stay is not a sold night. Past dates count every active room. Rooms out of order or in maintenance are left out of today and later dates.',
  },
  {
    id: 'adr',
    title: 'ADR',
    body: 'The average agreed price of a night the guest kept. A discount is a lower nightly rate, so this matches the folio.',
  },
  {
    id: 'revpar',
    title: 'RevPAR',
    body: 'Room revenue per available night. Empty rooms and low rates both pull it down even when ADR looks fine.',
  },
  {
    id: 'trevpar',
    title: 'TRevPAR',
    body: 'RevPAR plus short stays, beverages, and the restaurant. A wide gap above RevPAR means the outlets are carrying the property.',
  },
  {
    id: 'gop',
    title: 'GOP',
    body: 'Revenue minus expenses. The number turns red when the period lost money.',
  },
  {
    id: 'goppar',
    title: 'GOPPAR',
    body: 'Gross operating profit per available night. It turns red when the period lost money.',
  },
  {
    id: 'gop-margin',
    title: 'GOP margin',
    body: 'Profit as a share of revenue.',
  },
  {
    id: 'labor',
    title: 'Labor cost',
    body: 'Payroll dated in the period as a share of revenue. Watch it when it rises and sales do not.',
  },
  {
    id: 'trend',
    title: 'Revenue and expenditure',
    body: 'The two lines follow the period you select. A day shows the 14 days through that day. A week or month shows each day. A year shows each month. Revenue is rooms, short stays, beverages, and the restaurant. Expenditure is the expense ledger. Net is revenue minus expenditure.',
  },
  {
    id: 'revenue-mix',
    title: 'Revenue sources',
    body: 'Each slice is that source’s share of revenue for the selected period: rooms, short stays, beverages, and the restaurant. The largest slice is the main source. It uses the same totals as the revenue table.',
  },
  {
    id: 'expenditure-mix',
    title: 'Expenditure',
    body: 'Each slice is that category’s share of the expense ledger for the selected period, including custom categories. The largest slice is where most of the money went. It uses the same totals as the expenses table.',
  },
  {
    id: 'weekdays',
    title: 'Weekday charts',
    body: 'These name the strongest day for rooms, bar, and food. A weekday that stays weak is where to look at price, staffing, or promotion.',
  },
  {
    id: 'billing',
    title: 'Billing charts',
    body: 'Quota is each bill’s share of annual cost: the latest captured amount, or the expected amount, with weekly bills counted 52 times and monthly bills 12 times. Price over time is the captured amount of each bill by period.',
  },
  {
    id: 'turnover',
    title: 'Staff turnover',
    body: 'Turnover is the people who left in the month or year you select, as a share of everyone who was employed at any point in that period. Hired uses each person’s start date. Headcount is who is employed now, including people on leave. A dash means nobody was employed in the period.',
  },
  {
    id: 'watch',
    title: 'What to act on',
    body: 'Red means act now: overdue housekeeping, low stock, beverage reorder alerts, and overdue bills. Also watch waste and comps, bar stock sheets still open, and a high restaurant food-cost share. The amber list is maintenance coming due.',
  },
];

export function DashboardPageGuide() {
  return <PageGuide guideId={DASHBOARD_GUIDE_ID} sections={SECTIONS} />;
}
