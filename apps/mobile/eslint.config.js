const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

const cjsGlobals = {
  __dirname: 'readonly',
  __filename: 'readonly',
  require: 'readonly',
  module: 'writable',
  exports: 'writable',
  process: 'readonly',
  console: 'readonly',
};

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', 'node_modules/*', '.expo/*', 'src/lib/api-types.ts'],
  },
  {
    // Plain-Node CommonJS files (build scripts, Expo config plugins).
    files: ['scripts/**/*.js', 'modules/**/*.js', 'modules/**/*.cjs'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: cjsGlobals,
    },
  },
]);
