module.exports = function (api) {
  api.cache(true);
  return {
    presets: [['babel-preset-expo', { jsxImportSource: 'nativewind' }], 'nativewind/babel'],
    // NOTE: do NOT add react-native-worklets/plugin or reanimated/plugin here.
    // Reanimated 4 registers its worklets transform internally; a duplicate
    // plugin entry crashes the app at runtime.
  };
};
