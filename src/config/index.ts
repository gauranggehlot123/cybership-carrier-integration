import { z } from 'zod';
import dotenv from 'dotenv';

dotenv.config();

/**
 * Zod schema for all environment-based configuration.
 * Every secret and environment-specific value is validated at startup —
 * the process fails fast with a clear message if anything is missing.
 */
const configSchema = z.object({
  ups: z.object({
    clientId: z.string().min(1, 'UPS_CLIENT_ID is required'),
    clientSecret: z.string().min(1, 'UPS_CLIENT_SECRET is required'),
    accountNumber: z.string().min(1, 'UPS_ACCOUNT_NUMBER is required'),
    baseUrl: z.string().url('UPS_BASE_URL must be a valid URL'),
    authUrl: z.string().url('UPS_AUTH_URL must be a valid URL'),
  }),
  http: z.object({
    timeoutMs: z.number().int().positive().default(10_000),
  }),
});

export type AppConfig = z.infer<typeof configSchema>;

/**
 * Loads and validates configuration from environment variables.
 * Throws a descriptive ZodError if any required value is missing or malformed.
 */
export function loadConfig(overrides?: Partial<Record<string, string>>): AppConfig {
  const env = { ...process.env, ...overrides };

  return configSchema.parse({
    ups: {
      clientId: env['UPS_CLIENT_ID'],
      clientSecret: env['UPS_CLIENT_SECRET'],
      accountNumber: env['UPS_ACCOUNT_NUMBER'],
      baseUrl: env['UPS_BASE_URL'] ?? 'https://wwwcie.ups.com/api',
      authUrl: env['UPS_AUTH_URL'] ?? 'https://wwwcie.ups.com/security/v1/oauth/token',
    },
    http: {
      timeoutMs: Number(env['REQUEST_TIMEOUT_MS']) || 10_000,
    },
  });
}

/**
 * Creates a config object from explicit values — useful in tests
 * where you don't want to rely on environment variables.
 */
export function createTestConfig(partial?: Partial<AppConfig>): AppConfig {
  return configSchema.parse({
    ups: {
      clientId: partial?.ups?.clientId ?? 'test-client-id',
      clientSecret: partial?.ups?.clientSecret ?? 'test-client-secret',
      accountNumber: partial?.ups?.accountNumber ?? 'test-account',
      baseUrl: partial?.ups?.baseUrl ?? 'https://wwwcie.ups.com/api',
      authUrl: partial?.ups?.authUrl ?? 'https://wwwcie.ups.com/security/v1/oauth/token',
    },
    http: {
      timeoutMs: partial?.http?.timeoutMs ?? 10_000,
    },
  });
}
