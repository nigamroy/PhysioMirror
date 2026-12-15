import { defineWorkersConfig } from '@cloudflare/vitest-pool-workers/config';

export default defineWorkersConfig({
  test: {
    poolOptions: {
      workers: {
        wrangler: { configPath: './wrangler.jsonc' },
        // Never dial out to real Cloudflare services in tests — the wrangler
        // `ai` binding (Workers AI) is a remote binding and would otherwise
        // try to open a remote proxy session. Tests stub AI locally.
        remoteBindings: false,
        miniflare: {
          // Test-time secrets — .dev.vars is not read by the vitest pool.
          bindings: {
            JWT_SECRET: 'test-jwt-secret',
            SEED_TOKEN: 'test-seed-token',
          },
        },
      },
    },
  },
});
