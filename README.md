# Cybership — Carrier Integration Service

A production-grade TypeScript service for integrating with shipping carriers, starting with UPS. Designed for extensibility: adding a new carrier or operation requires zero changes to existing code.

## Quick Start

```bash
# Install dependencies
npm install

# Run the test suite (56 integration tests, all stubbed — no API key needed)
npm test

# Type-check (src + tests)
npm run typecheck

# Lint
npm run lint

# Coverage report
npm run test:coverage

# Build
npm run build
```

## Project Structure

```
src/
├── config/              # Zod-validated env config
├── domain/
│   ├── models.ts        # Carrier-agnostic types (Address, Package, RateRequest, RateQuote)
│   └── schemas.ts       # Zod runtime validation schemas
├── errors/              # Structured error hierarchy
├── carriers/
│   ├── base/
│   │   ├── carrier.interface.ts   # CarrierProvider + CarrierOperation interfaces
│   │   └── http-client.ts         # Shared HTTP client with auth, timeout, error mapping
│   └── ups/
│       ├── ups.auth.ts            # OAuth 2.0 client-credentials with token caching
│       ├── ups.types.ts           # UPS wire types (mirrors OpenAPI spec)
│       ├── ups.mappers.ts         # Domain <-> UPS transformation layer
│       ├── ups.carrier.ts         # UPS CarrierProvider with operation registry
│       └── operations/
│           └── rate.operation.ts  # UPS rating operation
├── services/
│   └── shipping.service.ts       # Top-level orchestrator with carrier registry
└── index.ts                       # Public barrel export

tests/
├── fixtures/            # Realistic UPS API payloads from their OpenAPI spec
├── integration/
│   ├── ups-auth.test.ts          # Token lifecycle (acquire, reuse, refresh, failure)
│   ├── ups-rating.test.ts        # Request building, response parsing, validation
│   └── error-handling.test.ts    # 4xx, 5xx, timeout, malformed JSON, rate limiting
└── setup.ts             # msw server configuration
```

## Design Decisions

### Extensible Architecture: CarrierProvider + Operation Pattern

The core abstraction is two interfaces:

- **`CarrierProvider`** — represents a carrier (UPS, FedEx, etc.) with a registry of operations it supports
- **`CarrierOperation<TRequest, TResponse>`** — a single operation (rate, label, track) that a carrier can perform

**Adding FedEx** = create `src/carriers/fedex/` implementing `CarrierProvider` and register it with the `ShippingService`. No existing UPS code is touched.

**Adding UPS label purchase** = create `src/carriers/ups/operations/label.operation.ts` implementing `CarrierOperation` and add one line to the UPS carrier's operation registry.

### Domain Model Boundary

Callers only see carrier-agnostic types (`Address`, `Package`, `RateRequest`, `RateQuote`). The UPS-specific wire types in `ups.types.ts` are never exported. The mapper layer (`ups.mappers.ts`) is the sole bridge between "our world" and "UPS's world."

### OAuth 2.0 Token Management

The `UPSAuthProvider` implements the UPS client-credentials flow with:

- **Token caching** — tokens are stored in memory with TTL tracking
- **Safety buffer** — tokens are considered stale 5 minutes before actual expiry
- **Thundering-herd prevention** — concurrent requests share a single in-flight token acquisition
- **Manual invalidation** — the HTTP client calls `invalidateToken()` on 401 to force a refresh
- **Transparent to callers** — auth is injected by the HTTP client; operations never see it

### Structured Error Hierarchy

Every failure produces a specific error subclass with machine-readable context:

| Error Class | When | Key Fields |
|---|---|---|
| `CarrierError` | Any carrier API error | `code`, `carrier`, `httpStatus`, `upstream` |
| `AuthenticationError` | 401/403 or OAuth failure | inherits CarrierError |
| `RateLimitError` | 429 responses | `retryAfterSeconds` |
| `NetworkError` | Timeout, DNS, connection refused | `cause` (TIMEOUT, DNS, etc.) |
| `ValidationError` | Invalid input before API call | `fieldErrors[]` with path + message |

