# Payroll pages — quick guide

Operator guide for the screens under **Payroll**. Schema and design rules live in [payroll-implementation.md](./payroll-implementation.md).

Sidebar: **Payroll** → Payroll, Time off, Payroll settings. **Shift Management** → Department shifts, Rotations, Attendance Tracker, Cover, Shift, Hours, Punctuality.

---

## First-time setup

1. Set **Country** on the property (create, edit, or setup). `NG` seeds the Nigeria pack; anything else uses **generic**.
2. Open **Payroll settings**. If nothing is seeded, choose the country and click **Seed Payroll settings**.
3. Confirm there is a default **Pay cycle**. Add Time-off types, Pay item types, Holidays, and Extra pay rules as needed.
4. On **Staff**, each person who should be paid needs a `staffs` row (login is optional). New staff are created for the property selected on that page. `createStaff` requires that `propertyId` and checks `staff.create` there.

Then the usual cycle is: define department shifts, onboard staff, start/end shift (or finalize an ad-hoc Shift), approve **Hours** / **Time off** → **Start payroll** → **Prepare pay** → someone else **Approve payroll** → **Download payment files** → a user who did not approve **Mark as paid**.

Prepare pay includes only staff on that pay cycle. Nigeria PAYE is the 2026 Fourth Schedule, after 8% employee pension on basic + housing + transport. Employer pension (10%) is a cost, not a deduction from net pay. Salary proration counts every calendar day. Weekend and public-holiday rules are applied when pay is prepared. Mark as paid clears wages payable to cash and does not create another labor expense.

---

## Pages

### Payroll hub — `/admin/payroll-management`

Landing page with links to Payroll, Hours (Shift Management), Time off, and Payroll settings. Use the sidebar for day-to-day work.

### Payroll settings — `/admin/payroll-management/settings`

Who: HR / finance.

- Seed the country pack once per property.
- **Pay cycles**: how often you pay and the cutoff. A Payroll is started from a cycle.
- **Time-off types**: paid vs unpaid. Unpaid approved Time off prorates salary.
- **Pay item types**: housing, PAYE, pension, custom allowances. Statutory rows come from the pack.
- **Holidays** and **Extra pay rules**: used when Hours are classified (OT, weekend, public holiday).
- **Punctuality grace minutes**: how late a start can be and still count as on time (default 5). Does not change pay.

Country cannot change after an approved or paid Payroll.

### Department shifts — `/admin/shift-management/templates`

Who: HR / supervisors who can update staff.

- One default duty per department: a name, the clock it starts, and a length (8 hours, 12 hours, 24 hours, 36 hours, or anything from 15 minutes to 72 hours). A bar is not part of the department shift.
- New staff inherit the default template for their department. If none exists yet, create the shift first.

### Rotations — `/admin/shift-management/rotations`

Who: HR / supervisors who can read staff. Saving a rotation or an assignment needs staff update.

- A rotation is an on/off cycle the property names. Each segment is a length in minutes. Presets cover 1 day on / 1 day off and 1½ days on / 1½ days off.
- Place a person by choosing when their first on-duty begins. A second person on the same rotation starts one segment later so the desk stays covered.
- Staff with no rotation keep their daily department shift. Someone who is off cannot start a shift unless they are covering another person.

### Attendance Tracker — `/admin/shift-management/attendance`

Who: staff with a User login linked to their `staffs` row (My duty); supervisors with `staff.read` / `staff.update` / Hours approve (Today’s floor).

- **My duty** shows today’s expected department shift, or the current rotation occurrence when the person is on one. Logging in does not start work. **Start shift** is allowed only when clock method is **Self**, and only while a rotation is on (covering someone is the exception).
- **Today’s floor** lists who should attend today. **Start for** / **End for** uses server time (same punctuality snapshot). Staff without a phone are clocked here.
- **End shift** finalizes the open session, including one that started on an earlier day, and creates **draft** Hours. A long duty is one session.
- Staff whose clock method is Supervisor or Kiosk cannot start from My duty. Self-clock requires a linked login.

### Cover — `/admin/shift-management/cover`

Who: supervisors who can update staff.

- Pick a date and assign someone else to work that roster day. This changes who should attend, not Hours.
- Blocked if the scheduled person already started a shift or has Hours for that date. The covering person cannot already have a started shift that day.

### Hours — `/admin/shift-management/hours`

Who: supervisors (approve) and staff with login (record).

