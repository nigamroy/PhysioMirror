// Learn more https://docs.expo.dev/guides/customizing-metro
const { getDefaultConfig } = require('expo/metro-config');
const { withNativeWind } = require('nativewind/metro');
const path = require('path');

const projectRoot = __dirname;
// pnpm monorepo: workspace root is two levels up (apps/mobile -> repo root).
const workspaceRoot = path.resolve(projectRoot, '../..');

const config = getDefaultConfig(projectRoot);

// Watch the whole workspace so changes in packages/* (e.g. the exercise
// engine) trigger reloads, and resolve modules hoisted by pnpm.
config.watchFolders = [workspaceRoot];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
];

// @physiomirror/exercise-engine is consumed straight from TypeScript
// source — its package entry points at dist/, which only exists for the
// node/vitest consumers that build it. Its internal imports use ESM
// '.js' specifiers, which we map back to the .ts sources here.
const engineRoot = path.resolve(workspaceRoot, 'packages/exercise-engine');
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === '@physiomirror/exercise-engine') {
    return {
      type: 'sourceFile',
      filePath: path.join(engineRoot, 'src/index.ts'),
    };
  }
  if (moduleName.endsWith('.js') && context.originModulePath.startsWith(engineRoot)) {
    try {
      return context.resolveRequest(context, `${moduleName.slice(0, -3)}.ts`, platform);
    } catch {
      // fall through to the default resolution below
    }
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = withNativeWind(config, { input: './global.css' });
