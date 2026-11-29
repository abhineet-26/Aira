import assert from 'node:assert/strict';
import test from 'node:test';

import {
  AiraApiError,
  clearUserScopedBrowserCaches,
  createApiClient,
  HOUSEHOLD_ID_STORAGE_KEY,
  isProductionDemoDisabled,
  LIVE_CHAT_HISTORY_STORAGE_KEY,
  DATA_MODE_STORAGE_KEY,
  resolveInitialDataMode,
} from '../apiClient';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('apiClient keeps access tokens strictly in memory and never writes to localStorage', async () => {
  const store = new Map<string, string>();
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window: unknown }).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
  };

  try {
    const client = createApiClient({
      baseUrl: 'http://localhost:8000',
      fetchImpl: (async () =>
        jsonResponse({
          access_token: 'in-memory-jwt-secret-value',
          token_type: 'bearer',
          expires_in_seconds: 900,
          user: {
            id: 'u-1',
            email: 'user@example.com',
            display_name: 'User One',
            is_verified: true,
            created_at: '2026-11-28T10:00:00Z',
          },
        })) as typeof fetch,
    });

    const session = await client.login({
      email: 'user@example.com',
      password: 'CorrectHorseBatteryStaple123!',
    });
    assert.equal(session.access_token, 'in-memory-jwt-secret-value');
    assert.equal(client.getAccessToken(), 'in-memory-jwt-secret-value');
    assert.equal(store.size, 0);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }
});

test('apiClient forwards credentials, CSRF header, and performs single-flight 401 refresh', async () => {
  const prevDoc = (globalThis as { document?: unknown }).document;
  (globalThis as { document: { cookie: string } }).document = {
    cookie: 'aira_csrf_token=csrf-cookie-xyz; theme=botanical',
  };

  let refreshCalls = 0;
  const authHeadersSeen: Array<string | null> = [];
  const csrfHeadersSeen: Array<string | null> = [];
  const credentialsSeen: Array<RequestCredentials | undefined> = [];

  try {
    const client = createApiClient({
      baseUrl: 'http://localhost:8000',
      initialAccessToken: 'expired-jwt',
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        credentialsSeen.push(init?.credentials);

        if (url.endsWith('/api/v1/auth/refresh')) {
          refreshCalls += 1;
          csrfHeadersSeen.push(headers.get('X-CSRF-Token'));
          return jsonResponse({
            access_token: 'fresh-jwt-2',
            token_type: 'bearer',
            expires_in_seconds: 900,
            user: {
              id: 'u-1',
              email: 'user@example.com',
              display_name: 'User One',
              is_verified: true,
              created_at: '2026-11-28T10:00:00Z',
            },
          });
        }

        if (url.includes('/api/v1/household/profiles')) {
          const authHeader = headers.get('Authorization');
          authHeadersSeen.push(authHeader);
          if (authHeader === 'Bearer expired-jwt') {
            return jsonResponse({ code: 'invalid_or_expired_token', message: 'Expired' }, 401);
          }
          return jsonResponse([]);
        }

        return jsonResponse({}, 404);
      }) as typeof fetch,
    });

    // Two concurrent protected calls hitting 401 share ONE refresh call
    const [r1, r2] = await Promise.all([
      client.listHouseholdProfiles(),
      client.listHouseholdProfiles(),
    ]);
    assert.deepEqual(r1, []);
    assert.deepEqual(r2, []);
    assert.equal(refreshCalls, 1);
    assert.deepEqual(csrfHeadersSeen, ['csrf-cookie-xyz']);
    assert.equal(client.getAccessToken(), 'fresh-jwt-2');
    assert.ok(authHeadersSeen.includes('Bearer fresh-jwt-2'));
    assert.ok(credentialsSeen.every((c) => c === 'include'));
  } finally {
    if (prevDoc === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = prevDoc;
    }
  }
});

test('clearUserScopedBrowserCaches purges household ID and live chat history on user switch/logout', () => {
  const store = new Map<string, string>([
    [HOUSEHOLD_ID_STORAGE_KEY, 'hh-user-a'],
    [LIVE_CHAT_HISTORY_STORAGE_KEY, '[{"id":"1"}]'],
    [DATA_MODE_STORAGE_KEY, 'live'],
  ]);
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window: unknown }).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
  };

  try {
    clearUserScopedBrowserCaches();
    assert.equal(store.has(HOUSEHOLD_ID_STORAGE_KEY), false);
    assert.equal(store.has(LIVE_CHAT_HISTORY_STORAGE_KEY), false);
    assert.equal(store.get(DATA_MODE_STORAGE_KEY), 'live');
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }
});

