import axios, {
  type AxiosInstance,
  type AxiosRequestConfig,
  type AxiosResponse,
  type AxiosError,
} from 'axios';
import type { AuthProvider } from './carrier.interface.js';
import {
  CarrierError,
  AuthenticationError,
  NetworkError,
  RateLimitError,
} from '../../errors/index.js';

// ─── Types ────────────────────────────────────────────────────────────────────

/** Extracts a human-readable error message from a carrier's error response body */
export type ErrorMessageExtractor = (data: unknown) => string | undefined;

export interface HttpClientConfig {
  baseUrl: string;
  timeoutMs: number;
  carrier: string;
  authProvider?: AuthProvider;
  /** Carrier-specific error message extractor. Falls back to generic extraction if not provided. */
  extractErrorMessage?: ErrorMessageExtractor;
}

export interface HttpResponse<T> {
  data: T;
  status: number;
  headers: Record<string, string>;
}

// ─── HTTP Client ──────────────────────────────────────────────────────────────

/**
 * Shared HTTP client that wraps axios with:
 * - Automatic auth token injection via an AuthProvider
 * - Timeout enforcement
 * - Structured error mapping (network, auth, rate-limit, carrier errors)
 *
 * Each carrier creates its own instance with carrier-specific config.
 */
export class HttpClient {
  private readonly client: AxiosInstance;
  private readonly carrier: string;
  private readonly authProvider?: AuthProvider;
  private readonly errorExtractor?: ErrorMessageExtractor;

  constructor(config: HttpClientConfig) {
    this.carrier = config.carrier;
    this.authProvider = config.authProvider;
    this.errorExtractor = config.extractErrorMessage;

    this.client = axios.create({
      baseURL: config.baseUrl,
      timeout: config.timeoutMs,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
    });
  }

  async post<TBody, TResponse>(
    path: string,
    body: TBody,
    extraHeaders?: Record<string, string>,
  ): Promise<HttpResponse<TResponse>> {
    const config = await this.buildRequestConfig(extraHeaders);
    return this.executeRequest<TResponse>(() =>
      this.client.post<TResponse>(path, body, config),
    );
  }

  async get<TResponse>(
    path: string,
    extraHeaders?: Record<string, string>,
  ): Promise<HttpResponse<TResponse>> {
    const config = await this.buildRequestConfig(extraHeaders);
    return this.executeRequest<TResponse>(() =>
      this.client.get<TResponse>(path, config),
    );
  }

  // ── Private Helpers ───────────────────────────────────────────────────────

  private async buildRequestConfig(
    extraHeaders?: Record<string, string>,
  ): Promise<AxiosRequestConfig> {
    const headers: Record<string, string> = { ...extraHeaders };

    if (this.authProvider) {
      headers['Authorization'] = await this.authProvider.getAuthorizationHeader();
    }

    return { headers };
  }

  private async executeRequest<T>(
    fn: () => Promise<AxiosResponse<T>>,
  ): Promise<HttpResponse<T>> {
    try {
      const response = await fn();
      return {
        data: response.data,
        status: response.status,
        headers: this.normalizeHeaders(response.headers as Record<string, unknown>),
      };
    } catch (error) {
      throw this.mapError(error);
    }
  }

  /**
   * Maps raw axios errors to our structured error hierarchy.
   * This is the single chokepoint for all HTTP failure handling.
   */
  private mapError(error: unknown): CarrierError {
    if (error instanceof CarrierError) {
      return error;
    }

    if (!axios.isAxiosError(error)) {
      return new CarrierError(
        `Unexpected error: ${String(error)}`,
        'UNEXPECTED_ERROR',
        this.carrier,
        undefined,
        error,
      );
    }

    const axiosError = error as AxiosError;

    // Network-level failures (no response received)
    if (!axiosError.response) {
      return this.mapNetworkError(axiosError);
    }

    const { status, data } = axiosError.response;

    // Authentication failure
    if (status === 401 || status === 403) {
      // Invalidate cached token so the next attempt fetches a fresh one
      this.authProvider?.invalidateToken();
      return new AuthenticationError(
        `Authentication failed: ${this.extractMessage(data)}`,
        this.carrier,
        status,
        data,
      );
    }

    // Rate limiting
    if (status === 429) {
      const retryAfter = this.parseRetryAfter(axiosError.response.headers as Record<string, string>);
      return new RateLimitError(
        `Rate limit exceeded. ${retryAfter ? `Retry after ${retryAfter}s` : 'Retry later.'}`,
        this.carrier,
        retryAfter,
        status,
        data,
      );
    }

    // All other HTTP errors (4xx, 5xx)
    return new CarrierError(
      `${this.carrier} API error (${status}): ${this.extractMessage(data)}`,
      'API_ERROR',
      this.carrier,
      status,
      data,
    );
  }

  private mapNetworkError(error: AxiosError): NetworkError {
    if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
      return new NetworkError(
        `Request to ${this.carrier} timed out`,
        this.carrier,
        'TIMEOUT',
        error,
      );
    }

    if (error.code === 'ENOTFOUND') {
      return new NetworkError(
        `DNS lookup failed for ${this.carrier}`,
        this.carrier,
        'DNS',
        error,
      );
    }

    if (error.code === 'ECONNREFUSED') {
      return new NetworkError(
        `Connection refused by ${this.carrier}`,
        this.carrier,
        'CONNECTION_REFUSED',
        error,
      );
    }

    return new NetworkError(
      `Network error communicating with ${this.carrier}: ${error.message}`,
      this.carrier,
      'UNKNOWN',
      error,
    );
  }

  /**
   * Extracts a human-readable message from an error response body.
   * Delegates to the carrier-specific extractor first, then falls back to generic parsing.
   */
  private extractMessage(data: unknown): string {
    // Try carrier-specific extractor first
    if (this.errorExtractor) {
      const msg = this.errorExtractor(data);
      if (msg) return msg;
    }

    // Generic fallback
    if (typeof data === 'string') return data;
    if (data && typeof data === 'object') {
      const obj = data as Record<string, unknown>;
      if (typeof obj['message'] === 'string') return obj['message'];
    }
    return 'Unknown error';
  }

  private parseRetryAfter(headers: Record<string, string>): number | undefined {
    const value = headers['retry-after'];
    if (!value) return undefined;
    const seconds = parseInt(value, 10);
    return isNaN(seconds) ? undefined : seconds;
  }

  private normalizeHeaders(raw: Record<string, unknown>): Record<string, string> {
    const result: Record<string, string> = {};
    for (const [key, val] of Object.entries(raw)) {
      if (typeof val === 'string') {
        result[key] = val;
      }
    }
    return result;
  }
}
