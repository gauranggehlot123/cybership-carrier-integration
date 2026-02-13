import { describe, it, expect } from 'vitest';
import { server, http, HttpResponse } from '../setup.js';
import { ShippingService } from '../../src/services/shipping.service.js';
import { UPSCarrier } from '../../src/carriers/ups/ups.carrier.js';
import { createTestConfig } from '../../src/config/index.js';
import {
  CarrierError,
  AuthenticationError,
  NetworkError,
  RateLimitError,
  ValidationError,
} from '../../src/errors/index.js';
import type { RateRequest } from '../../src/domain/models.js';
import authFixtures from '../fixtures/ups-auth-response.json';
import errorFixtures from '../fixtures/ups-error-responses.json';

const AUTH_URL = 'https://wwwcie.ups.com/security/v1/oauth/token';
const BASE_URL = 'https://wwwcie.ups.com/api';

function createService(): ShippingService {
  const config = createTestConfig();
  const service = new ShippingService();
  service.registerCarrier(new UPSCarrier(config));
  return service;
}

function stubAuth() {
  server.use(
    http.post(AUTH_URL, () => HttpResponse.json(authFixtures.valid)),
  );
}

const validRequest: RateRequest = {
  origin: {
    name: 'Shipper Corp',
    addressLines: ['100 Main Street'],
    city: 'TIMONIUM',
    stateProvinceCode: 'MD',
    postalCode: '21093',
    countryCode: 'US',
  },
  destination: {
    name: 'Receiver Inc',
    addressLines: ['200 Commerce Drive'],
    city: 'Alpharetta',
    stateProvinceCode: 'GA',
    postalCode: '30005',
    countryCode: 'US',
  },
  packages: [
    {
      dimensions: { length: 5, width: 5, height: 5, unit: 'IN' },
      weight: { value: 1, unit: 'LBS' },
    },
  ],
  serviceCode: '03',
};

