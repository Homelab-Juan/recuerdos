## Task 20 — Fix Metro wa-sqlite WASM error on web

**Spec section:** 11 (web platform)
**Files modified:** metro.config.js
**Done when:** Web builds without Metro errors. Web still loads and reads data from Convex (degraded mode as planned).
**Depends on:** Task 05

### Prompt
There is a Metro bundler error on web:

  Unable to resolve module ./wa-sqlite/wa-sqlite.wasm from node_modules/expo-sqlite/web/worker.ts

expo-sqlite SDK 56 attempts to import wa-sqlite.wasm internally on web. This is a known issue — the WASM file is not shipped with the package. Web support for expo-sqlite is not available in Phase 1 (web reads from Convex as planned).

Fix: exclude expo-sqlite from the web bundle entirely at the Metro resolver level.

Update metro.config.js:
```javascript
const { getDefaultConfig } = require('expo/metro-config')
const { withNativewind } = require('nativewind/metro')

const config = getDefaultConfig(__dirname)

// Exclude expo-sqlite from web bundle.
// Web uses Convex directly in Phase 1 — expo-sqlite is native only.
const defaultResolver = config.resolver.resolveRequest
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === 'web' && moduleName === 'expo-sqlite') {
    return { type: 'empty' }
  }
  if (defaultResolver) {
    return defaultResolver(context, moduleName, platform)
  }
  return context.resolveRequest(context, moduleName, platform)
}

module.exports = withNativewind(config)
```

Note: preserve the existing withNativewind wrapper and any other existing config in metro.config.js — only add the resolveRequest block, do not replace the whole file.

After applying: run the web build and verify the Metro error is gone. Verify the app loads on web and finance data is visible (reading from Convex). Native (iOS/Android) must still work — the resolver only intercepts platform === 'web'.
