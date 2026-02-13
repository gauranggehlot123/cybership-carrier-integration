import type { CarrierOperation } from '../../base/carrier.interface.js';
import type { HttpClient } from '../../base/http-client.js';
import type { RateRequest, RateQuote } from '../../../domain/models.js';
import { rateRequestSchema } from '../../../domain/schemas.js';
import { ValidationError, CarrierError } from '../../../errors/index.js';
import type { UPSRateRequestWrapper, UPSRateResponseWrapper } from '../ups.types.js';
import { UPS_API_VERSION, UPS_CARRIER_ID } from '../ups.types.js';
import {
  buildUPSRateRequest,
  getRequestOption,
  normalizeUPSRateResponse,
} from '../ups.mappers.js';


/**
 * UPS Rating operation.
 *
 * Accepts a domain RateRequest, validates it, transforms it into the
 * UPS wire format, calls the UPS Rating API, and normalizes the
 * response back into domain RateQuote[].
 *
 * The caller sees only domain types — never UPS-specific shapes.
 */
export class UPSRateOperation implements CarrierOperation<RateRequest, RateQuote[]> {
  constructor(
    private readonly httpClient: HttpClient,
    private readonly accountNumber?: string,
  ) {}

  async execute(request: RateRequest): Promise<RateQuote[]> {
    // 1. Validate and normalize input before making any external call.
    //    We use the Zod-parsed output (not the raw input) so that transforms
    //    like .toUpperCase() on countryCode are applied downstream.
    const validated = this.validate(request);

    // 2. Transform domain request -> UPS wire format
    const upsRequest: UPSRateRequestWrapper = buildUPSRateRequest(
      validated,
      this.accountNumber,
    );

    // 3. Determine the API path based on rate vs. shop
    const requestOption = getRequestOption(validated);
    const path = `/rating/${UPS_API_VERSION}/${requestOption}`;

    // 4. Call the UPS Rating API
    const response = await this.httpClient.post<
      UPSRateRequestWrapper,
      UPSRateResponseWrapper
    >(path, upsRequest, {
      transId: crypto.randomUUID(),
      transactionSrc: 'cybership',
    });

    // 5. Guard against malformed responses
    if (!response.data?.RateResponse) {
      throw new CarrierError(
        'UPS returned an unexpected response format',
        'MALFORMED_RESPONSE',
        UPS_CARRIER_ID,
        response.status,
        response.data,
      );
    }

    // 6. Normalize UPS response -> domain RateQuote[]
    return normalizeUPSRateResponse(response.data);
  }

  /**
   * Validates and returns the Zod-parsed request so that schema
   * transforms (e.g. countryCode.toUpperCase()) are applied.
   */
  private validate(request: RateRequest): RateRequest {
    const result = rateRequestSchema.safeParse(request);
    if (!result.success) {
      const fieldErrors = result.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      }));
      throw new ValidationError(
        `Invalid rate request: ${fieldErrors.map((e) => `${e.path}: ${e.message}`).join('; ')}`,
        UPS_CARRIER_ID,
        fieldErrors,
      );
    }
    return result.data as RateRequest;
  }
}
