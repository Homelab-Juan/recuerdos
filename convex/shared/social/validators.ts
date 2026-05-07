import { v } from "convex/values";

export const entityRootValidator = v.object({
  domainId: v.string(),
  entityType: v.string(),
  entityId: v.string(),
});
