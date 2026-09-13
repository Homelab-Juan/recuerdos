const { getDefaultConfig } = require("expo/metro-config");
const { withNativewind } = require("nativewind/metro");
const path = require("path");

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);
config.resolver.assetExts.push('wasm');

// Dev-only modules that must never ship credentials in production bundles.
// In production (`expo export`, release builds) they resolve to fail-safe
// stubs; in development they resolve normally. This is the build-time
// guarantee behind the dev test login: `__DEV__` guards reachability at
// runtime, this mapping guarantees absence from the artifact.
const DEV_ONLY_MODULES = new Map([
  ['@/lib/auth/devTestLogin', 'lib/auth/devTestLogin.prod-stub.ts'],
]);
const defaultResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (
    process.env.NODE_ENV === 'production' &&
    DEV_ONLY_MODULES.has(moduleName)
  ) {
    return {
      filePath: path.join(__dirname, DEV_ONLY_MODULES.get(moduleName)),
      type: 'sourceFile',
    };
  }
  return defaultResolveRequest
    ? defaultResolveRequest(context, moduleName, platform)
    : context.resolveRequest(context, moduleName, platform);
};

config.server = config.server || {};
config.server.enhanceMiddleware = (metroMiddleware) => {
  return (req, res, next) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
    return metroMiddleware(req, res, next);
  };
};

module.exports = withNativewind(config);
