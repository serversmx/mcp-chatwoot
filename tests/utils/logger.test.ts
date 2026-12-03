import { describe, it, expect, vi, afterEach } from 'vitest';
import { logger } from '../../src/utils/logger.js';

afterEach(() => vi.restoreAllMocks());

function captured(): string {
  const spy = vi.mocked(console.error);
  return spy.mock.calls.map((c) => String(c[0])).join('\n');
}

describe('logger', () => {
  it('prints the name and message of an Error instead of {}', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    logger.error('MCP Server error', new Error('Not Acceptable: Client must accept both types'));
    const line = captured();
    expect(line).toContain('"name":"Error"');
    expect(line).toContain('Not Acceptable: Client must accept both types');
    expect(line).not.toContain(' {}');
  });

  it('keeps a numeric statusCode and never the stack or extra properties', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const err = Object.assign(new Error('boom'), { statusCode: 401, config: { headers: { api_access_token: 'secret-value' } } });
    logger.error('API error', err);
    const line = captured();
    expect(line).toContain('"statusCode":401');
    expect(line).not.toContain('secret-value');
    expect(line).not.toContain('at ');
  });

  it('truncates long error messages', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    logger.error('long', new Error('x'.repeat(2000)));
    expect(captured().length).toBeLessThan(700);
  });

  it('serializes plain data as before', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    logger.error('plain', { a: 1 });
    expect(captured()).toContain('{"a":1}');
  });
});
