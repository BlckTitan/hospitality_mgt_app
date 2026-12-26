'use client'

import { PageGuide } from './pageGuide'

type GuidePage =
  | 'housekeeping'
  | 'housekeeping-edit'
  | 'maintenance'
  | 'maintenance-edit'
  | 'inventory'
  | 'inventory-edit'
  | 'mine'
  | 'templates';

const DESCRIPTIONS: Record<GuidePage, string> = {
  housekeeping:
    'Supervisors create checkout, stayover, deep-clean, or inspection work with + and assign a lead. A receptionist uses + to request work for a room, with a note and no staff chosen; it lands on Unassigned. Open is the working list. Marking a checkout, stayover, or deep clean as cleaned takes it off Open and leaves an inspection. Done keeps finished tasks. Unassigned, Mine, and Overdue show open work only. Any assignee may start; only the lead or a supervisor can complete. Each task stays linked to the reservation for that room. Occupied follows the checked-in stay. Passing a vacant-room inspection leaves the room available for front desk. Front desk treats a vacant room as unready while a clean or inspection is still open.',
  'housekeeping-edit':
    'Update type, lead, helpers, and status. Any assignee may start. Only the lead or a supervisor can complete or skip — skip requires notes. Completing a checkout task updates Room last cleaned.',
  maintenance:
    'Create a work order with +. Add a description, a due date, estimated cost, and any parts purchased for the job. Schedule a repeat, such as every month or every 3 months, and a reminder appears when that date is close. Name a staff lead (and optional helpers) plus an optional vendor. Filter Unassigned, Mine, Overdue, or Due soon.',
  'maintenance-edit':
    'Start, complete, or cancel this order. Update the description, due date, cost, purchased items, and schedule. Any assignee may start; only the lead or a supervisor can complete. Cancel requires notes. Completing a repeating schedule creates the next visit.',
  inventory:
    'Restock when quantity hits the reorder point, or putaway when a purchase order is received. Create with + — putaway needs a received PO. Completing restock does not raise a purchase order.',
  'inventory-edit':
    'Start or complete this restock or putaway. Any assignee may start; only the lead or a supervisor can complete. Cancel requires notes.',
  mine:
    'Work assigned to you as lead or helper across housekeeping, maintenance, and inventory. Open a row to start or complete it.',
  templates:
    'Save a checklist per module and type (for example checkout or putaway). New work copies these steps; later template edits do not change open tasks.',
};

export function TaskAssignmentPageGuide({ page }: { page: GuidePage }) {
  return <PageGuide text={DESCRIPTIONS[page]} />;
}
