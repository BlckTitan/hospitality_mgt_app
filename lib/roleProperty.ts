/** System roles are shared. A custom role with a property is offered only at that property. */
export function roleFitsProperty(
  role: { isSystemRole?: boolean; propertyId?: string },
  propertyId: string,
): boolean {
  if (!propertyId || role.isSystemRole || !role.propertyId) return true;
  return role.propertyId === propertyId;
}
