/**
 * Mappers between carrier-agnostic domain models and UPS wire types.
 *
 * This is the ONLY file that knows both the domain shapes and the UPS
 * API shapes. It is the boundary between "our world" and "UPS's world".
 */

import type { Address, Package, RateRequest, RateQuote, Surcharge } from '../../domain/models.js';
import type {
  UPSRateRequestWrapper,
  UPSRateResponseWrapper,
  UPSAddress,
  UPSPackage,
  UPSRatedShipment,
  UPSAlert,
  UPSItemizedCharge,
} from './ups.types.js';
import { UPS_SERVICE_CODES, UPS_DEFAULT_PACKAGING_CODE, UPS_CARRIER_ID } from './ups.types.js';
import { CarrierError } from '../../errors/index.js';

// ─── Request Mapping ──────────────────────────────────────────────────────────

/**
 * Builds a UPS RATERequestWrapper from our domain RateRequest.
 * This is the outbound transformation: domain -> UPS wire format.
 */
export function buildUPSRateRequest(
  request: RateRequest,
  accountNumber?: string,
): UPSRateRequestWrapper {
  const shipperNumber = request.shipperAccountNumber ?? accountNumber;

  return {
    RateRequest: {
      Request: {
        TransactionReference: {
          CustomerContext: 'cybership-rate-request',
        },
      },
      Shipment: {
        Shipper: {
          Name: request.origin.name,
          ...(shipperNumber ? { ShipperNumber: shipperNumber } : {}),
          Address: mapAddressToUPS(request.origin),
        },
        ShipTo: {
          Name: request.destination.name,
          Address: mapAddressToUPS(request.destination),
        },
        ShipFrom: {
          Name: request.origin.name,
          Address: mapAddressToUPS(request.origin),
        },
        ...(request.serviceCode
          ? {
              Service: {
                Code: request.serviceCode,
                Description: UPS_SERVICE_CODES[request.serviceCode] ?? undefined,
              },
            }
          : {}),
        Package: request.packages.map(mapPackageToUPS),
        NumOfPieces: String(request.packages.length),
        ...(shipperNumber
          ? {
              PaymentDetails: {
                ShipmentCharge: [
                  {
                    Type: '01',
                    BillShipper: { AccountNumber: shipperNumber },
                  },
                ],
              },
            }
          : {}),
      },
    },
  };
}

/**
 * Determines the UPS request option based on whether a specific
 * service code was provided.
 */
export function getRequestOption(request: RateRequest): string {
  return request.serviceCode ? 'Rate' : 'Shop';
}

// ─── Response Mapping ─────────────────────────────────────────────────────────

/**
 * Normalizes a UPS rate response into our domain RateQuote[].
 * Handles both single-rate (Rate mode) and multi-rate (Shop mode) responses.
 */
export function normalizeUPSRateResponse(
  raw: UPSRateResponseWrapper,
): RateQuote[] {
  const response = raw.RateResponse;

  if (!response?.RatedShipment) {
    throw new CarrierError(
      'UPS response missing RatedShipment data',
      'MALFORMED_RESPONSE',
      UPS_CARRIER_ID,
      200,
      raw,
    );
  }

  // UPS returns a single object for Rate mode, an array for Shop mode
  const shipments = Array.isArray(response.RatedShipment)
    ? response.RatedShipment
    : [response.RatedShipment];

  // Collect top-level response alerts (apply to all rated shipments)
  const responseWarnings = normalizeAlerts(response.Response?.Alert);

  return shipments.map((shipment) =>
    mapRatedShipmentToQuote(shipment, responseWarnings),
  );
}

// ─── Internal Helpers ─────────────────────────────────────────────────────────

function mapAddressToUPS(address: Address): UPSAddress {
  return {
    AddressLine: address.addressLines,
    City: address.city,
    StateProvinceCode: address.stateProvinceCode,
    PostalCode: address.postalCode,
    CountryCode: address.countryCode,
    ...(address.isResidential
      ? { ResidentialAddressIndicator: 'Y' }
      : {}),
  };
}

