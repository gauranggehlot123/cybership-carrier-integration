/**
 * Cybership Carrier Integration Service
 *
 * Public API surface. Only carrier-agnostic types and the service
 * orchestrator are exported — carrier internals remain encapsulated.
 */

// ─── Domain Models ────────────────────────────────────────────────────────────
export type {
  Address,
  Package,
  PackageDimensions,
  PackageWeight,
  RateRequest,
  RateQuote,
  Surcharge,
  WeightUnit,
  DimensionUnit,
} from './domain/models.js';

// ─── Validation Schemas ───────────────────────────────────────────────────────
export {
  addressSchema,
  packageSchema,
  rateRequestSchema,
  rateQuoteSchema,
} from './domain/schemas.js';

// ─── Errors ───────────────────────────────────────────────────────────────────
export {
  CarrierError,
  AuthenticationError,
  NetworkError,
  RateLimitError,
  ValidationError,
} from './errors/index.js';

// ─── Carrier Interfaces ───────────────────────────────────────────────────────
export type {
  CarrierProvider,
  CarrierOperation,
  AuthProvider,
  OperationName,
} from './carriers/base/carrier.interface.js';
export { OperationNames } from './carriers/base/carrier.interface.js';

// ─── Shipping Service ─────────────────────────────────────────────────────────
export { ShippingService } from './services/shipping.service.js';

// ─── Carrier Implementations ──────────────────────────────────────────────────
export { UPSCarrier } from './carriers/ups/ups.carrier.js';

// ─── Configuration ────────────────────────────────────────────────────────────
export { loadConfig, createTestConfig } from './config/index.js';
export type { AppConfig } from './config/index.js';
