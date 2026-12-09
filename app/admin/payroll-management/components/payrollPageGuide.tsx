'use client'

import { PageGuide } from '../../../../shared/pageGuide'

type GuidePage =
  | 'hub'
  | 'settings'
  | 'hours'
  | 'time-off'
  | 'payroll'
  | 'payroll-view'
  | 'payslip'
  | 'export';

const DESCRIPTIONS: Record<GuidePage, string> = {
  hub: 'Prepare, approve, and pay staff on a pay cycle. Approve Hours and Time off first. Start payroll, Prepare pay, have another user Approve payroll, Download payment files, and have a third user Mark as paid. The approver cannot release payment.',
  settings: 'Configure how this property pays people. Nigeria uses the 2026 PAYE bands, employee pension at 8% of basic plus housing plus transport, and employer pension at 10%. Staff with no pay cycle use the default cycle. Unpaid time off reduces salary across all calendar days, including weekends. Punctuality grace does not change pay.',
  hours: 'Hours live under Shift Management. Staff sign out on Attendance Tracker (or you finalize an ad-hoc Shift) to create a draft, or record a day with +. Approve before they can be paid. After Prepare pay, included Hours are locked. Recalculate unlocks them only while the Payroll is Draft or Ready to review.',
  'time-off': 'Record Time off against a Time-off type with +, then Approve. Only approved Time off affects pay. Unpaid days reduce salary using every calendar day. Paid days pay an hourly employee for a standard day and do not reduce salary.',
  payroll: 'Start payroll from a Pay cycle with +. Only people on that cycle are included. Staff with no cycle follow the default cycle. Only one open Payroll may overlap a period. Statuses move from Draft to Ready to review, Approved, Payment files ready, then Paid.',
  'payroll-view': 'Prepare pay locks approved Hours, applies weekend and public-holiday premiums, and writes Staff pay. A different user must Approve payroll. A user who did not approve must Mark as paid. That clears wages payable. It does not post a second labor expense.',
  payslip: 'This summary is frozen when the Payroll is approved. Amounts will not change if the staff record is edited later.',
  export: 'The bank CSV lists staff paid by bank. The cash and mobile list is everyone else. Mark as paid on the Payroll after you pay them.',
};

export function PayrollPageGuide({ page }: { page: GuidePage }) {
  return <PageGuide text={DESCRIPTIONS[page]} />;
}
