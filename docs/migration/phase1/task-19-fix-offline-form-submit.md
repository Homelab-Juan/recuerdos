## Task 19 — Fix offline form submit not closing popup

**Spec section:** N/A (bug fix)
**Files modified:** the transaction form submit handler (find it by searching for the createTransaction call in domains/finance/)
**Done when:** Creating a transaction with no internet connection closes the popup immediately after tapping save. The write is visible in the list. When connection returns, it appears in Convex.
**Depends on:** Task 14

### Prompt
There is a bug: when saving a transaction offline, the save button stays pressed and the popup never closes.

Root cause: the form submit handler was written expecting Convex's useMutation — which only resolved its promise after server confirmation. The repository now resolves immediately (local write + enqueue). Something in the submit handler is blocking onClose() on a network confirmation that never comes offline.

Steps:
1. Search domains/finance/ for the transaction form submit handler — look for calls to createTransaction or transactionRepository.create wrapped in a try/catch or .then() chain.
2. Find where onClose() or the modal dismiss is called — verify it is called unconditionally after the await resolves, not inside a condition that checks for server confirmation.
3. The correct pattern is:
```typescript
try {
  await createTransaction(payload)  // resolves immediately — local write + enqueue
  onClose()                         // always call this after await resolves
} catch (e) {
  // only show error if the local write itself failed (disk full, schema error, etc.)
  setError(e.message)
}
```
4. Do not add any network check or connectivity guard around onClose(). The write is durable the moment the repository returns — the sync to Convex happens in the background.
5. Apply the same audit to updateTransaction and softDeleteTransaction handlers if they exist in the same form component — they likely have the same issue.
6. Test: turn off wifi, create a transaction, verify popup closes immediately and transaction appears in list. Turn wifi back on, verify transaction appears in Convex dashboard.
