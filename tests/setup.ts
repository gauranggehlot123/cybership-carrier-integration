import { beforeAll, afterEach, afterAll } from 'vitest';
import { setupServer } from 'msw/node';
import { HttpResponse, http } from 'msw';

/**
 * Shared msw server for all integration tests.
 *
 * Tests add their own request handlers via server.use() for
 * per-test stubbing. The server resets handlers after each test
 * so stubs don't leak between tests.
 */
export const server = setupServer();

beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
});

afterEach(() => {
  server.resetHandlers();
});

afterAll(() => {
  server.close();
});

// Re-export msw utilities so tests can import from a single place
export { http, HttpResponse };
