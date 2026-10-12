const { withGradleProperties } = require('expo/config-plugins');

/** Match scripts/build-android.sh for EAS store builds; keep emulator builds unchanged. */
module.exports = function withReleaseArchitectures(config) {
  if (process.env.EAS_BUILD_PROFILE !== 'production') return config;
  return withGradleProperties(config, (cfg) => {
    cfg.modResults = cfg.modResults.filter(
      (entry) => entry.type !== 'property' || entry.key !== 'reactNativeArchitectures',
    );
    cfg.modResults.push({ type: 'property', key: 'reactNativeArchitectures', value: 'armeabi-v7a,arm64-v8a' });
    return cfg;
  });
};
