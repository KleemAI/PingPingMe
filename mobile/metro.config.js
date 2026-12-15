const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);

// Native builds produce thousands of intermediate files, including the
// shortened CMake output paths used by scripts/android-test.gradle.
config.resolver.blockList = [
  ...config.resolver.blockList,
  /(?:^|[\\/])(?:\.expo[\\/](?:a|cxx)|android[\\/](?:\.cxx|\.gradle|build|app[\\/](?:build|\.cxx)))(?:[\\/]|$)/,
];

module.exports = config;
