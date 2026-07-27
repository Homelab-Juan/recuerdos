const { withEntitlementsPlist } = require('@expo/config-plugins');

module.exports = function withMemoryEntitlements(config) {
  return withEntitlementsPlist(config, (config) => {
    config.modResults['com.apple.developer.kernel.extended-virtual-addressing'] = true;
    config.modResults['com.apple.developer.kernel.increased-memory-limit'] = true;
    return config;
  });
};
