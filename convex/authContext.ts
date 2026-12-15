
import { getAuthContext } from "./lib/rbac";
import { query } from "./lib/functions";

export const getCurrentUserContext = query({
  access: { public: true, reason: "Handler returns its own result when access is missing." },
  args: {},
  handler: async (ctx) => {
    const authContext = await getAuthContext(ctx);
    if (!authContext) {
      return null;
    }

    return {
      userId: authContext.user.externalId,
      roles: authContext.roles,
      propertyId: authContext.propertyIds[0],
      propertyIds: authContext.propertyIds,
      customPermissions: authContext.permissions,
    };
  },
});
