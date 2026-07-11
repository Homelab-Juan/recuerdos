## Task 18 — Replace MMKV with expo-secure-store for auth storage

**Spec section:** N/A (dependency cleanup)
**Files modified:** lib/mmkv.ts, package.json
**Files deleted:** none (remove react-native-mmkv from package.json only)
**Done when:** App boots, login/logout works, react-native-mmkv no longer appears in npm ls
**Depends on:** Task 17

### Prompt
Replace the MMKV dependency with expo-secure-store for auth token storage.

Current state: lib/mmkv.ts implements a StorageLike adapter using react-native-mmkv for Convex Auth. useCachedQuery also used MMKV for query caching but that hook is now dead code after Phase 1.

Steps:
1. Rewrite lib/mmkv.ts to implement the same StorageLike interface using expo-secure-store (already installed at ^56.0.4). expo-secure-store API: SecureStore.getItemAsync(key), SecureStore.setItemAsync(key, value), SecureStore.deleteItemAsync(key). All async — wrap in a synchronous-compatible adapter if Convex Auth requires sync access, otherwise use the async version.
2. Check if @convex-dev/auth requires a sync or async StorageLike — read node_modules/@convex-dev/auth/src/react/index.tsx to confirm the interface.
3. Remove react-native-mmkv from package.json dependencies and run npm install.
4. Search the codebase for any remaining imports of react-native-mmkv or @/lib/mmkv — fix any that are now dead (useCachedQuery imports MMKV directly, that file can be cleaned up or left as dead code for Phase 3 cleanup).
5. Verify login and logout still work on device.
