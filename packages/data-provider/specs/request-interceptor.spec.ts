/**
 * @jest-environment @happy-dom/jest-environment
 */
import axios from 'axios';
import type { InternalAxiosRequestConfig } from 'axios';

/**
 * The response interceptor in request.ts registers at import time when
 * `typeof window !== 'undefined'` (happy-dom provides window).
 *
 * The cookie-session auth flow: a 401 redirects the browser to the SPA's own
 * `/login?redirect_to=...` route (a relative path on the SPA origin, NOT the
 * backend's login URL). The httpOnly cookie carries auth with `withCredentials`;
 * there is no in-memory token to refresh and no silent refresh on 401.
 *
 * happy-dom is used instead of jsdom because it allows overriding
 * window.location via Object.defineProperty, which jsdom 26+ blocks.
 */

const mockAdapter = jest.fn();
let originalAdapter: typeof axios.defaults.adapter;
let savedLocation: Location;

function create401Error(config: InternalAxiosRequestConfig) {
  return Promise.reject({
    response: { status: 401 },
    config,
  });
}

beforeAll(async () => {
  originalAdapter = axios.defaults.adapter;
  axios.defaults.adapter = mockAdapter;

  await import('../src/request');
});

beforeEach(() => {
  mockAdapter.mockReset();
  savedLocation = window.location;
});

afterAll(() => {
  axios.defaults.adapter = originalAdapter;
});

afterEach(() => {
  window.localStorage.clear();
  delete (window as Window & { __librechatAuthRedirect?: unknown }).__librechatAuthRedirect;
  Object.defineProperty(window, 'location', {
    value: savedLocation,
    writable: true,
    configurable: true,
  });
});

function setTrackedWindowLocation(overrides: Partial<Location>) {
  let href = overrides.href ?? window.location.href;
  const hrefWrites: string[] = [];
  Object.defineProperty(window, 'location', {
    value: {
      ...window.location,
      ...overrides,
      get href() {
        return href;
      },
      set href(value: string) {
        hrefWrites.push(value);
        href = value;
      },
    },
    writable: true,
    configurable: true,
  });
  return hrefWrites;
}

