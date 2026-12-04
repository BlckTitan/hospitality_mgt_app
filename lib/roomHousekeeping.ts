export function roomSaleNote(room: { isReady?: boolean; housekeepingPhase?: string }) {
  if (room.isReady !== false) return '';
  if (room.housekeepingPhase === 'awaiting-inspection') return ', awaiting inspection';
  return ', not ready';
}
