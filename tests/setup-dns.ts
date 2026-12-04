import { vi } from 'vitest';

// No test may resolve real names. Every host resolves to a public address unless a test overrides it
// with vi.mocked(lookup).mockResolvedValueOnce(...).
vi.mock('node:dns/promises', () => ({
  lookup: vi.fn(async () => [{ address: '93.184.216.34', family: 4 }]),
}));
