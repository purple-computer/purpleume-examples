/** @type {import('next').NextConfig} */
const nextConfig = {
  // Render and other hosts check GET /healthz; the route lives in pages/api.
  async rewrites() {
    return [{ source: '/healthz', destination: '/api/healthz' }];
  },
};

export default nextConfig;
