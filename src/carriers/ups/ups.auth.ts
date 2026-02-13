import axios, { type AxiosError } from 'axios';
import type { AuthProvider } from '../base/carrier.interface.js';
import { AuthenticationError } from '../../errors/index.js';
import { UPS_CARRIER_ID } from './ups.types.js';
import type { UPSAuthTokenResponse } from './ups.types.js';

// ─── Types ────────────────────────────────────────────────────────────────────

interface CachedToken {
  accessToken: string;
  /** Absolute time (ms since epoch) when this token expires */
  expiresAt: number;
}

interface UPSAuthConfig {
  clientId: string;
  clientSecret: string;
  authUrl: string;
  /** How many seconds before real expiry to consider the token stale. Default: 300 (5 min) */
  tokenExpiryBufferSeconds?: number;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const DEFAULT_EXPIRY_BUFFER_SECONDS = 300;

// ─── UPS Auth Provider ────────────────────────────────────────────────────────

/**
 * Implements the UPS OAuth 2.0 client-credentials flow:
 *
 * 1. Acquires an access token via POST to the UPS token endpoint
 * 2. Caches the token in memory with TTL tracking
 * 3. Transparently refreshes when the token is expired or about to expire
 * 4. Exposes invalidateToken() so the HTTP client can force a refresh on 401
 *
 * The caller never sees auth details — they just call getAccessToken().
 */
export class UPSAuthProvider implements AuthProvider {
  private cachedToken: CachedToken | null = null;
  private refreshPromise: Promise<string> | null = null;
  private readonly config: Required<UPSAuthConfig>;

  constructor(config: UPSAuthConfig) {
    this.config = {
      ...config,
      tokenExpiryBufferSeconds:
        config.tokenExpiryBufferSeconds ?? DEFAULT_EXPIRY_BUFFER_SECONDS,
    };
  }

  /**
   * Returns the full Authorization header value ("Bearer <token>").
   * If the cached token is still valid, returns it immediately with
   * no HTTP call. Otherwise acquires a fresh one from the UPS OAuth endpoint.
   *
   * Concurrent calls while a refresh is in-flight share the same promise
   * to avoid thundering-herd token requests.
   */
  async getAuthorizationHeader(): Promise<string> {
    const token = await this.getAccessToken();
    return `Bearer ${token}`;
  }

  /** Returns a valid raw access token (used internally and in tests) */
  async getAccessToken(): Promise<string> {
    if (this.isTokenValid()) {
      return this.cachedToken!.accessToken;
    }

    // Coalesce concurrent refresh calls into a single HTTP request
    if (!this.refreshPromise) {
      this.refreshPromise = this.acquireToken().finally(() => {
        this.refreshPromise = null;
      });
    }

    return this.refreshPromise;
  }

  /** Forces the next getAccessToken() call to fetch a new token */
  invalidateToken(): void {
    this.cachedToken = null;
  }

  // ── Private ─────────────────────────────────────────────────────────────

  private isTokenValid(): boolean {
    if (!this.cachedToken) return false;
    // Token is valid if it hasn't expired minus the safety buffer
    return Date.now() < this.cachedToken.expiresAt;
  }

  /**
   * Performs the actual OAuth client-credentials request to UPS.
   *
   * UPS expects:
   * - POST with Content-Type: application/x-www-form-urlencoded
   * - Authorization: Basic base64(clientId:clientSecret)
   * - x-merchant-id header with the client ID
   * - Body: grant_type=client_credentials
   */
  private async acquireToken(): Promise<string> {
    const { clientId, clientSecret, authUrl, tokenExpiryBufferSeconds } =
      this.config;

    const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString(
      'base64',
    );

    try {
      const response = await axios.post<UPSAuthTokenResponse>(
        authUrl,
        'grant_type=client_credentials',
        {
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Authorization: `Basic ${basicAuth}`,
            'x-merchant-id': clientId,
          },
          timeout: 10_000,
        },
      );

      const { access_token, expires_in } = response.data;
      const expiresInSeconds = parseInt(expires_in, 10);

      if (!access_token || isNaN(expiresInSeconds)) {
        throw new AuthenticationError(
          'Invalid token response from UPS: missing access_token or expires_in',
          UPS_CARRIER_ID,
          200,
          response.data,
        );
      }

      // Cache with safety buffer so we refresh before the real expiry.
      // Floor at 30s to prevent negative/zero TTL when expires_in <= buffer.
      const effectiveTtlSeconds = Math.max(
        expiresInSeconds - tokenExpiryBufferSeconds,
        30,
      );
      this.cachedToken = {
        accessToken: access_token,
        expiresAt: Date.now() + effectiveTtlSeconds * 1000,
      };

      return access_token;
    } catch (error) {
      // Re-throw our own errors as-is
      if (error instanceof AuthenticationError) {
        throw error;
      }

      if (axios.isAxiosError(error)) {
        const axiosErr = error as AxiosError;
        const status = axiosErr.response?.status;
        const data = axiosErr.response?.data;

        throw new AuthenticationError(
          `UPS OAuth token request failed (${status ?? 'network error'}): ${axiosErr.message}`,
          UPS_CARRIER_ID,
          status,
          data,
        );
      }

      throw new AuthenticationError(
        `Unexpected error during UPS authentication: ${String(error)}`,
        UPS_CARRIER_ID,
        undefined,
        error,
      );
    }
  }
}