All errors serialize cleanly via `toJSON()` for logging and API responses.

### Validation Before External Calls

Every domain model has a Zod schema. The rate operation validates the input **before** making any HTTP call, producing a `ValidationError` with per-field details. This prevents wasted network calls and gives callers actionable feedback.

### Testing Strategy

All 37 tests use **msw** (Mock Service Worker) to intercept HTTP at the network layer — not by mocking axios internals. This provides high-fidelity stubbing that exercises the full request/response pipeline.

Test coverage includes:
- Request payload construction (verifying correct UPS JSON shapes)
- Response normalization (single rate, shop mode, surcharges, transit times)
- Auth token lifecycle (acquire, reuse, cache, refresh on expiry, concurrent coalescing)
- Every error path (400, 401, 403, 429, 500, network failure, malformed JSON)
- Input validation (missing fields, invalid values, field error details)
- Carrier registry edge cases (unknown carrier, no carriers, unsupported operation)

## Configuration

Copy `.env.example` to `.env` and fill in your UPS credentials:

```bash
cp .env.example .env
```

| Variable | Description | Default |
|---|---|---|
| `UPS_CLIENT_ID` | UPS OAuth client ID | (required) |
| `UPS_CLIENT_SECRET` | UPS OAuth client secret | (required) |
| `UPS_ACCOUNT_NUMBER` | UPS shipper account number | (required) |
| `UPS_BASE_URL` | UPS API base URL | `https://wwwcie.ups.com/api` |
| `UPS_AUTH_URL` | UPS OAuth token endpoint | `https://wwwcie.ups.com/security/v1/oauth/token` |
| `REQUEST_TIMEOUT_MS` | HTTP request timeout in ms | `10000` |

## Usage Example

```typescript
import { ShippingService, UPSCarrier, loadConfig } from './src/index.js';

const config = loadConfig();
const service = new ShippingService();
service.registerCarrier(new UPSCarrier(config));

const quotes = await service.getRates({
  origin: {
    name: 'Warehouse',
    addressLines: ['100 Main St'],
    city: 'TIMONIUM',
    stateProvinceCode: 'MD',
    postalCode: '21093',
    countryCode: 'US',
  },
  destination: {
    name: 'Customer',
    addressLines: ['200 Commerce Dr'],
    city: 'Alpharetta',
    stateProvinceCode: 'GA',
    postalCode: '30005',
    countryCode: 'US',
  },
  packages: [
    {
      dimensions: { length: 10, width: 8, height: 6, unit: 'IN' },
      weight: { value: 5, unit: 'LBS' },
    },
  ],
  // Omit serviceCode for rate shopping across all services
  // Or specify serviceCode: '03' for UPS Ground only
});

for (const quote of quotes) {
  console.log(`${quote.serviceName}: $${quote.totalCharges} ${quote.currency}`);
}
```

## What I Would Improve Given More Time

1. **Retry logic with exponential backoff** — the HTTP client currently fails on first error; a production service would retry transient failures (5xx, timeouts) with jitter.

2. **Request/response logging** — structured logging (e.g. pino) with correlation IDs for traceability across the auth + rate call chain.

3. **Circuit breaker** — after N consecutive failures to a carrier, stop calling it for a cooldown period to avoid cascading failures.

4. **Persistent token storage** — for multi-instance deployments, tokens should be shared via Redis rather than in-memory per-process.

5. **Additional operations** — label purchase (`/shipments`), tracking (`/track`), and address validation (`/addressvalidation`) following the same operation pattern.

6. **OpenTelemetry instrumentation** — spans for each carrier call with latency, status, and carrier metadata.

7. **Rate response caching** — cache rate quotes for identical shipment parameters with a short TTL to reduce API calls.

8. **FedEx/USPS carriers** — demonstrate the extensibility by implementing a second carrier end-to-end.

9. **JSON schema generation** — auto-generate UPS wire types from their OpenAPI spec rather than hand-maintaining them.

10. **CI pipeline** — GitHub Actions running tests, type-checking, and linting on every push.
