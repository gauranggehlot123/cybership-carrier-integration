import { z } from 'zod';

/**
 * Zod runtime validation schemas for all domain models.
 * These are used to validate input before any external call is made,
 * ensuring we never send malformed data to a carrier API.
 */

// ─── Address ──────────────────────────────────────────────────────────────────

export const addressSchema = z.object({
  name: z.string().min(1, 'Name is required'),
  addressLines: z
    .array(z.string().min(1))
    .min(1, 'At least one address line is required')
    .max(3, 'Maximum 3 address lines allowed'),
  city: z.string().min(1, 'City is required'),
  stateProvinceCode: z.string().min(1, 'State/province code is required'),
  postalCode: z.string().min(1, 'Postal code is required'),
  countryCode: z
    .string()
    .length(2, 'Country code must be a 2-letter ISO code')
    .toUpperCase(),
  isResidential: z.boolean().optional(),
});

// ─── Package ──────────────────────────────────────────────────────────────────

export const dimensionUnitSchema = z.enum(['IN', 'CM']);
export const weightUnitSchema = z.enum(['LBS', 'KGS']);

export const packageDimensionsSchema = z.object({
  length: z.number().positive('Length must be positive'),
  width: z.number().positive('Width must be positive'),
  height: z.number().positive('Height must be positive'),
  unit: dimensionUnitSchema,
});

export const packageWeightSchema = z.object({
  value: z.number().positive('Weight must be positive'),
  unit: weightUnitSchema,
});

export const packageSchema = z.object({
  dimensions: packageDimensionsSchema,
  weight: packageWeightSchema,
  packagingType: z.string().optional(),
});

// ─── Rate Request ─────────────────────────────────────────────────────────────

export const rateRequestSchema = z.object({
  origin: addressSchema,
  destination: addressSchema,
  packages: z
    .array(packageSchema)
    .min(1, 'At least one package is required'),
  serviceCode: z.string().optional(),
  carrier: z.string().optional(),
  shipperAccountNumber: z.string().optional(),
});

// ─── Rate Quote (for validating outbound normalized responses) ────────────────

export const surchargeSchema = z.object({
  code: z.string(),
  description: z.string(),
  amount: z.number(),
  currency: z.string(),
});

export const rateQuoteSchema = z.object({
  carrier: z.string(),
  serviceCode: z.string(),
  serviceName: z.string(),
  totalCharges: z.number(),
  currency: z.string(),
  transitDays: z.number().optional(),
  guaranteedDelivery: z.string().optional(),
  surcharges: z.array(surchargeSchema),
  warnings: z.array(z.string()),
});
