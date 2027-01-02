const fs = require('node:fs');
const path = require('node:path');
const { withAndroidManifest, withDangerousMod } = require('expo/config-plugins');

/**
 * Expo Config Plugin configuring Android TV (Leanback):
 * - Declares android.software.leanback (required=false) & touchscreen (required=false)
 * - Adds android:banner="@drawable/tv_banner" to <application>
 * - Adds android.intent.category.LEANBACK_LAUNCHER and landscape orientation to MainActivity
 * - Copies assets/tv-banner.png into android/app/src/main/res/drawable/tv_banner.png
 */
function withAndroidTv(config) {
  config = withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest;

    // 1. Add Leanback + optional touchscreen uses-feature tags
    const usesFeatures = manifest['uses-feature'] || [];
    const ensureFeature = (name, required) => {
      const existing = usesFeatures.find((f) => f.$?.['android:name'] === name);
      if (existing) {
        existing.$['android:required'] = String(required);
      } else {
        usesFeatures.push({
          $: {
            'android:name': name,
            'android:required': String(required),
          },
        });
      }
    };
    ensureFeature('android.software.leanback', false);
    ensureFeature('android.hardware.touchscreen', false);
    manifest['uses-feature'] = usesFeatures;

    // 2. Set android:banner on <application>
    const app = manifest.application?.[0];
    if (app) {
      app.$ = app.$ || {};
      app.$['android:banner'] = '@drawable/tv_banner';

      // 3. Add LEANBACK_LAUNCHER category + landscape orientation to MainActivity
      const activities = app.activity || [];
      const mainActivity =
        activities.find((a) => String(a.$?.['android:name'] || '').endsWith('MainActivity')) ||
        activities[0];

      if (mainActivity) {
        mainActivity.$ = mainActivity.$ || {};
        mainActivity.$['android:screenOrientation'] = 'landscape';

        const intentFilters = mainActivity['intent-filter'] || [];
        let launcherFilter = intentFilters.find((f) =>
          (f.action || []).some((a) => a.$?.['android:name'] === 'android.intent.action.MAIN')
        );
        if (!launcherFilter) {
          launcherFilter = {
            action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
            category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }],
          };
          intentFilters.push(launcherFilter);
        }

        const categories = launcherFilter.category || [];
        const hasLeanback = categories.some(
          (c) => c.$?.['android:name'] === 'android.intent.category.LEANBACK_LAUNCHER'
        );
        if (!hasLeanback) {
          categories.push({
            $: { 'android:name': 'android.intent.category.LEANBACK_LAUNCHER' },
          });
        }
        launcherFilter.category = categories;
        mainActivity['intent-filter'] = intentFilters;
      }
    }

    return mod;
  });

  // 4. Copy 320x180 TV banner drawable into Android res/drawable/
  config = withDangerousMod(config, [
    'android',
    async (mod) => {
      const srcBanner = path.join(mod.modRequest.projectRoot, 'assets', 'tv-banner.png');
      const dstDir = path.join(
        mod.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'res',
        'drawable'
      );
      const dstBanner = path.join(dstDir, 'tv_banner.png');
      if (fs.existsSync(srcBanner)) {
        fs.mkdirSync(dstDir, { recursive: true });
        fs.copyFileSync(srcBanner, dstBanner);
      }
      return mod;
    },
  ]);

  return config;
}

module.exports = withAndroidTv;
