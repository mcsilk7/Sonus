const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const monorepoRoot = path.resolve(projectRoot, '../..');
const rootNodeModules = path.resolve(monorepoRoot, 'node_modules');

const config = getDefaultConfig(projectRoot);

config.watchFolders = [monorepoRoot];

// Always resolve React & React Native from a single hoisted root node_modules
// to prevent duplicate runtime instances in Hermes.
config.resolver.nodeModulesPaths = [rootNodeModules];
config.resolver.disableHierarchicalLookup = true;
config.resolver.unstable_enableSymlinks = true;
config.resolver.unstable_enablePackageExports = false;

config.resolver.extraNodeModules = {
  '@sonus/shared': path.resolve(monorepoRoot, 'packages/shared'),
  react: path.resolve(rootNodeModules, 'react'),
  'react-native': path.resolve(rootNodeModules, 'react-native'),
  zustand: path.resolve(rootNodeModules, 'zustand'),
  'react-native-track-player': path.resolve(rootNodeModules, 'react-native-track-player'),
  'expo-keep-awake': path.resolve(rootNodeModules, 'expo-keep-awake'),
  '@react-native-async-storage/async-storage': path.resolve(
    rootNodeModules,
    '@react-native-async-storage/async-storage'
  ),
  qrcode: path.resolve(rootNodeModules, 'qrcode'),
};

module.exports = config;
