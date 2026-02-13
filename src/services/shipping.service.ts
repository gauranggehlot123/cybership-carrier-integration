import type { CarrierProvider } from '../carriers/base/carrier.interface.js';
import { OperationNames } from '../carriers/base/carrier.interface.js';
import type { RateRequest, RateQuote } from '../domain/models.js';
import { CarrierError } from '../errors/index.js';

/**
 * Top-level orchestrator for shipping operations.
 *
 * The ShippingService holds a registry of carriers and delegates
 * requests to the appropriate carrier's operation. Callers interact
 * with this service using only domain types — they never need to
 * know about UPS/FedEx internals.
 *
 * Adding a new carrier:
 * 1. Implement CarrierProvider (e.g. FedExCarrier)
 * 2. Register it: shippingService.registerCarrier(new FedExCarrier(config))
 * That's it. Existing code and callers are untouched.
 */
export class ShippingService {
  private readonly carriers: Map<string, CarrierProvider> = new Map();

  /**
   * Registers a carrier provider. The carrier's carrierId is used
   * as the lookup key (case-insensitive).
   */
  registerCarrier(carrier: CarrierProvider): void {
    this.carriers.set(carrier.carrierId.toUpperCase(), carrier);
  }

  /**
   * Returns all registered carrier IDs.
   */
  getRegisteredCarriers(): string[] {
    return Array.from(this.carriers.keys());
  }

  /**
   * Fetches rate quotes for a shipment.
   *
   * If `request.carrier` is specified, only that carrier is queried.
   * If omitted, the first registered carrier is used (future: query all carriers).
   *
   * @returns Normalized rate quotes — the caller never sees carrier-specific types
   */
  async getRates(request: RateRequest): Promise<RateQuote[]> {
    const carrier = this.resolveCarrier(request.carrier);

    const operation = carrier.getOperation<RateRequest, RateQuote[]>(
      OperationNames.RATE,
    );

    return operation.execute(request);
  }

  /**
   * Rate-shop across all registered carriers.
   * Returns a flat array of quotes from every carrier, sorted by totalCharges ascending.
   */
  async shopRates(request: Omit<RateRequest, 'carrier'>): Promise<RateQuote[]> {
    if (this.carriers.size === 0) {
      throw new CarrierError(
        'No carriers registered',
        'NO_CARRIERS',
        'SYSTEM',
      );
    }

    const results = await Promise.allSettled(
      Array.from(this.carriers.values()).map(async (carrier) => {
        const operation = carrier.getOperation<RateRequest, RateQuote[]>(
          OperationNames.RATE,
        );
        return operation.execute({ ...request, carrier: carrier.carrierId });
      }),
    );

    const quotes: RateQuote[] = [];
    const errors: CarrierError[] = [];

    for (const result of results) {
      if (result.status === 'fulfilled') {
        quotes.push(...result.value);
      } else {
        // Collect errors but don't fail the entire request —
        // partial results are better than no results.
        if (result.reason instanceof CarrierError) {
          errors.push(result.reason);
        }
      }
    }

    // If every carrier failed, throw the first error
    if (quotes.length === 0 && errors.length > 0) {
      throw errors[0]!;
    }

    // Sort by total charges ascending (cheapest first)
    return quotes.sort((a, b) => a.totalCharges - b.totalCharges);
  }

  // ── Private ─────────────────────────────────────────────────────────────

  private resolveCarrier(carrierId?: string): CarrierProvider {
    if (carrierId) {
      const carrier = this.carriers.get(carrierId.toUpperCase());
      if (!carrier) {
        throw new CarrierError(
          `Carrier "${carrierId}" is not registered. Available: ${this.getRegisteredCarriers().join(', ')}`,
          'UNKNOWN_CARRIER',
          carrierId,
        );
      }
      return carrier;
    }

    // Default to the first registered carrier
    const first = this.carriers.values().next().value;
    if (!first) {
      throw new CarrierError(
        'No carriers registered',
        'NO_CARRIERS',
        'SYSTEM',
      );
    }
    return first;
  }
}
