/**
 * Shared navigation destinations for imperative `router.push/replace` calls.
 * Centralizes deep-link strings so call sites stay in sync (typedRoutes
 * still validates the literal at each call site).
 */
export const USER_SETTINGS_ROUTE = '/settings/user' as const;
