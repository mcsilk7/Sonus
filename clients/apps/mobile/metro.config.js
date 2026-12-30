const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const monorepoRoot = path.resolve(projectRoot, '../..');
const rootNodeModules = path.resolve(monorepoRoot, 'node_modules');

const config = getDefaultConfig(projectRoot);

config.watchFolders = [monorepoRoot];

// Always resolve React & React Native from a single hoisted root node_modules
// to prevent duplicate runtime instances in Hermes ("property is not writable").
config.resolver.nodeModulesPaths = [rootNodeModules];
config.resolver.disableHierarchicalLookup = true;
config.resolver.unstable_enableSymlinks = true;
config.resolver.unstable_enablePackageExports = false;

config.resolver.extraNodeModules = {
  '@sonus/shared': path.resolve(monorepoRoot, 'packages/shared'),
  react: path.resolve(rootNodeModules, 'react'),
  'react-native': path.resolve(rootNodeModules, 'react-native'),
  zustand: path.resolve(rootNodeModules, 'zustand'),
  'react-native-google-cast': path.resolve(rootNodeModules, 'react-native-google-cast'),
  'react-native-track-player': path.resolve(rootNodeModules, 'react-native-track-player'),
  'react-native-zeroconf': path.resolve(rootNodeModules, 'react-native-zeroconf'),
  'expo-file-system': path.resolve(rootNodeModules, 'expo-file-system'),
  '@react-native-community/netinfo': path.resolve(
    rootNodeModules,
    '@react-native-community/netinfo'
  ),
  '@react-native-async-storage/async-storage': path.resolve(
    rootNodeModules,
    '@react-native-async-storage/async-storage'
  ),
};

module.exports = config;
