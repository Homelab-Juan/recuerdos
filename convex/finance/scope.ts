export type FinanceScope = "personal" | "group" | "all" | "shared";

export type ScopeArgs = {
  scope: FinanceScope;
};

export function normalizeScopeArgs(args: ScopeArgs): ScopeArgs {
  return args;
}

export function isSharedScope(scope: FinanceScope): boolean {
  return scope === "shared";
}
