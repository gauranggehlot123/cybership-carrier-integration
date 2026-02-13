/**
 * UPS-specific API types mirroring the official UPS Rating API OpenAPI spec.
 *
 * These types are NEVER exposed outside the UPS carrier module.
 * They exist solely to give us type safety when building requests
 * and parsing responses against the UPS wire format.
 *
 * Source: https://github.com/UPS-API/api-documentation/blob/main/Rating.yaml
 */

// ─── OAuth Types ──────────────────────────────────────────────────────────────

export interface UPSAuthTokenResponse {
  access_token: string;
  token_type: string;
  /** Token lifetime in seconds (typically 14399 = ~4 hours) */
  expires_in: string;
  status: string;
  issued_at: string;
  client_id: string;
}

// ─── Rating Request Types ─────────────────────────────────────────────────────

export interface UPSRateRequestWrapper {
  RateRequest: UPSRateRequest;
}

export interface UPSRateRequest {
  Request: UPSRequestHeader;
  Shipment: UPSShipment;
}

export interface UPSRequestHeader {
  TransactionReference?: {
    CustomerContext?: string;
  };
}

export interface UPSShipment {
  Shipper: UPSShipper;
  ShipTo: UPSShipParty;
  ShipFrom: UPSShipParty;
  Service?: UPSService;
  Package: UPSPackage | UPSPackage[];
  NumOfPieces?: string;
  PaymentDetails?: UPSPaymentDetails;
  ShipmentRatingOptions?: {
    NegotiatedRatesIndicator?: string;
    TPFCNegotiatedRatesIndicator?: string;
  };
  ShipmentTotalWeight?: {
    UnitOfMeasurement: UPSUnitOfMeasurement;
    Weight: string;
  };
}

export interface UPSShipper {
  Name: string;
  ShipperNumber?: string;
  Address: UPSAddress;
}

export interface UPSShipParty {
  Name: string;
  Address: UPSAddress;
}

export interface UPSAddress {
  AddressLine: string | string[];
  City: string;
  StateProvinceCode: string;
  PostalCode: string;
  CountryCode: string;
  ResidentialAddressIndicator?: string;
}

export interface UPSService {
  Code: string;
  Description?: string;
}

export interface UPSPackage {
  PackagingType: {
    Code: string;
    Description?: string;
  };
  Dimensions: {
    UnitOfMeasurement: UPSUnitOfMeasurement;
    Length: string;
    Width: string;
    Height: string;
  };
  PackageWeight: {
    UnitOfMeasurement: UPSUnitOfMeasurement;
    Weight: string;
  };
}

export interface UPSUnitOfMeasurement {
  Code: string;
  Description?: string;
}

export interface UPSPaymentDetails {
  ShipmentCharge: Array<{
    Type: string;
    BillShipper?: {
      AccountNumber: string;
    };
  }>;
}

// ─── Rating Response Types ────────────────────────────────────────────────────

export interface UPSRateResponseWrapper {
  RateResponse: UPSRateResponse;
}

export interface UPSRateResponse {
  Response: UPSResponseHeader;
  RatedShipment: UPSRatedShipment | UPSRatedShipment[];
}

export interface UPSResponseHeader {
  ResponseStatus: {
    Code: string;
    Description: string;
  };
  Alert?: UPSAlert | UPSAlert[];
  TransactionReference?: {
    CustomerContext?: string;
  };
}

export interface UPSAlert {
  Code: string;
  Description: string;
}

export interface UPSRatedShipment {
  Service: UPSService;
  RatedShipmentAlert?: UPSAlert | UPSAlert[];
  BillingWeight: {
    UnitOfMeasurement: UPSUnitOfMeasurement;
    Weight: string;
  };
  TransportationCharges: UPSCharge;
  ServiceOptionsCharges: UPSCharge;
  TotalCharges: UPSCharge;
  NegotiatedRateCharges?: {
    TotalCharge: UPSCharge;
  };
  GuaranteedDelivery?: {
    BusinessDaysInTransit: string;
    DeliveryByTime?: string;
  };
  RatedPackage?: UPSRatedPackage | UPSRatedPackage[];
  ItemizedCharges?: UPSItemizedCharge | UPSItemizedCharge[];
  TimeInTransit?: {
    ServiceSummary?: {
      Service?: {
        Description?: string;
      };
      EstimatedArrival?: {
        Arrival?: {
          Date?: string;
          Time?: string;
        };
        BusinessDaysInTransit?: string;
      };
    };
  };
}

export interface UPSCharge {
  CurrencyCode: string;
  MonetaryValue: string;
}

export interface UPSRatedPackage {
  TransportationCharges: UPSCharge;
  ServiceOptionsCharges: UPSCharge;
  TotalCharges: UPSCharge;
  ItemizedCharges?: UPSItemizedCharge | UPSItemizedCharge[];
}

export interface UPSItemizedCharge {
  Code: string;
  Description?: string;
  CurrencyCode: string;
  MonetaryValue: string;
  SubType?: string;
}

// ─── Error Response Types ─────────────────────────────────────────────────────

export interface UPSErrorResponse {
  response: {
    errors: UPSErrorDetail[];
  };
}

export interface UPSErrorDetail {
  code: string;
  message: string;
}

// ─── UPS Service Code Map ─────────────────────────────────────────────────────

/**
 * Maps UPS service codes to human-readable names.
 * Used for normalizing responses when the API doesn't include a description.
 */
export const UPS_SERVICE_CODES: Record<string, string> = {
  '01': 'UPS Next Day Air',
  '02': 'UPS 2nd Day Air',
  '03': 'UPS Ground',
  '07': 'UPS Worldwide Express',
  '08': 'UPS Worldwide Expedited',
  '11': 'UPS Standard',
  '12': 'UPS 3 Day Select',
  '13': 'UPS Next Day Air Saver',
  '14': 'UPS Next Day Air Early',
  '54': 'UPS Worldwide Express Plus',
  '59': 'UPS 2nd Day Air A.M.',
  '65': 'UPS Worldwide Saver',
  '72': 'UPS Worldwide Economy DDP',
  '96': 'UPS Worldwide Express Freight',
};

/** Canonical carrier identifier — import this instead of hardcoding 'UPS' */
export const UPS_CARRIER_ID = 'UPS';

/** Default UPS API version per the latest spec */
export const UPS_API_VERSION = 'v2409';

/** Default packaging type: Customer Supplied Package */
export const UPS_DEFAULT_PACKAGING_CODE = '02';
