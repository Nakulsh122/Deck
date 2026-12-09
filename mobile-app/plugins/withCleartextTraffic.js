const { withAndroidManifest, AndroidConfig } = require('@expo/config-plugins');

/**
 * Ensures android:usesCleartextTraffic="true" is set on <application>
 * so standalone Android APKs can connect to ws:// on the local Wi-Fi.
 */
module.exports = function withCleartextTraffic(config) {
  return withAndroidManifest(config, (config) => {
    const mainApplication = AndroidConfig.Manifest.getMainApplicationOrThrow(
      config.modResults
    );
    mainApplication.$['android:usesCleartextTraffic'] = 'true';
    return config;
  });
};
