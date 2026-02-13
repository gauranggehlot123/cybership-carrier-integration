/**
 * Carrier-agnostic domain models.
 *
 * These types represent the public API surface of the shipping service.
 * Callers never need to know about UPS/FedEx/USPS-specific shapes —
 * everything is expressed in these normalized types.
 */

// ─── Address ──────────────────────────────────────────────────────────────────

export interface Address {
  /** Full name of the person or company */
  name: string;
  /** Street address lines (1–3) */
  addressLines: string[];
  /** City name */
  city: string;
  /** State or province code (e.g. "MD", "ON") */
  stateProvinceCode: string;
  /** Postal / ZIP code */
  postalCode: string;
  /** ISO 3166-1 alpha-2 country code (e.g. "US", "CA") */
  countryCode: string;
  /** Whether this is a residential address */
  isResidential?: boolean;
}

// ─── Package ──────────────────────────────────────────────────────────────────

export type WeightUnit = 'LBS' | 'KGS';
export type DimensionUnit = 'IN' | 'CM';

export interface PackageDimensions {
  length: number;
  width: number;
  height: number;
  unit: DimensionUnit;
}

export interface PackageWeight {
  value: number;
  unit: WeightUnit;
}

export interface Package {
  dimensions: PackageDimensions;
  weight: PackageWeight;
  /** Optional packaging type description (e.g. "Customer Supplied Package") */
  packagingType?: string;
}

// ─── Rate Request ─────────────────────────────────────────────────────────────

export interface RateRequest {
  /** Origin / ship-from address */
  origin: Address;
  /** Destination / ship-to address */
  destination: Address;
  /** One or more packages in the shipment */
  packages: Package[];
  /**
   * Optional: specific carrier service code to rate (e.g. "03" for UPS Ground).
   * When omitted, the service performs rate shopping across all available services.
   */
  serviceCode?: string;
  /** Which carrier to use. Defaults to the first registered carrier if omitted. */
  carrier?: string;
  /** Optional shipper account number for negotiated rates */
  shipperAccountNumber?: string;
}

// ─── Rate Quote ───────────────────────────────────────────────────────────────

export interface RateQuote {
  /** Carrier identifier (e.g. "UPS", "FEDEX") */
  carrier: string;
  /** Carrier-specific service code (e.g. "03") */
  serviceCode: string;
  /** Human-readable service name (e.g. "UPS Ground") */
  serviceName: string;
  /** Total shipping cost */
  totalCharges: number;
  /** ISO 4217 currency code (e.g. "USD") */
  currency: string;
  /** Estimated transit business days, if available */
  transitDays?: number;
  /** Guaranteed delivery date/time, if available */
  guaranteedDelivery?: string;
  /** Itemized surcharges included in totalCharges */
  surcharges: Surcharge[];
  /** Any warnings returned by the carrier */
  warnings: string[];
}

export interface Surcharge {
  code: string;
  description: string;
  amount: number;
  currency: string;
}
