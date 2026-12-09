// Production entry: serves the build in _fresh/ on PORT (8000 when empty).
// Run `deno task build` first.
const built = new URL('./_fresh/server.js', import.meta.url).href;
const { default: server } = (await import(built)) as { default: { fetch: (req: Request) => Promise<Response> } };

Deno.serve({ port: Number(Deno.env.get('PORT') || 8000), hostname: '0.0.0.0' }, (req) => server.fetch(req));
