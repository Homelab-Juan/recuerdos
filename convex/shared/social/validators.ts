import { v } from "convex/values";

export const entityRefValidator = v.object({
  domainId: v.string(),
  entityType: v.string(),
  entityId: v.string(),
  ownerId: v.id("users"),
});

export const entityRootValidator = v.object({
  domainId: v.string(),
  entityType: v.string(),
  entityId: v.string(),
});

export const groupGrantScopeValidator = v.union(
  v.object({ type: v.literal("domain"), domainId: v.string() }),
  v.object({ type: v.literal("entity"), root: entityRootValidator }),
);

export const accessResolutionRequestValidator = v.object({
  requesterId: v.id("users"),
  ownerId: v.id("users"),
  root: entityRootValidator,
  contract: v.any(),
  requiredCapabilities: v.optional(v.array(v.string())),
});
