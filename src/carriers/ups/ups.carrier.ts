import type {
  CarrierProvider,
  CarrierOperation,
  OperationName,
} from '../base/carrier.interface.js';
import { OperationNames } from '../base/carrier.interface.js';
import { HttpClient } from '../base/http-client.js';
import { UPSAuthProvider } from './ups.auth.js';
import { UPSRateOperation } from './operations/rate.operation.js';
import { UPS_CARRIER_ID } from './ups.types.js';
import { CarrierError } from '../../errors/index.js';
import type { AppConfig } from '../../config/index.js';

/**
 * UPS carrier provider.
 *
 * Wires together auth, HTTP client, and all supported operations
 * into a single CarrierProvider that the ShippingService can use.
 *
 * To add a new UPS operation (e.g. label purchase):
 * 1. Create src/carriers/ups/operations/label.operation.ts
 * 2. Register it in the operations map below
 * That's it — no other file needs to change.
 */
export class UPSCarrier implements CarrierProvider {
  readonly carrierId = UPS_CARRIER_ID;
  readonly displayName = 'United Parcel Service';

  private readonly operations: Map<string, CarrierOperation<unknown, unknown>>;

  constructor(config: AppConfig) {
    // Auth provider handles token lifecycle transparently
    const authProvider = new UPSAuthProvider({
      clientId: config.ups.clientId,
      clientSecret: config.ups.clientSecret,
      authUrl: config.ups.authUrl,
    });

    // HTTP client injects auth and handles error mapping
    const httpClient = new HttpClient({
      baseUrl: config.ups.baseUrl,
      timeoutMs: config.http.timeoutMs,
      carrier: this.carrierId,
      authProvider,
      // UPS-specific error shape: { response: { errors: [{ message }] } }
      extractErrorMessage: (data: unknown) => {
        if (data && typeof data === 'object') {
          const obj = data as Record<string, unknown>;
          const resp = obj['response'] as Record<string, unknown> | undefined;
          const errors = resp?.['errors'] as Array<{ message?: string }> | undefined;
          if (Array.isArray(errors) && errors.length > 0) {
            return errors.map((e) => e.message ?? 'Unknown error').join('; ');
          }
        }
        return undefined;
      },
    });

    // Register all supported operations
    this.operations = new Map<string, CarrierOperation<unknown, unknown>>([
      [
        OperationNames.RATE,
        new UPSRateOperation(httpClient, config.ups.accountNumber),
      ],
      // Future operations would be registered here:
      // [OperationNames.LABEL, new UPSLabelOperation(httpClient, ...)],
      // [OperationNames.TRACK, new UPSTrackOperation(httpClient, ...)],
    ]);
  }

  getOperation<TRequest, TResponse>(
    name: OperationName,
  ): CarrierOperation<TRequest, TResponse> {
    const operation = this.operations.get(name);
    if (!operation) {
      throw new CarrierError(
        `UPS does not support operation "${name}". Supported: ${this.getSupportedOperations().join(', ')}`,
        'UNSUPPORTED_OPERATION',
        this.carrierId,
      );
    }
    return operation as CarrierOperation<TRequest, TResponse>;
  }

  getSupportedOperations(): OperationName[] {
    return Array.from(this.operations.keys());
  }
}
