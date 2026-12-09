// The tests run inside workerd, the runtime of Cloudflare Workers, with the
// bindings of wrangler.jsonc and the test values below instead of secrets.
import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: {
        bindings: {
          // The secret of the purpleUMe SDKs' test vectors: it signs, but no project has it.
          PURPLEUME_API_SECRET: 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8',
          ROOM_PASSCODE: 'correct horse battery',
        },
      },
    }),
  ],
});
