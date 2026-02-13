/**
 * Structured error hierarchy for the carrier integration service.
 *
 * Every error returned to callers is an instance of one of these classes,
 * giving consumers meaningful, machine-readable information for each
 * failure mode. No swallowed exceptions — every carrier/network/auth
 * error surfaces with context.
 */

// ─── Base Carrier Error ───────────────────────────────────────────────────────

export class CarrierError extends Error {
  public readonly isCarrierError = true;

  constructor(
    message: string,
    /** Machine-readable error code (e.g. "UPS_RATE_ERROR", "NETWORK_TIMEOUT") */
    public readonly code: string,
    /** Which carrier produced the error (e.g. "UPS", "FEDEX") */
    public readonly carrier: string,
    /** HTTP status code from the upstream API, if applicable */
    public readonly httpStatus?: number,
    /** Raw upstream error payload for debugging */
    public readonly upstream?: unknown,
  ) {
    super(message);
    this.name = 'CarrierError';
    // Maintain proper prototype chain for instanceof checks
    Object.setPrototypeOf(this, new.target.prototype);
  }

  /** Serializes to a structured object suitable for logging or API responses */
  toJSON() {
    return {
      name: this.name,
      message: this.message,
      code: this.code,
      carrier: this.carrier,
      httpStatus: this.httpStatus,
    };
  }
}

// ─── Authentication Error ─────────────────────────────────────────────────────

export class AuthenticationError extends CarrierError {
  constructor(
    message: string,
    carrier: string,
    httpStatus?: number,
    upstream?: unknown,
  ) {
    super(message, 'AUTH_ERROR', carrier, httpStatus, upstream);
    this.name = 'AuthenticationError';
  }
}

// ─── Rate Limit Error ─────────────────────────────────────────────────────────

export class RateLimitError extends CarrierError {
  constructor(
    message: string,
    carrier: string,
    /** Seconds until the caller can retry, if the carrier provided it */
    public readonly retryAfterSeconds?: number,
    httpStatus?: number,
    upstream?: unknown,
  ) {
    super(message, 'RATE_LIMIT', carrier, httpStatus, upstream);
    this.name = 'RateLimitError';
  }

  override toJSON() {
    return {
      ...super.toJSON(),
      retryAfterSeconds: this.retryAfterSeconds,
    };
  }
}

// ─── Network Error ────────────────────────────────────────────────────────────

export class NetworkError extends CarrierError {
  constructor(
    message: string,
    carrier: string,
    /** Underlying cause: "TIMEOUT" | "DNS" | "CONNECTION_REFUSED" | "UNKNOWN" */
    public readonly networkCause: string,
    upstream?: unknown,
  ) {
    super(message, 'NETWORK_ERROR', carrier, undefined, upstream);
    this.name = 'NetworkError';
  }

  override toJSON() {
    return {
      ...super.toJSON(),
      networkCause: this.networkCause,
    };
  }
}

// ─── Validation Error ─────────────────────────────────────────────────────────

export class ValidationError extends CarrierError {
  constructor(
    message: string,
    carrier: string,
    /** Field-level validation issues for structured error reporting */
    public readonly fieldErrors: Array<{ path: string; message: string }>,
  ) {
    super(message, 'VALIDATION_ERROR', carrier, undefined, undefined);
    this.name = 'ValidationError';
  }

  override toJSON() {
    return {
      ...super.toJSON(),
      fieldErrors: this.fieldErrors,
    };
  }
}
