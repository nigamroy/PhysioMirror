import type { Env } from '../src/env';

declare module 'cloudflare:test' {
  // Expose the wrangler.jsonc bindings (DB) + test bindings (JWT_SECRET, SEED_TOKEN).
  interface ProvidedEnv extends Env {}
}
