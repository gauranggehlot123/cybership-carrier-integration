import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { server, http, HttpResponse } from '../setup.js';
import { UPSAuthProvider } from '../../src/carriers/ups/ups.auth.js';
import { AuthenticationError } from '../../src/errors/index.js';
import authFixtures from '../fixtures/ups-auth-response.json';

const AUTH_URL = 'https://wwwcie.ups.com/security/v1/oauth/token';

function createAuthProvider(overrides?: { tokenExpiryBufferSeconds?: number }) {
  return new UPSAuthProvider({
    clientId: 'test-client-id',
    clientSecret: 'test-client-secret',
    authUrl: AUTH_URL,
    ...overrides,
  });
}

describe('UPS Auth Provider', () => {
  let tokenRequestCount: number;

  beforeEach(() => {
    tokenRequestCount = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // ─── Token Acquisition ────────────────────────────────────────────────

  it('acquires a token on first call', async () => {
    server.use(
      http.post(AUTH_URL, async ({ request }) => {
        tokenRequestCount++;

        // Verify the request format matches UPS OAuth spec
        const authHeader = request.headers.get('Authorization');
        expect(authHeader).toBe(
          `Basic ${Buffer.from('test-client-id:test-client-secret').toString('base64')}`,
        );
        expect(request.headers.get('x-merchant-id')).toBe('test-client-id');
        expect(request.headers.get('Content-Type')).toContain(
          'application/x-www-form-urlencoded',
        );

        const body = await request.text();
        expect(body).toBe('grant_type=client_credentials');

        return HttpResponse.json(authFixtures.valid);
      }),
    );

    const auth = createAuthProvider();
    const token = await auth.getAccessToken();

    expect(token).toBe(authFixtures.valid.access_token);
    expect(tokenRequestCount).toBe(1);
  });

  // ─── Token Reuse ──────────────────────────────────────────────────────

  it('reuses cached token on subsequent calls (no extra HTTP request)', async () => {
    server.use(
      http.post(AUTH_URL, () => {
        tokenRequestCount++;
        return HttpResponse.json(authFixtures.valid);
      }),
    );

    const auth = createAuthProvider();

    const token1 = await auth.getAccessToken();
    const token2 = await auth.getAccessToken();
    const token3 = await auth.getAccessToken();

    expect(token1).toBe(authFixtures.valid.access_token);
    expect(token2).toBe(token1);
    expect(token3).toBe(token1);
    // Only ONE HTTP request should have been made
    expect(tokenRequestCount).toBe(1);
  });

  // ─── Token Refresh on Expiry (deterministic with fake timers) ─────────

  it('refreshes token after expiry', async () => {
    vi.useFakeTimers();

    let callNumber = 0;
    server.use(
      http.post(AUTH_URL, () => {
        tokenRequestCount++;
        callNumber++;
        if (callNumber === 1) {
          // First call: return a token that expires in 600 seconds
          // With default buffer of 300s, effective TTL = 300s
          return HttpResponse.json({
            ...authFixtures.valid,
            access_token: 'first-token',
            expires_in: '600',
          });
        }
        // Second call: return a fresh token
        return HttpResponse.json({
          ...authFixtures.valid,
          access_token: 'refreshed-token',
          expires_in: '14399',
        });
      }),
    );

    const auth = createAuthProvider();

    const token1 = await auth.getAccessToken();
    expect(token1).toBe('first-token');
    expect(tokenRequestCount).toBe(1);

    // Advance past the effective TTL (300s effective = 300_000ms)
    vi.advanceTimersByTime(301_000);

    const token2 = await auth.getAccessToken();
    expect(token2).toBe('refreshed-token');
    expect(tokenRequestCount).toBe(2);
  });

  // ─── Token Expiry Buffer Floor ────────────────────────────────────────

  it('floors effective TTL at 30s when expires_in <= buffer', async () => {
    vi.useFakeTimers();

    server.use(
      http.post(AUTH_URL, () => {
        tokenRequestCount++;
        // expires_in (100) < default buffer (300) — would be negative without the floor
        return HttpResponse.json({
          ...authFixtures.valid,
          expires_in: '100',
        });
      }),
    );

    const auth = createAuthProvider(); // default buffer = 300s

    await auth.getAccessToken();
    expect(tokenRequestCount).toBe(1);

    // Token should still be valid before the 30s floor
    vi.advanceTimersByTime(25_000);
    await auth.getAccessToken();
    expect(tokenRequestCount).toBe(1); // Still cached

    // After 30s floor, token should be expired
    vi.advanceTimersByTime(10_000); // total 35s
    await auth.getAccessToken();
    expect(tokenRequestCount).toBe(2); // Refreshed
  });

  // ─── Manual Token Invalidation ────────────────────────────────────────

  it('invalidateToken forces re-acquisition on next call', async () => {
    server.use(
      http.post(AUTH_URL, () => {
        tokenRequestCount++;
        return HttpResponse.json(authFixtures.valid);
      }),
    );

    const auth = createAuthProvider();

    await auth.getAccessToken();
    expect(tokenRequestCount).toBe(1);

    auth.invalidateToken();

    await auth.getAccessToken();
    expect(tokenRequestCount).toBe(2);
  });

  // ─── Concurrent Requests Coalesce ─────────────────────────────────────

  it('coalesces concurrent token requests into a single HTTP call', async () => {
    server.use(
      http.post(AUTH_URL, async () => {
        tokenRequestCount++;
        await new Promise((resolve) => setTimeout(resolve, 100));
        return HttpResponse.json(authFixtures.valid);
      }),
    );

    const auth = createAuthProvider();

    const results = await Promise.all([
      auth.getAccessToken(),
      auth.getAccessToken(),
      auth.getAccessToken(),
      auth.getAccessToken(),
      auth.getAccessToken(),
    ]);

    for (const token of results) {
      expect(token).toBe(authFixtures.valid.access_token);
    }
    expect(tokenRequestCount).toBe(1);
  });

  // ─── getAuthorizationHeader returns Bearer prefix ─────────────────────

  it('getAuthorizationHeader returns "Bearer <token>"', async () => {
    server.use(
      http.post(AUTH_URL, () => HttpResponse.json(authFixtures.valid)),
    );

    const auth = createAuthProvider();
    const header = await auth.getAuthorizationHeader();

    expect(header).toBe(`Bearer ${authFixtures.valid.access_token}`);
  });

  // ─── Auth Failure ─────────────────────────────────────────────────────

  it('throws AuthenticationError on 401 response', async () => {
    server.use(
      http.post(AUTH_URL, () =>
        HttpResponse.json(authFixtures.invalid_credentials, { status: 401 }),
      ),
    );

    const auth = createAuthProvider();

    await expect(auth.getAccessToken()).rejects.toThrow(AuthenticationError);
    await expect(auth.getAccessToken()).rejects.toMatchObject({
      carrier: 'UPS',
      code: 'AUTH_ERROR',
      httpStatus: 401,
    });
  });

  it('throws AuthenticationError on network failure', async () => {
    server.use(
      http.post(AUTH_URL, () => HttpResponse.error()),
    );

    const auth = createAuthProvider();

    await expect(auth.getAccessToken()).rejects.toThrow(AuthenticationError);
  });

  // ─── Malformed Auth Responses ─────────────────────────────────────────

  it('throws AuthenticationError when response has empty access_token', async () => {
    server.use(
      http.post(AUTH_URL, () =>
        HttpResponse.json({
          ...authFixtures.valid,
          access_token: '',
        }),
      ),
    );

    const auth = createAuthProvider();

    await expect(auth.getAccessToken()).rejects.toThrow(AuthenticationError);
    await expect(auth.getAccessToken()).rejects.toMatchObject({
      message: expect.stringContaining('Invalid token response'),
    });
  });

  it('throws AuthenticationError when expires_in is non-numeric', async () => {
    server.use(
      http.post(AUTH_URL, () =>
        HttpResponse.json({
          ...authFixtures.valid,
          expires_in: 'not-a-number',
        }),
      ),
    );

    const auth = createAuthProvider();

    await expect(auth.getAccessToken()).rejects.toThrow(AuthenticationError);
    await expect(auth.getAccessToken()).rejects.toMatchObject({
      message: expect.stringContaining('Invalid token response'),
    });
  });
});
