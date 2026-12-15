// OpenNext Cloudflare configuration.
// https://opennext.js.org/cloudflare/get-started#4-add-an-open-nextconfigts-file
import { defineCloudflareConfig } from '@opennextjs/cloudflare';
// import r2IncrementalCache from '@opennextjs/cloudflare/overrides/incremental-cache/r2-incremental-cache';

export default defineCloudflareConfig({
  // For best results consider enabling R2 caching:
  //   1. Create a bucket and add the NEXT_INC_CACHE_R2_BUCKET binding in wrangler.jsonc
  //   2. Uncomment the import above and the line below
  // See https://opennext.js.org/cloudflare/caching for more details.
  // incrementalCache: r2IncrementalCache,
});
