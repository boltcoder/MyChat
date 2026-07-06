/**
 * @jest-environment jsdom
 */
/**
 * Tests for apiBaseUrl() derivation from the VITE_API_ORIGIN build-time env var.
 *
 * `src/api-endpoints.ts` reads `import.meta.env.VITE_API_ORIGIN || ''` at module
 * load time (replacing the former <base href> derivation). The
 * `babel-plugin-transform-vite-meta-env` plugin (in babel.config.js) rewrites
 * `import.meta.env.VITE_API_ORIGIN` to `process.env.VITE_API_ORIGIN`, so jest can
 * control the value by setting `process.env.VITE_API_ORIGIN` before the module is
 * imported.
 *
 * `jest.isolateModules` re-imports the module per scenario so the module-level
 * BASE_URL constant is re-derived from the current env value. `process.browser`
 * is set to `true` to enter the client-side branch in api-endpoints.ts: in node/jest
 * `typeof process !== 'undefined'`, so the `process.browser === true` guard is
 * required to hit the `import.meta.env` path.
 */

function loadModuleWithOrigin(origin: string | undefined) {
  const proc = process as typeof process & { browser?: boolean };
  const originalBrowser = proc.browser;
  const originalOrigin = process.env.VITE_API_ORIGIN;

  let mod: typeof import('../src/api-endpoints');
  try {
    proc.browser = true;
    if (origin === undefined || origin === '') {
      delete process.env.VITE_API_ORIGIN;
    } else {
      process.env.VITE_API_ORIGIN = origin;
    }
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- static import not usable inside isolateModules
      mod = require('../src/api-endpoints');
    });
    return mod!;
  } finally {
    proc.browser = originalBrowser;
    if (originalOrigin === undefined) {
      delete process.env.VITE_API_ORIGIN;
    } else {
      process.env.VITE_API_ORIGIN = originalOrigin;
    }
  }
}

describe('apiBaseUrl() — VITE_API_ORIGIN derivation', () => {
  it('returns the origin when VITE_API_ORIGIN is set', () => {
    const { apiBaseUrl } = loadModuleWithOrigin('https://api.example.com');
    expect(apiBaseUrl()).toBe('https://api.example.com');
  });

  it('strips a trailing slash from VITE_API_ORIGIN', () => {
    const { apiBaseUrl } = loadModuleWithOrigin('https://api.example.com/');
    expect(apiBaseUrl()).toBe('https://api.example.com');
  });

  it('returns empty string when VITE_API_ORIGIN is unset (relative URLs for Vite dev proxy)', () => {
    const { apiBaseUrl } = loadModuleWithOrigin(undefined);
    expect(apiBaseUrl()).toBe('');
  });

  it('returns empty string when VITE_API_ORIGIN is empty', () => {
    const { apiBaseUrl } = loadModuleWithOrigin('');
    expect(apiBaseUrl()).toBe('');
  });

  it('propagates the origin to composed endpoint URLs', () => {
    const { apiBaseUrl, user } = loadModuleWithOrigin('https://api.example.com');
    expect(apiBaseUrl()).toBe('https://api.example.com');
    expect(user()).toBe('https://api.example.com/api/user');
  });
});