describe('axios 401 interceptor — cookie-session redirect to SPA login', () => {
  it('sets axios.defaults.withCredentials to true for cookie-session auth', () => {
    // Set at module load in src/request.ts; the entire cookie-session auth flow
    // depends on this flag so the httpOnly session cookie is sent on every request.
    expect(axios.defaults.withCredentials).toBe(true);
  });

  it('redirects to /login?redirect_to=... on a 401 from a regular API request', async () => {
    expect.assertions(1);
    const hrefWrites = setTrackedWindowLocation({
      href: 'http://localhost/c/some-conversation',
      pathname: '/c/some-conversation',
      search: '',
      hash: '',
    } as Partial<Location>);

    mockAdapter.mockRejectedValueOnce({
      response: { status: 401 },
      config: { url: '/api/messages', headers: {} },
    });

    await axios.get('/api/messages').catch(() => undefined);

    expect(hrefWrites).toEqual(['/login?redirect_to=%2Fc%2Fsome-conversation']);
  });

  it('redirects to plain /login when the current path is the root', async () => {
    expect.assertions(1);
    const hrefWrites = setTrackedWindowLocation({
      href: 'http://localhost/',
      pathname: '/',
      search: '',
      hash: '',
    } as Partial<Location>);

    mockAdapter.mockRejectedValueOnce({
      response: { status: 401 },
      config: { url: '/api/messages', headers: {} },
    });

    await axios.get('/api/messages').catch(() => undefined);

    expect(hrefWrites).toEqual(['/login']);
  });

  it('includes search params and hash in the redirect_to', async () => {
    expect.assertions(1);
    const hrefWrites = setTrackedWindowLocation({
      href: 'http://localhost/c/abc?model=gpt-4#section',
      pathname: '/c/abc',
      search: '?model=gpt-4',
      hash: '#section',
    } as Partial<Location>);

    mockAdapter.mockRejectedValueOnce({
      response: { status: 401 },
      config: { url: '/api/messages', headers: {} },
    });

    await axios.get('/api/messages').catch(() => undefined);

    expect(hrefWrites[0]).toBe(
      `/login?redirect_to=${encodeURIComponent('/c/abc?model=gpt-4#section')}`,
    );
  });

  it('redirects to /login?redirect_to=... on a 401 from a share-page data request', async () => {
    expect.assertions(1);
    const hrefWrites = setTrackedWindowLocation({
      href: 'http://localhost/share/abc123',
      pathname: '/share/abc123',
      search: '',
      hash: '',
    } as Partial<Location>);

    mockAdapter.mockRejectedValueOnce({
      response: { status: 401 },
      config: { url: '/api/share/abc123', method: 'get', headers: {} },
    });

    await axios.get('/api/share/abc123').catch(() => undefined);

    expect(hrefWrites).toEqual(['/login?redirect_to=%2Fshare%2Fabc123']);
  });

  it('does not redirect when the 401 is from an auth endpoint (login)', async () => {
    expect.assertions(1);
    const hrefWrites = setTrackedWindowLocation({
      href: 'http://localhost/c/chat',
      pathname: '/c/chat',
      search: '',
      hash: '',
    } as Partial<Location>);

    mockAdapter.mockRejectedValueOnce({
      response: { status: 401 },
      config: { url: '/api/auth/login', headers: {} },
    });

    await axios.post('/api/auth/login').catch(() => undefined);

    expect(hrefWrites).toHaveLength(0);
  });

  it('does not redirect when the 401 is from the refresh endpoint', async () => {
    expect.assertions(1);
    const hrefWrites = setTrackedWindowLocation({
      href: 'http://localhost/c/chat',
      pathname: '/c/chat',
      search: '',
      hash: '',
    } as Partial<Location>);

    mockAdapter.mockRejectedValueOnce({
      response: { status: 401 },
      config: { url: '/api/auth/refresh', headers: {} },
    });

    await axios.post('/api/auth/refresh').catch(() => undefined);

    expect(hrefWrites).toHaveLength(0);
  });

  it('does not redirect when already on a login route (avoids reload loop)', async () => {
    expect.assertions(1);
    const hrefWrites = setTrackedWindowLocation({
      href: 'http://localhost/login',
      pathname: '/login',
      search: '',
      hash: '',
    } as Partial<Location>);

    mockAdapter.mockRejectedValueOnce({
      response: { status: 401 },
      config: { url: '/api/messages', headers: {} },
    });

    await axios.get('/api/messages').catch(() => undefined);

    expect(hrefWrites).toHaveLength(0);
  });

  it('does not redirect when already on a /login/2fa route', async () => {
    expect.assertions(1);
    const hrefWrites = setTrackedWindowLocation({
      href: 'http://localhost/login/2fa',
      pathname: '/login/2fa',
      search: '',
      hash: '',
    } as Partial<Location>);

    mockAdapter.mockRejectedValueOnce({
      response: { status: 401 },
      config: { url: '/api/messages', headers: {} },
    });

    await axios.get('/api/messages').catch(() => undefined);

    expect(hrefWrites).toHaveLength(0);
  });

  it('does not redirect on non-401 errors', async () => {
    expect.assertions(1);
    const hrefWrites = setTrackedWindowLocation({
      href: 'http://localhost/c/chat',
      pathname: '/c/chat',
      search: '',
      hash: '',
    } as Partial<Location>);

    mockAdapter.mockRejectedValueOnce({
      response: { status: 500 },
      config: { url: '/api/messages', headers: {} },
    });

    await axios.get('/api/messages').catch(() => undefined);

    expect(hrefWrites).toHaveLength(0);
  });

  it('does not redirect on network errors (no response object)', async () => {
    expect.assertions(1);
    const hrefWrites = setTrackedWindowLocation({
      href: 'http://localhost/c/chat',
      pathname: '/c/chat',
      search: '',
      hash: '',
    } as Partial<Location>);

    mockAdapter.mockRejectedValueOnce(new Error('Network Error'));

    await axios.get('/api/messages').catch(() => undefined);

    expect(hrefWrites).toHaveLength(0);
  });

  it('deduplicates concurrent 401s into a single redirect', async () => {
    expect.assertions(2);
    const hrefWrites = setTrackedWindowLocation({
      href: 'http://localhost/c/race',
      pathname: '/c/race',
      search: '',
      hash: '',
    } as Partial<Location>);

    mockAdapter.mockImplementation((config: InternalAxiosRequestConfig) => {
      return create401Error(config);
    });

    await Promise.allSettled([
      axios.get('/api/messages'),
      axios.get('/api/convos'),
      axios.get('/api/files'),
    ]);

    expect(hrefWrites).toHaveLength(1);
    expect(hrefWrites[0]).toBe('/login?redirect_to=%2Fc%2Frace');
  });

  it('keeps redirect deduping when the storage timestamp is corrupted', async () => {
    expect.assertions(1);
    const hrefWrites = setTrackedWindowLocation({
      href: 'http://localhost/c/race',
      pathname: '/c/race',
      search: '',
      hash: '',
    } as Partial<Location>);

    mockAdapter.mockImplementation((config: InternalAxiosRequestConfig) => {
      return create401Error(config);
    });

    await axios.get('/api/messages').catch(() => undefined);
    window.localStorage.setItem('librechat.auth.redirect.startedAt', 'not-a-number');
    await axios.get('/api/convos').catch(() => undefined);

    expect(hrefWrites).toEqual(['/login?redirect_to=%2Fc%2Frace']);
  });
});
