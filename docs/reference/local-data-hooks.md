# Local data hooks

Use `useStaleWhileRevalidate` for repository-backed reads. Pass a stable query
and a `resourceKey` identifying the record or screen identity. `refreshKey` is
for invalidation only; it reruns the query without clearing the current data.

```ts
const query = useCallback(() => repository.list(userId), [userId]);
const { data, isLoading, isRefreshing, error, refetch } =
  useStaleWhileRevalidate(query, { resourceKey: userId, refreshKey });
```

`isLoading` is true until the first successful result (including an empty or
`null` result). Refreshes retain the last result and expose `isRefreshing`.
Failures retain that result and expose `error`; `onError` receives the original
unknown error. Disabled hooks do not query. A newer request wins, preventing
out-of-order results from replacing current data.

Screens should use `isLoading` only for the full-screen loading state; use
`isRefreshing` for an inline indicator.
