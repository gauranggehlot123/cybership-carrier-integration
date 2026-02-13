import { describe, it, expect, beforeEach } from 'vitest';
import { server, http, HttpResponse } from '../setup.js';
import { ShippingService } from '../../src/services/shipping.service.js';
import { UPSCarrier } from '../../src/carriers/ups/ups.carrier.js';
import { createTestConfig } from '../../src/config/index.js';
import { ValidationError, CarrierError } from '../../src/errors/index.js';
import type { RateRequest } from '../../src/domain/models.js';
import authFixtures from '../fixtures/ups-auth-response.json';
import rateFixture from '../fixtures/ups-rate-response.json';
import shopFixture from '../fixtures/ups-rate-shop-response.json';

const AUTH_URL = 'https://wwwcie.ups.com/security/v1/oauth/token';
const BASE_URL = 'https://wwwcie.ups.com/api';

// ─── Test Helpers ─────────────────────────────────────────────────────────────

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

const validRateRequest: RateRequest = {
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
};

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('UPS Rating Integration', () => {
  let capturedBody: unknown;

  beforeEach(() => {
    capturedBody = undefined;
  });

  // ─── Request Building ───────────────────────────────────────────────

  describe('Request payload construction', () => {
    it('builds correct UPS request from domain RateRequest', async () => {
      stubAuth();
      server.use(
        http.post(`${BASE_URL}/rating/v2409/Rate`, async ({ request }) => {
          capturedBody = await request.json();
          return HttpResponse.json(rateFixture);
        }),
      );

      const service = createService();
      await service.getRates({ ...validRateRequest, serviceCode: '03' });

      expect(capturedBody).toMatchObject({
        RateRequest: {
          Shipment: {
            Shipper: {
              Name: 'Shipper Corp',
              Address: {
                City: 'TIMONIUM',
                StateProvinceCode: 'MD',
                PostalCode: '21093',
                CountryCode: 'US',
              },
            },
            ShipTo: {
              Name: 'Receiver Inc',
              Address: {
                City: 'Alpharetta',
                PostalCode: '30005',
              },
            },
            Service: { Code: '03' },
          },
        },
      });
    });

    it('uses Shop requestoption when no service code is specified', async () => {
      let requestedPath = '';
      stubAuth();
      server.use(
        http.post(`${BASE_URL}/rating/v2409/Shop`, ({ request }) => {
          requestedPath = new URL(request.url).pathname;
          return HttpResponse.json(shopFixture);
        }),
      );

      const service = createService();
      await service.getRates(validRateRequest);

      expect(requestedPath).toBe('/api/rating/v2409/Shop');
    });

    it('uses Rate requestoption when a service code is specified', async () => {
      let requestedPath = '';
      stubAuth();
      server.use(
        http.post(`${BASE_URL}/rating/v2409/Rate`, ({ request }) => {
          requestedPath = new URL(request.url).pathname;
          return HttpResponse.json(rateFixture);
        }),
      );

      const service = createService();
      await service.getRates({ ...validRateRequest, serviceCode: '03' });

      expect(requestedPath).toBe('/api/rating/v2409/Rate');
    });

    it('builds multi-package request correctly', async () => {
      stubAuth();
      server.use(
        http.post(`${BASE_URL}/rating/v2409/Rate`, async ({ request }) => {
          capturedBody = await request.json();
          return HttpResponse.json(rateFixture);
        }),
      );

      const service = createService();
      await service.getRates({
        ...validRateRequest,
        serviceCode: '03',
        packages: [
          { dimensions: { length: 5, width: 5, height: 5, unit: 'IN' }, weight: { value: 1, unit: 'LBS' } },
          { dimensions: { length: 4, width: 4, height: 4, unit: 'IN' }, weight: { value: 2, unit: 'LBS' } },
        ],
      });

      expect(capturedBody).toMatchObject({
        RateRequest: {
          Shipment: {
            Package: expect.arrayContaining([expect.any(Object)]),
            NumOfPieces: '2',
          },
        },
      });
      const body = capturedBody as Record<string, unknown>;
      const shipment = (body['RateRequest'] as Record<string, unknown>)['Shipment'] as Record<string, unknown>;
      expect(shipment['Package']).toHaveLength(2);
    });

    it('includes auth bearer token in rate request', async () => {
      let authHeader = '';
      stubAuth();
      server.use(
        http.post(`${BASE_URL}/rating/v2409/Rate`, ({ request }) => {
          authHeader = request.headers.get('Authorization') ?? '';
          return HttpResponse.json(rateFixture);
        }),
      );

      const service = createService();
      await service.getRates({ ...validRateRequest, serviceCode: '03' });

      expect(authHeader).toBe(`Bearer ${authFixtures.valid.access_token}`);
    });

    // ── Mapper branch: residential address ────────────────────────────

    it('sets ResidentialAddressIndicator for residential destinations', async () => {
      stubAuth();
      server.use(
        http.post(`${BASE_URL}/rating/v2409/Rate`, async ({ request }) => {
          capturedBody = await request.json();
          return HttpResponse.json(rateFixture);
        }),
      );

      const service = createService();
      await service.getRates({
        ...validRateRequest,
        serviceCode: '03',
        destination: { ...validRateRequest.destination, isResidential: true },
      });

      expect(capturedBody).toMatchObject({
        RateRequest: {
          Shipment: {
            ShipTo: {
              Address: { ResidentialAddressIndicator: 'Y' },
            },
          },
        },
      });
    });

    // ── Mapper branch: shipper account number + payment details ──────

    it('includes ShipperNumber and PaymentDetails when account number is provided', async () => {
      stubAuth();
      server.use(
        http.post(`${BASE_URL}/rating/v2409/Rate`, async ({ request }) => {
          capturedBody = await request.json();
          return HttpResponse.json(rateFixture);
        }),
      );

      const service = createService();
      await service.getRates({
        ...validRateRequest,
        serviceCode: '03',
        shipperAccountNumber: 'ABC123',
      });

      expect(capturedBody).toMatchObject({
        RateRequest: {
          Shipment: {
            Shipper: { ShipperNumber: 'ABC123' },
            PaymentDetails: {
              ShipmentCharge: [{ Type: '01', BillShipper: { AccountNumber: 'ABC123' } }],
            },
          },
        },
      });
    });

    // ── Mapper branch: metric units ─────────────────────────────────

    it('correctly maps metric units (KGS/CM)', async () => {
      stubAuth();
      server.use(
        http.post(`${BASE_URL}/rating/v2409/Rate`, async ({ request }) => {
          capturedBody = await request.json();
          return HttpResponse.json(rateFixture);
        }),
      );

      const service = createService();
      await service.getRates({
        ...validRateRequest,
        serviceCode: '03',
        packages: [
          {
            dimensions: { length: 10, width: 8, height: 6, unit: 'CM' },
            weight: { value: 2.5, unit: 'KGS' },
          },
        ],
      });

      const body = capturedBody as Record<string, unknown>;
      const shipment = (body['RateRequest'] as Record<string, unknown>)['Shipment'] as Record<string, unknown>;
      const pkg = (shipment['Package'] as unknown[])[0] as Record<string, unknown>;
      const dims = pkg['Dimensions'] as Record<string, unknown>;
      const wt = pkg['PackageWeight'] as Record<string, unknown>;

      expect((dims['UnitOfMeasurement'] as Record<string, string>)['Code']).toBe('CM');
      expect((dims['UnitOfMeasurement'] as Record<string, string>)['Description']).toBe('Centimeters');
      expect((wt['UnitOfMeasurement'] as Record<string, string>)['Code']).toBe('KGS');
      expect((wt['UnitOfMeasurement'] as Record<string, string>)['Description']).toBe('Kilograms');
    });

    // ── Zod transform: countryCode uppercased ────────────────────────

    it('uppercases countryCode via Zod transform before sending to UPS', async () => {
      stubAuth();
      server.use(
        http.post(`${BASE_URL}/rating/v2409/Rate`, async ({ request }) => {
          capturedBody = await request.json();
          return HttpResponse.json(rateFixture);
        }),
      );

      const service = createService();
      await service.getRates({
        ...validRateRequest,
        serviceCode: '03',
        origin: { ...validRateRequest.origin, countryCode: 'us' },
        destination: { ...validRateRequest.destination, countryCode: 'ca' },
      });

      expect(capturedBody).toMatchObject({
        RateRequest: {
          Shipment: {
            Shipper: { Address: { CountryCode: 'US' } },
            ShipTo: { Address: { CountryCode: 'CA' } },
          },
        },
      });
    });
  });

  // ─── Response Parsing ───────────────────────────────────────────────

  describe('Response normalization', () => {
    it('parses single-rate response into RateQuote', async () => {
      stubAuth();
      server.use(
        http.post(`${BASE_URL}/rating/v2409/Rate`, () =>
          HttpResponse.json(rateFixture),
        ),
      );

      const service = createService();
      const quotes = await service.getRates({ ...validRateRequest, serviceCode: '03' });

      expect(quotes).toHaveLength(1);
      const quote = quotes[0]!;
      expect(quote.carrier).toBe('UPS');
      expect(quote.serviceCode).toBe('03');
      expect(quote.totalCharges).toBe(11.30);
      expect(quote.currency).toBe('USD');
      expect(quote.transitDays).toBe(5);
      expect(quote.warnings.length).toBeGreaterThan(0);
    });

    it('parses shop response into multiple RateQuotes', async () => {
      stubAuth();
      server.use(
        http.post(`${BASE_URL}/rating/v2409/Shop`, () =>
          HttpResponse.json(shopFixture),
        ),
      );

      const service = createService();
      const quotes = await service.getRates(validRateRequest);

      expect(quotes).toHaveLength(4);
      const serviceCodes = quotes.map((q) => q.serviceCode);
      expect(serviceCodes).toContain('03');
      expect(serviceCodes).toContain('12');
      expect(serviceCodes).toContain('02');
      expect(serviceCodes).toContain('01');
    });

    it('normalizes surcharges from itemized charges', async () => {
      stubAuth();
      server.use(
        http.post(`${BASE_URL}/rating/v2409/Shop`, () =>
          HttpResponse.json(shopFixture),
        ),
      );

      const service = createService();
      const quotes = await service.getRates(validRateRequest);

      const threeDayQuote = quotes.find((q) => q.serviceCode === '12');
      expect(threeDayQuote).toBeDefined();
      expect(threeDayQuote!.surcharges).toHaveLength(1);
      expect(threeDayQuote!.surcharges[0]).toMatchObject({
        description: 'Fuel Surcharge',
        amount: 1.50,
      });
    });

    it('parses guaranteed delivery information', async () => {
      stubAuth();
      server.use(
        http.post(`${BASE_URL}/rating/v2409/Shop`, () =>
          HttpResponse.json(shopFixture),
        ),
      );

      const service = createService();
      const quotes = await service.getRates(validRateRequest);

      const nextDay = quotes.find((q) => q.serviceCode === '01');
      expect(nextDay).toBeDefined();
      expect(nextDay!.transitDays).toBe(1);
      expect(nextDay!.guaranteedDelivery).toBe('10:30');
    });

    it('maps service codes to human-readable names', async () => {
      stubAuth();
      server.use(
        http.post(`${BASE_URL}/rating/v2409/Shop`, () =>
          HttpResponse.json(shopFixture),
        ),
      );

      const service = createService();
      const quotes = await service.getRates(validRateRequest);

      expect(quotes.find((q) => q.serviceCode === '03')?.serviceName).toBe('UPS Ground');
      expect(quotes.find((q) => q.serviceCode === '01')?.serviceName).toBe('UPS Next Day Air');
    });

    // ── Mapper branch: TimeInTransit fallback for transit days ────────

    it('uses TimeInTransit as fallback for transit days when no GuaranteedDelivery', async () => {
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
                TotalCharges: { CurrencyCode: 'USD', MonetaryValue: '10.00' },
                TimeInTransit: {
                  ServiceSummary: {
                    EstimatedArrival: { BusinessDaysInTransit: '3' },
                  },
                },
              },
            },
          }),
        ),
      );

      const service = createService();
      const quotes = await service.getRates({ ...validRateRequest, serviceCode: '03' });

      expect(quotes[0]!.transitDays).toBe(3);
      expect(quotes[0]!.guaranteedDelivery).toBeUndefined();
    });
  });

  // ─── Validation ─────────────────────────────────────────────────────

  describe('Input validation', () => {
    it('rejects request with no packages', async () => {
      const service = createService();

      await expect(
        service.getRates({ ...validRateRequest, packages: [] }),
      ).rejects.toThrow(ValidationError);
    });

    it('rejects request with empty name', async () => {
      const service = createService();

      await expect(
        service.getRates({
          ...validRateRequest,
          origin: { ...validRateRequest.origin, name: '' },
        }),
      ).rejects.toThrow(ValidationError);
    });

    it('rejects request with negative package weight', async () => {
      const service = createService();

      await expect(
        service.getRates({
          ...validRateRequest,
          packages: [
            { dimensions: { length: 5, width: 5, height: 5, unit: 'IN' }, weight: { value: -1, unit: 'LBS' } },
          ],
        }),
      ).rejects.toThrow(ValidationError);
    });

    it('includes field errors in ValidationError', async () => {
      const service = createService();

      await expect(
        service.getRates({ ...validRateRequest, packages: [] }),
      ).rejects.toMatchObject({
        fieldErrors: [{ path: 'packages', message: expect.stringContaining('At least one') }],
      });
    });

    it('rejects country code with wrong length', async () => {
      const service = createService();

      await expect(
        service.getRates({
          ...validRateRequest,
          origin: { ...validRateRequest.origin, countryCode: 'USA' },
        }),
      ).rejects.toThrow(ValidationError);
    });

    it('rejects zero-value dimensions', async () => {
      const service = createService();

      await expect(
        service.getRates({
          ...validRateRequest,
          packages: [
            { dimensions: { length: 0, width: 5, height: 5, unit: 'IN' }, weight: { value: 1, unit: 'LBS' } },
          ],
        }),
      ).rejects.toThrow(ValidationError);
    });

    it('rejects more than 3 address lines', async () => {
      const service = createService();

      await expect(
        service.getRates({
          ...validRateRequest,
          origin: {
            ...validRateRequest.origin,
            addressLines: ['Line 1', 'Line 2', 'Line 3', 'Line 4'],
          },
        }),
      ).rejects.toThrow(ValidationError);
    });

    it('rejects missing city', async () => {
      const service = createService();

      await expect(
        service.getRates({
          ...validRateRequest,
          origin: { ...validRateRequest.origin, city: '' },
        }),
      ).rejects.toThrow(ValidationError);
    });
  });

  // ─── shopRates ─────────────────────────────────────────────────────

  describe('ShippingService.shopRates()', () => {
    it('returns sorted quotes from all carriers', async () => {
      stubAuth();
      server.use(
        http.post(`${BASE_URL}/rating/v2409/Shop`, () =>
          HttpResponse.json(shopFixture),
        ),
      );

      const service = createService();
      const quotes = await service.shopRates(validRateRequest);

      expect(quotes.length).toBeGreaterThan(0);
      // Verify sorted by totalCharges ascending
      for (let i = 1; i < quotes.length; i++) {
        expect(quotes[i]!.totalCharges).toBeGreaterThanOrEqual(quotes[i - 1]!.totalCharges);
      }
    });

    it('throws when no carriers are registered', async () => {
      const service = new ShippingService();

      await expect(
        service.shopRates(validRateRequest),
      ).rejects.toMatchObject({ code: 'NO_CARRIERS' });
    });

    it('throws first error when all carriers fail', async () => {
      stubAuth();
      server.use(
        http.post(`${BASE_URL}/rating/v2409/Shop`, () =>
          HttpResponse.json({}, { status: 500 }),
        ),
      );

      const service = createService();

      await expect(
        service.shopRates(validRateRequest),
      ).rejects.toBeInstanceOf(CarrierError);
    });
  });
});