function mapPackageToUPS(pkg: Package): UPSPackage {
  return {
    PackagingType: {
      Code: UPS_DEFAULT_PACKAGING_CODE,
      Description: pkg.packagingType ?? 'Package',
    },
    Dimensions: {
      UnitOfMeasurement: {
        Code: pkg.dimensions.unit,
        Description: pkg.dimensions.unit === 'IN' ? 'Inches' : 'Centimeters',
      },
      Length: String(pkg.dimensions.length),
      Width: String(pkg.dimensions.width),
      Height: String(pkg.dimensions.height),
    },
    PackageWeight: {
      UnitOfMeasurement: {
        Code: pkg.weight.unit,
        Description: pkg.weight.unit === 'LBS' ? 'Pounds' : 'Kilograms',
      },
      Weight: String(pkg.weight.value),
    },
  };
}

function mapRatedShipmentToQuote(
  shipment: UPSRatedShipment,
  responseWarnings: string[],
): RateQuote {
  const serviceCode = shipment.Service.Code;
  // Treat empty string as absent so we fall back to our service code map
  const serviceName =
    (shipment.Service.Description || undefined) ??
    UPS_SERVICE_CODES[serviceCode] ??
    `UPS Service ${serviceCode}`;

  const charges = shipment.TotalCharges;
  const totalCharges = parseMonetaryValue(charges.MonetaryValue, 'TotalCharges');

  // Collect per-shipment warnings
  const shipmentWarnings = normalizeAlerts(shipment.RatedShipmentAlert);
  const allWarnings = [...responseWarnings, ...shipmentWarnings];

  // Parse surcharges from itemized charges
  const surcharges = normalizeSurcharges(shipment.ItemizedCharges);

  // Transit days from GuaranteedDelivery or TimeInTransit
  const transitDays =
    parseTransitDays(shipment.GuaranteedDelivery?.BusinessDaysInTransit) ??
    parseTransitDays(
      shipment.TimeInTransit?.ServiceSummary?.EstimatedArrival
        ?.BusinessDaysInTransit,
    );

  const guaranteedDelivery = shipment.GuaranteedDelivery?.DeliveryByTime;

  return {
    carrier: UPS_CARRIER_ID,
    serviceCode,
    serviceName,
    totalCharges,
    currency: charges.CurrencyCode,
    transitDays,
    guaranteedDelivery,
    surcharges,
    warnings: allWarnings,
  };
}

function normalizeAlerts(alerts?: UPSAlert | UPSAlert[]): string[] {
  if (!alerts) return [];
  const arr = Array.isArray(alerts) ? alerts : [alerts];
  return arr.map((a) => `[${a.Code}] ${a.Description}`);
}

function normalizeSurcharges(
  charges?: UPSItemizedCharge | UPSItemizedCharge[],
): Surcharge[] {
  if (!charges) return [];
  const arr = Array.isArray(charges) ? charges : [charges];
  return arr
    .filter((c) => parseFloat(c.MonetaryValue) > 0)
    .map((c) => ({
      code: c.Code,
      description: c.Description ?? `Surcharge ${c.Code}`,
      amount: parseFloat(c.MonetaryValue),
      currency: c.CurrencyCode,
    }));
}

function parseMonetaryValue(value: string, fieldName: string): number {
  const parsed = parseFloat(value);
  if (isNaN(parsed)) {
    throw new CarrierError(
      `UPS returned non-numeric ${fieldName}: "${value}"`,
      'MALFORMED_RESPONSE',
      UPS_CARRIER_ID,
      200,
      { field: fieldName, raw: value },
    );
  }
  return parsed;
}

function parseTransitDays(value?: string): number | undefined {
  if (!value) return undefined;
  const parsed = parseInt(value, 10);
  return isNaN(parsed) ? undefined : parsed;
}
