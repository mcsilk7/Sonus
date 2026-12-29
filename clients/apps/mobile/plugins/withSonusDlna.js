const fs = require('node:fs');
const path = require('node:path');
const { withDangerousMod, withMainApplication } = require('@expo/config-plugins');

/**
 * Expo Config Plugin that copies `SonusDlnaModule.kt` and `SonusDlnaPackage.kt`
 * into the generated Android project and registers `SonusDlnaPackage` in `MainApplication.kt`.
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

  return config;
}

module.exports = withSonusDlna;
