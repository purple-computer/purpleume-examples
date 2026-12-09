import type { Config } from '@react-router/dev/config';

export default {
  // Loaders and actions run on the server; pages are rendered there first.
  ssr: true,
} satisfies Config;
