import { describe, it, expect } from 'vitest';
import { sanitizeResponse, SENSITIVE_KEYS } from '../src/utils/sanitize.js';

describe('sanitizeResponse', () => {
  it('removes sensitive keys at any depth, including inside arrays', () => {
    const input = {
      name: 'Jane',
      contact_inboxes: [
        { inbox: { name: 'WA', provider_config: { api_key: 'secret', phone_number_id: '1' } } },
      ],
      nested: { deep: [{ hmac_token: 'h', webhook_verify_token: 'w', keep: 1 }] },
    };
    expect(sanitizeResponse(input)).toEqual({
      name: 'Jane',
      contact_inboxes: [{ inbox: { name: 'WA' } }],
      nested: { deep: [{ keep: 1 }] },
    });
  });

  it('returns primitives and null unchanged', () => {
    expect(sanitizeResponse(null)).toBeNull();
    expect(sanitizeResponse(undefined)).toBeUndefined();
    expect(sanitizeResponse(5)).toBe(5);
    expect(sanitizeResponse('x')).toBe('x');
    expect(sanitizeResponse(false)).toBe(false);
    expect(sanitizeResponse([1, null, [2]])).toEqual([1, null, [2]]);
  });

  it('does not mutate the input', () => {
    const input = { a: { provider_config: { api_key: 'k' }, b: 1 } };
    const snapshot = JSON.parse(JSON.stringify(input));
    sanitizeResponse(input);
    expect(input).toEqual(snapshot);
  });

  it('handles cycles without overflowing', () => {
    const a: Record<string, unknown> = { name: 'a', provider_config: 'x' };
    a.self = a;
    const out = sanitizeResponse(a) as Record<string, unknown>;
    expect(out.name).toBe('a');
    expect(out.self).toBe('[Circular]');
    expect(out).not.toHaveProperty('provider_config');
  });

  it('keeps repeated (non-cyclic) references intact', () => {
    const shared = { x: 1 };
    expect(sanitizeResponse({ a: shared, b: shared })).toEqual({ a: { x: 1 }, b: { x: 1 } });
  });

  it('strips user credentials from profile payloads but keeps normal fields', () => {
    const profile = { id: 1, name: 'Agent', email: 'agent@example.com', access_token: 't', pubsub_token: 'p' };
    expect(sanitizeResponse(profile)).toEqual({ id: 1, name: 'Agent', email: 'agent@example.com' });
  });

  it('strips channel credentials from inbox payloads', () => {
    const inbox = {
      id: 3,
      name: 'Email',
      channel_type: 'Channel::Email',
      website_token: 'public-widget-token',
      imap_password: 'x',
      smtp_password: 'x',
      auth_token: 'x',
      secret: 'x',
      callback_auth_password: 'x',
      provider_config: { api_key: 'x' },
    };
    expect(sanitizeResponse(inbox)).toEqual({
      id: 3,
      name: 'Email',
      channel_type: 'Channel::Email',
      website_token: 'public-widget-token',
    });
  });

  it('exposes the key list for extension', () => {
    expect(SENSITIVE_KEYS).toEqual(expect.arrayContaining(['provider_config', 'access_token', 'secret']));
  });
});
