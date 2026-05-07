import type { Id } from "../../_generated/dataModel";

import type {
    AccessResolutionResult,
    EntityRef,
    EntityRootRef,
    ResolvedGrant,
} from "./types";

export interface DomainShareContract {
  domainId: string;

  resolveVisibleEntities(
    grant: ResolvedGrant,
    requesterId: Id<"users">,
  ): Promise<EntityRef[]>;

  adaptReadModel(
    entities: EntityRef[],
    requesterId: Id<"users">,
  ): Promise<unknown>;
}

export interface AccessResolutionRequest {
  requesterId: Id<"users">;
  ownerId: Id<"users">;
  root: EntityRootRef;
  contract: DomainShareContract;
  requiredCapabilities?: readonly string[];
}

export interface AccessResolver {
  resolveAccess(
    request: AccessResolutionRequest,
  ): Promise<AccessResolutionResult>;
}
