import assert from 'node:assert/strict';
import test from 'node:test';

import {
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