test('production builds force live mode and ignore stale demo storage or query params unless opted in', () => {
  const store = new Map<string, string>([[DATA_MODE_STORAGE_KEY, 'demo']]);
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window: unknown }).window = {
    location: { search: '?mode=demo' },
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    },
  };

  try {
    assert.equal(isProductionDemoDisabled({ PROD: true }), true);
    assert.equal(resolveInitialDataMode({ PROD: true, VITE_AIRA_DATA_MODE: 'demo' }), 'live');
    assert.equal(
      isProductionDemoDisabled({ PROD: true, VITE_AIRA_ALLOW_DEMO_MODE: 'true' }),
      false
    );
    assert.equal(
      resolveInitialDataMode({ PROD: true, VITE_AIRA_ALLOW_DEMO_MODE: 'true' }),
      'demo'
    );
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }
});

test('custom subdomain auth lifecycle works across register, login, reload refresh, rotation, logout, and logout-all without exposing refresh token', async () => {
  const prevDoc = (globalThis as { document?: unknown }).document;
  // Simulate https://app.aira.example reading ONLY the Domain=aira.example CSRF cookie
  // (host-only HttpOnly refresh cookie belongs to api.aira.example and is invisible to JS)
  let sharedCsrfCookie = 'aira_csrf_token=csrf-step-1';
  (globalThis as { document: unknown }).document = {
    get cookie() {
      return sharedCsrfCookie;
    },
  };

  let step = 0;
  const seenUrls: string[] = [];
  const seenCsrf: Array<string | null> = [];
  const seenAuth: Array<string | null> = [];

  try {
    const client = createApiClient({
      baseUrl: 'https://api.aira.example',
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        seenUrls.push(url);
        seenCsrf.push(headers.get('X-CSRF-Token'));
        seenAuth.push(headers.get('Authorization'));
        assert.equal(init?.credentials, 'include');

        if (url.endsWith('/api/v1/auth/register')) {
          sharedCsrfCookie = 'aira_csrf_token=csrf-reg-1';
          return jsonResponse(
            {
              access_token: 'jwt-reg-1',
              token_type: 'bearer',
              expires_in_seconds: 900,
              user: {
                id: 'u-sub-1',
                email: 'sub@aira.example',
                display_name: 'Sub User',
                is_verified: false,
                created_at: '2026-11-29T00:00:00Z',
              },
            },
            201
          );
        }
        if (url.endsWith('/api/v1/auth/login')) {
          sharedCsrfCookie = 'aira_csrf_token=csrf-login-1';
          return jsonResponse({
            access_token: 'jwt-login-1',
            token_type: 'bearer',
            expires_in_seconds: 900,
            user: {
              id: 'u-sub-1',
              email: 'sub@aira.example',
              display_name: 'Sub User',
              is_verified: false,
              created_at: '2026-11-29T00:00:00Z',
            },
          });
        }
        if (url.endsWith('/api/v1/auth/refresh')) {
          step += 1;
          sharedCsrfCookie = `aira_csrf_token=csrf-rot-${step}`;
          return jsonResponse({
            access_token: `jwt-rot-${step}`,
            token_type: 'bearer',
            expires_in_seconds: 900,
            user: {
              id: 'u-sub-1',
              email: 'sub@aira.example',
              display_name: 'Sub User',
              is_verified: false,
              created_at: '2026-11-29T00:00:00Z',
            },
          });
        }
        if (url.endsWith('/api/v1/auth/logout')) {
          sharedCsrfCookie = '';
          return new Response(null, { status: 204 });
        }
        if (url.endsWith('/api/v1/auth/logout-all')) {
          sharedCsrfCookie = '';
          return new Response(null, { status: 204 });
        }
        return jsonResponse({ code: 'not_found', message: 'unexpected' }, 404);
      }) as typeof fetch,
    });

    await client.register({
      email: 'sub@aira.example',
      password: 'CorrectHorseBatteryStaple123!',
      display_name: 'Sub User',
    });
    assert.equal(client.getAccessToken(), 'jwt-reg-1');

    // Simulate reload: clear JS memory token, restore session from api.aira.example via /refresh
    client.setAccessToken(null);
    const restored = await client.refreshSession();
    assert.equal(restored.access_token, 'jwt-rot-1');
    assert.equal(seenCsrf.at(-1), 'csrf-reg-1');

    // Rotate again via explicit refresh
    const rotated = await client.refreshSession();
    assert.equal(rotated.access_token, 'jwt-rot-2');
    assert.equal(seenCsrf.at(-1), 'csrf-rot-1');

    // Logout clears access token and sends latest CSRF token
    await client.logout();
    assert.equal(client.getAccessToken(), null);
    assert.equal(seenCsrf.at(-1), 'csrf-rot-2');

    // Re-login & logout-all sends Bearer token and CSRF token cleanly
    sharedCsrfCookie = 'aira_csrf_token=csrf-relogin-1';
    await client.login({
      email: 'sub@aira.example',
      password: 'CorrectHorseBatteryStaple123!',
    });
    await client.logoutAll();
    assert.equal(client.getAccessToken(), null);
    assert.equal(seenAuth.at(-1), 'Bearer jwt-login-1');
    assert.equal(seenCsrf.at(-1), 'csrf-login-1');
    assert.ok(seenUrls.every((u) => u.startsWith('https://api.aira.example/api/v1/auth/')));
  } finally {
    if (prevDoc === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = prevDoc;
    }
  }
});

