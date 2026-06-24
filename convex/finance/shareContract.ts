import type { Id } from "../_generated/dataModel";
import type { DomainShareContract, EntityRef, ResolvedGrant } from "../shared/social";
import {
    FINANCE_SHARE_DOMAIN_ID,
    FINANCE_SHARE_MAX_DEPTH,
    FINANCE_SHARE_MAX_FANOUT,
    flattenFinanceVisibleEntities,
    resolveFinanceVisibleEntities,
    type FinanceShareTraversalLookup,
} from "./shareTraversal";

export const FINANCE_CONTRACT_BOUNDS = {
  maxDepth: FINANCE_SHARE_MAX_DEPTH,
  maxFanout: FINANCE_SHARE_MAX_FANOUT,
  maxVisibleEntities: 1 + FINANCE_SHARE_MAX_FANOUT * 7,
} as const;

export interface FinanceReadProjectionPartition {
  ownerId: Id<"users">;
  account: EntityRef[];
  transactions: EntityRef[];
  categories: EntityRef[];
  loans: EntityRef[];
  recurring: EntityRef[];
  budgetRules: EntityRef[];
  goals: EntityRef[];
  stores: EntityRef[];
  budgets: EntityRef[];
}

export interface FinanceReadProjection {
  domainId: typeof FINANCE_SHARE_DOMAIN_ID;
  requesterId: Id<"users">;
  partitions: FinanceReadProjectionPartition[];
}

function groupEntitiesByOwner(entities: readonly EntityRef[]): FinanceReadProjectionPartition[] {
  const partitions = new Map<Id<"users">, FinanceReadProjectionPartition>();

  for (const entity of entities) {
    const current = partitions.get(entity.ownerId) ?? {
      ownerId: entity.ownerId,
      account: [],
      transactions: [],
      categories: [],
      loans: [],
      recurring: [],
      budgetRules: [],
      goals: [],
      stores: [],
      budgets: [],
    };

    if (entity.entityType === "account") {
      current.account.push(entity);
    } else if (entity.entityType === "transaction") {
      current.transactions.push(entity);
    } else if (entity.entityType === "category") {
      current.categories.push(entity);
    } else if (entity.entityType === "loan") {
      current.loans.push(entity);
    } else if (entity.entityType === "recurring") {
      current.recurring.push(entity);
    } else if (entity.entityType === "budget_rule") {
      current.budgetRules.push(entity);
    } else if (entity.entityType === "goal") {
      current.goals.push(entity);
    } else if (entity.entityType === "store") {
      current.stores.push(entity);
    } else if (entity.entityType === "budget") {
      current.budgets.push(entity);
    }

    partitions.set(entity.ownerId, current);
  }

  return Array.from(partitions.values());
}

export function adaptFinanceReadModel(
  entities: readonly EntityRef[],
  requesterId: Id<"users">,
): FinanceReadProjection {
  return {
    domainId: FINANCE_SHARE_DOMAIN_ID,
    requesterId,
    partitions: groupEntitiesByOwner(entities),
  };
}

export type FinanceDomainShareContractDependencies = FinanceShareTraversalLookup;

export function createFinanceDomainShareContract(
  dependencies: FinanceDomainShareContractDependencies,
): DomainShareContract & {
  adaptReadModel(entities: EntityRef[], requesterId: Id<"users">): Promise<FinanceReadProjection>;
} {
  return {
    domainId: FINANCE_SHARE_DOMAIN_ID,
    bounds: FINANCE_CONTRACT_BOUNDS,

    async resolveVisibleEntities(
      grant: ResolvedGrant,
      requesterId: Id<"users">,
    ): Promise<EntityRef[]> {
      const result = await resolveFinanceVisibleEntities(
        grant,
        requesterId,
        dependencies,
        {
          maxDepth: FINANCE_CONTRACT_BOUNDS.maxDepth,
          maxFanout: FINANCE_CONTRACT_BOUNDS.maxFanout,
        },
      );

      return flattenFinanceVisibleEntities(result);
    },

    async adaptReadModel(
      entities: EntityRef[],
      requesterId: Id<"users">,
    ): Promise<FinanceReadProjection> {
      return adaptFinanceReadModel(entities, requesterId);
    },
  };
}