describe('Error Handling', () => {
  // ─── HTTP 400 Bad Request ───────────────────────────────────────────

  describe('4xx Client Errors', () => {
    it('maps 400 to CarrierError with UPS error code and message', async () => {
      stubAuth();
      server.use(
        http.post(`${BASE_URL}/rating/v2409/Rate`, () =>
          HttpResponse.json(errorFixtures.badRequest, { status: 400 }),
        ),
      );

      const service = createService();

      await expect(service.getRates(validRequest)).rejects.toMatchObject({
        name: 'CarrierError',
        carrier: 'UPS',
        httpStatus: 400,
        message: expect.stringContaining('The requested service is unavailable'),
      });
    });

    it('maps 400 with multiple errors into message', async () => {
      stubAuth();
      server.use(
        http.post(`${BASE_URL}/rating/v2409/Rate`, () =>
          HttpResponse.json(errorFixtures.multipleErrors, { status: 400 }),
        ),
      );

      const service = createService();
      const rejection = expect(service.getRates(validRequest)).rejects;

      await rejection.toBeInstanceOf(CarrierError);
      await rejection.toMatchObject({
        message: expect.stringContaining('Invalid ship from postal code'),
      });
    });
  });

  // ─── HTTP 401 / 403 Auth Errors ─────────────────────────────────────

  describe('Authentication Errors', () => {
    it('maps 401 from rating API to AuthenticationError', async () => {
      stubAuth();
      server.use(
        http.post(`${BASE_URL}/rating/v2409/Rate`, () =>
          HttpResponse.json(errorFixtures.unauthorized, { status: 401 }),
        ),
      );

      const service = createService();

      await expect(service.getRates(validRequest)).rejects.toMatchObject({
        name: 'AuthenticationError',
        httpStatus: 401,
        code: 'AUTH_ERROR',
      });
    });

    it('maps 403 (forbidden) to AuthenticationError', async () => {
      stubAuth();
      server.use(
        http.post(`${BASE_URL}/rating/v2409/Rate`, () =>
          HttpResponse.json(errorFixtures.forbidden, { status: 403 }),
        ),
      );

      const service = createService();

      await expect(service.getRates(validRequest)).rejects.toMatchObject({
        name: 'AuthenticationError',
        httpStatus: 403,
      });
    });
  });

  // ─── HTTP 429 Rate Limiting ─────────────────────────────────────────

  describe('Rate Limiting', () => {
    it('maps 429 to RateLimitError with retryAfterSeconds', async () => {
      stubAuth();
      server.use(
        http.post(`${BASE_URL}/rating/v2409/Rate`, () =>
          HttpResponse.json(errorFixtures.rateLimited, {
            status: 429,
            headers: { 'Retry-After': '30' },
          }),
        ),
      );

      const service = createService();

      await expect(service.getRates(validRequest)).rejects.toMatchObject({
        name: 'RateLimitError',
        httpStatus: 429,
        retryAfterSeconds: 30,
        code: 'RATE_LIMIT',
      });
    });

    it('handles 429 without Retry-After header', async () => {
      stubAuth();
      server.use(
        http.post(`${BASE_URL}/rating/v2409/Rate`, () =>
          HttpResponse.json(errorFixtures.rateLimited, { status: 429 }),
        ),
      );

      const service = createService();

      await expect(service.getRates(validRequest)).rejects.toMatchObject({
        name: 'RateLimitError',
        retryAfterSeconds: undefined,
      });
    });
  });

  // ─── HTTP 5xx Server Errors ─────────────────────────────────────────

  describe('Server Errors', () => {
    it('maps 500 to CarrierError with upstream details', async () => {
      stubAuth();
      server.use(
        http.post(`${BASE_URL}/rating/v2409/Rate`, () =>
          HttpResponse.json(errorFixtures.serverError, { status: 500 }),
        ),
      );

      const service = createService();

      await expect(service.getRates(validRequest)).rejects.toMatchObject({
        name: 'CarrierError',
        httpStatus: 500,
        message: expect.stringContaining('Internal server error'),
      });
    });
  });

  // ─── Network Errors ─────────────────────────────────────────────────

  describe('Network Errors', () => {
    it('maps network failure to NetworkError', async () => {
      stubAuth();
      server.use(
        http.post(`${BASE_URL}/rating/v2409/Rate`, () =>
          HttpResponse.error(),
        ),
      );

      const service = createService();

      await expect(service.getRates(validRequest)).rejects.toMatchObject({
        name: 'NetworkError',
        carrier: 'UPS',
        code: 'NETWORK_ERROR',
      });
    });
  });

  // ─── Malformed Responses ────────────────────────────────────────────

  describe('Malformed Responses', () => {
    it('throws CarrierError for response missing RateResponse', async () => {
      stubAuth();
      server.use(
        http.post(`${BASE_URL}/rating/v2409/Rate`, () =>
          HttpResponse.json({ unexpectedField: 'garbage' }),
        ),
      );

      const service = createService();

      await expect(service.getRates(validRequest)).rejects.toMatchObject({
        name: 'CarrierError',
        code: 'MALFORMED_RESPONSE',
      });
    });

    it('throws CarrierError for response with missing RatedShipment', async () => {
      stubAuth();
      server.use(
        http.post(`${BASE_URL}/rating/v2409/Rate`, () =>
          HttpResponse.json({
            RateResponse: {
              Response: {
                ResponseStatus: { Code: '1', Description: 'Success' },
              },
            },
          }),
        ),
      );

      const service = createService();

      await expect(service.getRates(validRequest)).rejects.toMatchObject({
        name: 'CarrierError',
        code: 'MALFORMED_RESPONSE',
      });
    });

    it('throws CarrierError for non-numeric MonetaryValue', async () => {
      stubAuth();
      server.use(
        http.post(`${BASE_URL}/rating/v2409/Rate`, () =>
          HttpResponse.json({
            RateResponse: {
              Response: { ResponseStatus: { Code: '1', Description: 'Success' } },
              RatedShipment: {
                Service: { Code: '03' },
                BillingWeight: { UnitOfMeasurement: { Code: 'LBS' }, Weight: '1' },
                TransportationCharges: { CurrencyCode: 'USD', MonetaryValue: '10.00' },
                ServiceOptionsCharges: { CurrencyCode: 'USD', MonetaryValue: '0.00' },
                TotalCharges: { CurrencyCode: 'USD', MonetaryValue: 'INVALID' },
              },
            },
          }),
        ),
      );

      const service = createService();

      await expect(service.getRates(validRequest)).rejects.toMatchObject({
        code: 'MALFORMED_RESPONSE',
        message: expect.stringContaining('non-numeric'),
      });
    });
  });

  // ─── Error Serialization ────────────────────────────────────────────

  describe('Error serialization', () => {
    it('CarrierError.toJSON() produces structured output', () => {
      const error = new CarrierError('Test error', 'TEST_CODE', 'UPS', 400, { raw: 'data' });

      expect(error.toJSON()).toEqual({
        name: 'CarrierError',
        message: 'Test error',
        code: 'TEST_CODE',
        carrier: 'UPS',
        httpStatus: 400,
      });
    });

    it('RateLimitError.toJSON() includes retryAfterSeconds', () => {
      const error = new RateLimitError('Rate limited', 'UPS', 30, 429);

      expect(error.toJSON()).toMatchObject({ retryAfterSeconds: 30 });
    });

    it('NetworkError.toJSON() includes networkCause', () => {
      const error = new NetworkError('timed out', 'UPS', 'TIMEOUT');

      expect(error.toJSON()).toMatchObject({ networkCause: 'TIMEOUT' });
    });

    it('ValidationError.toJSON() includes fieldErrors', () => {
      const error = new ValidationError('bad input', 'UPS', [
        { path: 'packages', message: 'At least one package is required' },
      ]);

      expect(error.toJSON()).toMatchObject({
        fieldErrors: [{ path: 'packages', message: 'At least one package is required' }],
      });
    });

    it('errors are instanceof correct classes', () => {
      const authErr = new AuthenticationError('auth fail', 'UPS', 401);
      const netErr = new NetworkError('timeout', 'UPS', 'TIMEOUT');
      const rateErr = new RateLimitError('limit', 'UPS', 60, 429);

      expect(authErr).toBeInstanceOf(CarrierError);
      expect(authErr).toBeInstanceOf(AuthenticationError);
      expect(netErr).toBeInstanceOf(CarrierError);
      expect(netErr).toBeInstanceOf(NetworkError);
      expect(rateErr).toBeInstanceOf(CarrierError);
      expect(rateErr).toBeInstanceOf(RateLimitError);
    });
  });

  // ─── Carrier Registry Errors ────────────────────────────────────────

  describe('Carrier registry errors', () => {
    it('throws CarrierError for unknown carrier', async () => {
      const service = createService();

      await expect(
        service.getRates({ ...validRequest, carrier: 'FEDEX' }),
      ).rejects.toMatchObject({
        code: 'UNKNOWN_CARRIER',
      });
    });

    it('throws CarrierError when no carriers registered', async () => {
      const service = new ShippingService();

      await expect(
        service.getRates(validRequest),
      ).rejects.toMatchObject({
        code: 'NO_CARRIERS',
      });
    });

    it('throws CarrierError for unsupported operation', () => {
      const config = createTestConfig();
      const ups = new UPSCarrier(config);

      expect(() => ups.getOperation('track')).toThrow(CarrierError);
    });
  });
});
