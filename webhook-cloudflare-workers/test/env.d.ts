// The type of `exports` from cloudflare:workers in the tests.
declare namespace Cloudflare {
  interface GlobalProps {
    mainModule: typeof import('../src/index');
  }
}
