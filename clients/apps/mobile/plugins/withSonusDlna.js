const fs = require('node:fs');
const path = require('node:path');
const {
  withAppBuildGradle,
  withDangerousMod,
  withMainApplication,
  withProjectBuildGradle,
} = require('@expo/config-plugins');

/**
 * Expo Config Plugin that:
 * 1. Copies `SonusDlnaModule.kt` and `SonusDlnaPackage.kt` into the Android project
 *    and registers `SonusDlnaPackage` in `MainApplication.kt`.
 * 2. Fixes the `react-native-google-cast` Expo 52 Gradle issue where `safeExtGet(...)`
 *    is referenced in `app/build.gradle` without being defined, and pins a stable Cast SDK version.
 */
function withSonusDlna(config) {
  config = withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const projectRoot = modConfig.modRequest.projectRoot;
      const srcDir = path.join(projectRoot, 'native', 'android');
      const destDir = path.join(
        modConfig.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'java',
        'com',
        'sonus',
        'mobile'
      );

      fs.mkdirSync(destDir, { recursive: true });
      for (const fileName of ['SonusDlnaModule.kt', 'SonusDlnaPackage.kt']) {
        const src = path.join(srcDir, fileName);
        const dest = path.join(destDir, fileName);
        if (fs.existsSync(src)) {
          fs.copyFileSync(src, dest);
        }
      }
      return modConfig;
    },
  ]);

  config = withMainApplication(config, (modConfig) => {
    let contents = modConfig.modResults.contents;
    if (!contents.includes('SonusDlnaPackage()')) {
      contents = contents.replace(
        'val packages = PackageList(this).packages',
        'val packages = PackageList(this).packages\n            packages.add(SonusDlnaPackage())'
      );
      modConfig.modResults.contents = contents;
    }
    return modConfig;
  });

  config = withProjectBuildGradle(config, (modConfig) => {
    let contents = modConfig.modResults.contents;
    contents = contents.replace(
      /castFrameworkVersion\s*=\s*["']\+["']/g,
      'castFrameworkVersion = "21.5.0"'
    );
    if (!contents.includes('sonus-pinned-androidx-cast-versions')) {
      const resolutionBlock = `
// sonus-pinned-androidx-cast-versions (compatible with compileSdk 35 / AGP 8.6)
allprojects {
    configurations.all {
        resolutionStrategy {
            force "com.google.android.gms:play-services-cast-framework:21.5.0"
            force "androidx.mediarouter:mediarouter:1.7.0"
            force "androidx.core:core:1.15.0"
            force "androidx.core:core-ktx:1.15.0"
        }
    }
}
`;
      contents = `${contents.trimEnd()}\n${resolutionBlock}`;
    }
    modConfig.modResults.contents = contents;
    return modConfig;
  });

  config = withAppBuildGradle(config, (modConfig) => {
    let contents = modConfig.modResults.contents;
    contents = contents.replace(
      /\$\{safeExtGet\(['"]castFrameworkVersion['"],\s*['"][^'"]*['"]\)\}/g,
      "${rootProject.ext.has('castFrameworkVersion') ? rootProject.ext.castFrameworkVersion : '21.5.0'}"
    );
    modConfig.modResults.contents = contents;
    return modConfig;
  });

  return config;
}

module.exports = withSonusDlna;