- **+** records one day’s Hours for a staff member (no shift required).
- **Start shift** / **End shift** on Attendance Tracker, or finalizing an ad-hoc **Shift**, creates a **draft** Hours row (`source = shift`). Still **Approve** before those hours can be paid.
- After **Prepare pay**, included Hours show **Locked for payroll** and cannot be edited until Recalculate (while the Payroll is still Draft / Ready to review).

The old `/admin/payroll-management/hours` URL redirects here.

### Punctuality — `/admin/shift-management/punctuality`

Who: supervisors (`payroll.timesheet.read` or `staff.read`); staff see their own days on **My profile**.

- Week or month of started shifts, scored against the department shift expected start plus grace minutes.
- Team table plus each staff member’s Punctuality tab. This is a report, not a pay deduction.
- Days without a started shift are not scored (no-shows are out of scope until scheduled work days exist).

### Shift — `/admin/shift-management/shift`

Who: employees (own rows) and managers with `staff.read` (every staff member).

- Attendance Tracker Start shift and ad-hoc **+** both write the same `shifts` table. A daily duty is one session per date. A rotation duty is one session that can run across dates. Food & beverage sessions show the bar beside the department.
- Employees see only their own shifts and cannot add, edit, delete, or Finalize.
- Managers see all property shifts. **Finalize** (or End shift) creates draft Hours.

### Time off — `/admin/payroll-management/time-off`

Who: supervisors (approve) and staff with login (record).

- **+** records Time off against a Time-off type.
- Only **approved** Time off affects pay.
- Approved **unpaid** Time off reduces salaried / mixed pay for that period.

### Payroll list — `/admin/payroll-management/payroll`

Who: HR / finance.

- Table of payrolls (period, pay date, status, totals).
- **+** is **Start payroll**: pick a Pay cycle. Period, cutoff, and pay date are copied. Only one open Payroll (Draft or Ready to review) may overlap a period.

Statuses: Draft → Ready to review → Approved → Payment files ready → Paid.

### Payroll (one period) — `/admin/payroll-management/payroll/view?payroll_id=`

Who: HR / finance. Approver must not be the person who started it or last prepared pay.

| Status | Buttons |
|---|---|
| Draft | **Prepare pay** |
| Ready to review | **Recalculate**, **Approve payroll** |
| Approved | **Download payment files**, **Mark as paid** |
| Payment files ready | **Download payment files**, **Mark as paid** |
| Paid | none |

**Prepare pay** also injects approved staff shortage liabilities (`CASH_SHORT` / `STOCK_SHORT` from POS cash-up / Staff liabilities). **Approve payroll** marks those liabilities deducted. Collect or waive under Staff liabilities if recovery should not hit payroll.

**Staff pay** is one row per person: hours, gross, deductions, net, and Pay items. After approve, open **Payslip** on the row.

### Payslip — `/admin/payroll-management/payroll/payslip?payslip_id=`

Frozen summary created on Approve payroll. Staff with login may view their own.

### Payment files — `/admin/payroll-management/payroll/export?payroll_id=`

Bank CSV for `paymentMethod = bank`. Cash / mobile list for everyone else. Generated by **Download payment files**.

### Staff — `/admin/staff`, `/admin/staff/view?staff_id=`, `/admin/staff/myProfile`

People master (`staffs` only). New staff are stored on the property selected on `/admin/staff`. The form sends that `propertyId`. They get an employee number, employment type, opening Pay history, onboarding checklist, and the default department shift. Change bank / pay type via Pay history before you rely on payment files. Link a User login to Staff before they can use Attendance Tracker or My profile. Terminate hides the row from the default list; it does not hard-delete. Supervisors do not see salary, tax ID, or bank.

---

## Who can do what

| Role | Typical access |
|---|---|
| Administrator, Director, GM, Finance, HR | Full payroll. Two different users still required to prepare vs approve. |
| Supervisor / Assistant Manager | Hours and Time off approve for **direct reports**; Department shifts and Cover (`staff.update`). No compensation fields. Payroll runs, other people's payslips, and payroll employee setup stay closed. |
| Staff with a User login | My profile; Attendance Tracker Start/End shift; own Shift rows; own Hours / Time off create; own Payslip; propose contact/bank/emergency edits. |
| Other operational roles | No payroll screens. |

Permission keys stay technical (`payroll.run.approve`, `payroll.timesheet.read`). Screens use Payroll, Hours, Time off, Department shifts, Attendance Tracker, Cover, and Shift — never table identifiers like `staffPay`.
