/**
 * Core abstraction interfaces for the carrier integration service.
 *
 * Every carrier (UPS, FedEx, USPS, DHL) implements CarrierProvider,
 * and each operation (rate, label, tracking) implements CarrierOperation.
 *
 * This design means:
 * - Adding a new carrier = new directory implementing these interfaces
 * - Adding a new operation = new class implementing CarrierOperation
 * - Zero changes to existing code in either case
 */

// ─── Operation Names ──────────────────────────────────────────────────────────

/**
 * Well-known operation names. Using string constants (not an enum)
 * so carriers can extend with custom operations without touching this file.
 */
export const OperationNames = {
  RATE: 'rate',
  LABEL: 'label',
  TRACK: 'track',
  ADDRESS_VALIDATE: 'address_validate',
} as const;

// (string & {}) preserves autocomplete for well-known names while allowing arbitrary strings
export type OperationName = (typeof OperationNames)[keyof typeof OperationNames] | (string & {});

// ─── Carrier Operation ────────────────────────────────────────────────────────

/**
 * A single operation a carrier supports (e.g. rating, label purchase).
 * Generic over the request and response types so each operation is fully typed.
 */
export interface CarrierOperation<TRequest, TResponse> {
  /** Executes the operation against the carrier API */
  execute(request: TRequest): Promise<TResponse>;
}

// ─── Auth Provider ────────────────────────────────────────────────────────────

/**
 * Abstracts token-based authentication for any carrier.
 * The HTTP client uses this to transparently inject auth headers.
 *
 * Returns the full Authorization header value (e.g. "Bearer xxx")
 * so each carrier controls its own auth scheme.
 */
export interface AuthProvider {
  /** Returns the full Authorization header value (e.g. "Bearer <token>") */
  getAuthorizationHeader(): Promise<string>;
  /** Forces a token refresh on the next call */
  invalidateToken(): void;
}

// ─── Carrier Provider ─────────────────────────────────────────────────────────

/**
 * Represents a shipping carrier with a registry of operations it supports.
 * The ShippingService uses this to dispatch requests to the correct carrier.
 */
export interface CarrierProvider {
  /** Unique identifier for this carrier (e.g. "UPS", "FEDEX") */
  readonly carrierId: string;
  /** Human-readable name (e.g. "United Parcel Service") */
  readonly displayName: string;

  /**
   * Retrieves a specific operation by name.
   * Throws if the operation is not supported by this carrier.
   */
  getOperation<TRequest, TResponse>(
    name: OperationName,
  ): CarrierOperation<TRequest, TResponse>;

  /**
   * Returns the list of operation names this carrier supports.
   * Useful for discovery / validation.
   */
  getSupportedOperations(): OperationName[];
}