test('single-flight refresh coalesces concurrent 401 retries and explicit refreshSession, and notifies listeners on session loss', async () => {
  const prevDoc = (globalThis as { document?: unknown }).document;
  let sharedCsrfCookie = 'aira_csrf_token=csrf-singleflight-1';
  (globalThis as { document: unknown }).document = {
    get cookie() {
      return sharedCsrfCookie;
    },
  };

  let refreshCalls = 0;
  let shouldFailRefresh = false;

  try {
    const client = createApiClient({
      baseUrl: 'https://api.aira.example',
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = new Headers(init?.headers);

        if (url.endsWith('/api/v1/auth/refresh')) {
          refreshCalls += 1;
          await new Promise((resolve) => setTimeout(resolve, 25));
          if (shouldFailRefresh) {
            return jsonResponse(
              { code: 'refresh_token_expired', message: 'Refresh token expired' },
              401
            );
          }
          sharedCsrfCookie = `aira_csrf_token=csrf-singleflight-rot-${refreshCalls}`;
          return jsonResponse({
            access_token: `jwt-singleflight-${refreshCalls}`,
            token_type: 'bearer',
            expires_in_seconds: 900,
            user: {
              id: 'u-sf-1',
              email: 'sf@aira.example',
              display_name: 'SF User',
              is_verified: true,
              created_at: '2026-11-29T00:00:00Z',
            },
          });
        }

        if (url.includes('/api/v1/household/profiles')) {
          const auth = headers.get('Authorization');
          if (auth === 'Bearer jwt-singleflight-1') {
            return jsonResponse([]);
          }
          return jsonResponse({ code: 'invalid_token', message: 'Expired' }, 401);
        }

        return jsonResponse({ code: 'not_found', message: 'unexpected' }, 404);
      }) as typeof fetch,
    });

    const events: Array<string | null> = [];
    const unsubscribe = client.onSessionChange((session) => {
      events.push(session ? session.access_token : null);
    });

    client.setAccessToken('expired-jwt');
    const [profiles1, profiles2, explicitRefresh] = await Promise.all([
      client.listHouseholdProfiles(),
      client.listHouseholdProfiles(),
      client.refreshSession(),
    ]);

    assert.equal(refreshCalls, 1);
    assert.deepEqual(profiles1, []);
    assert.deepEqual(profiles2, []);
    assert.equal(explicitRefresh.access_token, 'jwt-singleflight-1');
    assert.deepEqual(events, ['jwt-singleflight-1']);

    shouldFailRefresh = true;
    client.setAccessToken('expired-jwt');
    await assert.rejects(
      () => client.listHouseholdProfiles(),
      (err: unknown) => err instanceof AiraApiError && err.status === 401
    );
    assert.equal(client.getAccessToken(), null);
    assert.deepEqual(events, ['jwt-singleflight-1', null]);

    unsubscribe();
  } finally {
    if (prevDoc === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = prevDoc;
    }
  }
});

test('caller AbortSignal throws code "aborted" cleanly distinct from timeouts', async () => {
  const client = createApiClient({
    baseUrl: 'https://api.aira.example',
    timeoutMs: 5000,
    fetchImpl: ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (signal?.aborted) {
          reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
          return;
        }
        signal?.addEventListener('abort', () => {
          reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
        });
      })) as typeof fetch,
  });

  const controller = new AbortController();
  setTimeout(() => controller.abort(), 10);

  await assert.rejects(
    () => client.getMe({ signal: controller.signal }),
    (err: unknown) =>
      err instanceof AiraApiError &&
      err.code === 'aborted' &&
      err.isAborted === true &&
      err.isNetworkError === false &&
      err.status === 0
  );
});
