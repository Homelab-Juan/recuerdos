/**
 * The diary domain.
 *
 * A journal the app builds for the user out of what they actually recorded, kept
 * as a rolling window so it can be read back as memory. The durable, structured
 * sibling of `lib/ai/v2/conversation/memory.ts`: that module holds the live
 * profile and the notes, this one holds the history they accumulate into.
 *
 * Layering, unchanged from the rest of the app: `app/diary.tsx` → this domain →
 * `runAssistantQuery` for reads, `lib/kvStore` for the entries themselves. The
 * domain owns no SQLite handle and imports nothing from `convex/`.
 */
export * from './format';
export * from './journal';
export * from './planning';
export * from './store';
export * from './view';
export * from './components';
export * from './hooks';
