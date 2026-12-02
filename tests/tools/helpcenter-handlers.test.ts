import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import nock from 'nock';
import { ChatwootClient } from '../../src/api/client.js';
import { handleHelpCenterToolCall } from '../../src/tools/helpcenter/handlers.js';

const BASE_URL = 'https://chatwoot.example.com';
const ACCOUNT_ID = 1;
const API_TOKEN = 'test-token';

describe('Help Center Handlers', () => {
  let client: ChatwootClient;
  let scope: nock.Scope;

  beforeEach(() => {
    client = new ChatwootClient({ baseUrl: BASE_URL, accountId: ACCOUNT_ID, apiToken: API_TOKEN });
    scope = nock(`${BASE_URL}/api/v1/accounts/${ACCOUNT_ID}`, {
      reqheaders: { api_access_token: API_TOKEN },
    });
  });

  afterEach(() => {
    nock.cleanAll();
  });

  // ─── Portals ──────────────────────────────────────

  it('helpcenter_list_portals lists portals', async () => {
    scope.get('/portals').reply(200, [{ id: 1, slug: 'help' }]);
    const result = await handleHelpCenterToolCall(client, 'helpcenter_list_portals', {}, false);
    const data = JSON.parse((result.content[0] as { text: string }).text);
    expect(Array.isArray(data)).toBe(true);
    expect(result.isError).toBeFalsy();
  });

  it('helpcenter_create_portal creates a portal', async () => {
    scope.post('/portals').reply(200, { id: 1, slug: 'help', name: 'Help' });
    const result = await handleHelpCenterToolCall(client, 'helpcenter_create_portal', {
      name: 'Help', slug: 'help',
    }, false);
    expect(result.isError).toBeFalsy();
  });

  it('helpcenter_get_portal gets a portal', async () => {
    scope.get('/portals/help').reply(200, { id: 1, slug: 'help' });
    const result = await handleHelpCenterToolCall(client, 'helpcenter_get_portal', {
      portal_id: 'help',
    }, false);
    expect(result.isError).toBeFalsy();
  });

  it('helpcenter_update_portal updates a portal', async () => {
    scope.patch('/portals/help').reply(200, { id: 1, slug: 'help', name: 'Updated' });
    const result = await handleHelpCenterToolCall(client, 'helpcenter_update_portal', {
      portal_id: 'help', name: 'Updated',
    }, false);
    expect(result.isError).toBeFalsy();
  });

  it('helpcenter_delete_portal deletes a portal', async () => {
    scope.delete('/portals/help').reply(200, {});
    const result = await handleHelpCenterToolCall(client, 'helpcenter_delete_portal', {
      portal_id: 'help',
    }, false);
    expect(result.isError).toBeFalsy();
  });

  // ─── Articles ─────────────────────────────────────

  it('helpcenter_list_articles lists articles', async () => {
    scope.get('/portals/help/articles').query(true).reply(200, [{ id: 1, title: 'Test' }]);
    const result = await handleHelpCenterToolCall(client, 'helpcenter_list_articles', {
      portal_id: 'help',
    }, false);
    expect(result.isError).toBeFalsy();
  });

  it('helpcenter_create_article creates an article', async () => {
    scope.post('/portals/help/articles').reply(200, { id: 1, title: 'New', slug: 'new' });
    const result = await handleHelpCenterToolCall(client, 'helpcenter_create_article', {
      portal_id: 'help', title: 'New', slug: 'new',
    }, false);
    expect(result.isError).toBeFalsy();
  });

  it('helpcenter_get_article gets an article', async () => {
    scope.get('/portals/help/articles/1').reply(200, { id: 1, title: 'Test' });
    const result = await handleHelpCenterToolCall(client, 'helpcenter_get_article', {
      portal_id: 'help', article_id: 1,
    }, false);
    expect(result.isError).toBeFalsy();
  });

  it('helpcenter_update_article updates an article', async () => {
    scope.patch('/portals/help/articles/1').reply(200, { id: 1, title: 'Updated' });
    const result = await handleHelpCenterToolCall(client, 'helpcenter_update_article', {
      portal_id: 'help', article_id: 1, title: 'Updated',
    }, false);
    expect(result.isError).toBeFalsy();
  });

  it('helpcenter_delete_article deletes an article', async () => {
    scope.delete('/portals/help/articles/1').reply(200, {});
    const result = await handleHelpCenterToolCall(client, 'helpcenter_delete_article', {
      portal_id: 'help', article_id: 1,
    }, false);
    expect(result.isError).toBeFalsy();
  });

  // ─── Categories ───────────────────────────────────

  it('helpcenter_list_categories lists categories', async () => {
    scope.get('/portals/help/categories').query(true).reply(200, [{ id: 1, name: 'FAQ' }]);
    const result = await handleHelpCenterToolCall(client, 'helpcenter_list_categories', {
      portal_id: 'help',
    }, false);
    expect(result.isError).toBeFalsy();
  });

  it('helpcenter_create_category creates a category', async () => {
    scope.post('/portals/help/categories').reply(200, { id: 1, name: 'FAQ' });
    const result = await handleHelpCenterToolCall(client, 'helpcenter_create_category', {
      portal_id: 'help', name: 'FAQ',
    }, false);
    expect(result.isError).toBeFalsy();
  });

  it('helpcenter_get_category gets a category', async () => {
    scope.get('/portals/help/categories/1').reply(200, { id: 1, name: 'FAQ' });
    const result = await handleHelpCenterToolCall(client, 'helpcenter_get_category', {
      portal_id: 'help', category_id: 1,
    }, false);
    expect(result.isError).toBeFalsy();
  });

  it('helpcenter_update_category updates a category', async () => {
    scope.patch('/portals/help/categories/1').reply(200, { id: 1, name: 'Updated' });
    const result = await handleHelpCenterToolCall(client, 'helpcenter_update_category', {
      portal_id: 'help', category_id: 1, name: 'Updated',
    }, false);
    expect(result.isError).toBeFalsy();
  });

  it('helpcenter_delete_category deletes a category', async () => {
    scope.delete('/portals/help/categories/1').reply(200, {});
    const result = await handleHelpCenterToolCall(client, 'helpcenter_delete_category', {
      portal_id: 'help', category_id: 1,
    }, false);
    expect(result.isError).toBeFalsy();
  });

  // ─── Safe Mode ────────────────────────────────────

  it('blocks helpcenter_delete_portal in safe mode', async () => {
    const result = await handleHelpCenterToolCall(client, 'helpcenter_delete_portal', {
      portal_id: 'help',
    }, true);
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain('MCP_SAFE_MODE');
  });

  it('blocks helpcenter_delete_article in safe mode', async () => {
    const result = await handleHelpCenterToolCall(client, 'helpcenter_delete_article', {
      portal_id: 'help', article_id: 1,
    }, true);
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain('MCP_SAFE_MODE');
  });

  it('allows reads in safe mode', async () => {
    scope.get('/portals').reply(200, []);
    const result = await handleHelpCenterToolCall(client, 'helpcenter_list_portals', {}, true);
    expect(result.isError).toBeFalsy();
  });

  // ─── Error Handling ───────────────────────────────

  it('returns error for unknown help center tool', async () => {
    const result = await handleHelpCenterToolCall(client, 'helpcenter_nonexistent', {}, false);
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain('Unknown help center tool');
  });

  it('handles API errors gracefully', async () => {
    scope.get('/portals/nonexistent').reply(404, { message: 'Not found' });
    const result = await handleHelpCenterToolCall(client, 'helpcenter_get_portal', {
      portal_id: 'nonexistent',
    }, false);
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain('404');
  });

  it('helpcenter_bulk_update_articles_status returns the expected result', async () => {
    const data = { ids: [1, 2, 3], status: 'published' as const };
    scope.patch('/portals/help/articles/bulk_actions/update_status', data).reply(200);
    const result = await handleHelpCenterToolCall(client, 'helpcenter_bulk_update_articles_status', {
      portal_id: 'help', ...data, account_id: ACCOUNT_ID,
    }, false);
    expect(result.isError).toBe(false);
    expect(result.content).toEqual([{ type: 'text', text: 'Requested status "published" for 3 article ID(s). Chatwoot silently skips IDs that are not in this portal; use helpcenter_list_articles to verify.' }]);
    scope.done();
  });

  it('helpcenter_bulk_update_articles_status reports 422 errors', async () => {
    const data = { ids: [1, 2, 3], status: 'published' as const };
    scope.patch('/portals/help/articles/bulk_actions/update_status', data).reply(422, { message: 'Validation failed' });
    const result = await handleHelpCenterToolCall(client, 'helpcenter_bulk_update_articles_status', {
      portal_id: 'help', ...data,
    }, false);
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toBe('Chatwoot API Error (422): Validation failed');
    scope.done();
  });

  it('helpcenter_bulk_update_articles_category returns the expected result', async () => {
    const data = { ids: [1, 2, 3], category_id: 1 };
    scope.patch('/portals/help/articles/bulk_actions/update_category', data).reply(200);
    const result = await handleHelpCenterToolCall(client, 'helpcenter_bulk_update_articles_category', {
      portal_id: 'help', ...data, account_id: ACCOUNT_ID,
    }, false);
    expect(result.isError).toBe(false);
    expect(result.content).toEqual([{ type: 'text', text: 'Requested category 1 for 3 article ID(s). Chatwoot silently skips IDs that are not in this portal; use helpcenter_list_articles to verify.' }]);
    scope.done();
  });

  it('helpcenter_bulk_update_articles_category reports 422 errors', async () => {
    const data = { ids: [1, 2, 3], category_id: 1 };
    scope.patch('/portals/help/articles/bulk_actions/update_category', data).reply(422, { message: 'Validation failed' });
    const result = await handleHelpCenterToolCall(client, 'helpcenter_bulk_update_articles_category', {
      portal_id: 'help', ...data,
    }, false);
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toBe('Chatwoot API Error (422): Validation failed');
    scope.done();
  });

  it('helpcenter_bulk_delete_articles returns the expected result', async () => {
    const data = { ids: [1, 2, 3] };
    scope.delete('/portals/help/articles/bulk_actions/delete_articles', data).reply(200);
    const result = await handleHelpCenterToolCall(client, 'helpcenter_bulk_delete_articles', {
      portal_id: 'help', ...data, account_id: ACCOUNT_ID,
    }, false);
    expect(result.isError).toBe(false);
    expect(result.content).toEqual([{ type: 'text', text: 'Requested deletion of 3 article ID(s). Chatwoot silently skips IDs that are not in this portal; use helpcenter_list_articles to verify.' }]);
    scope.done();
  });

  it('helpcenter_bulk_delete_articles surfaces 422 when no article matches', async () => {
    const data = { ids: [999] };
    scope.delete('/portals/help/articles/bulk_actions/delete_articles', data).reply(422, { message: 'No articles found' });
    const result = await handleHelpCenterToolCall(client, 'helpcenter_bulk_delete_articles', {
      portal_id: 'help', ...data, account_id: ACCOUNT_ID,
    }, false);
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toBe('Chatwoot API Error (422): No articles found');
    scope.done();
  });

  it('helpcenter_remove_portal_locale returns the expected result', async () => {
    const data = { locale: 'es' };
    scope.delete('/portals/help/remove_locale').query(data).reply(200, { id: 1, slug: 'help', config: { allowed_locales: ['en'] } });
    const result = await handleHelpCenterToolCall(client, 'helpcenter_remove_portal_locale', {
      portal_id: 'help', ...data, account_id: ACCOUNT_ID,
    }, false);
    expect(result.isError).toBe(false);
    expect(JSON.parse((result.content[0] as { text: string }).text)).toEqual({ id: 1, slug: 'help', config: { allowed_locales: ['en'] } });
    scope.done();
  });

  it('helpcenter_remove_portal_locale reports 422 errors', async () => {
    const data = { locale: 'es' };
    scope.delete('/portals/help/remove_locale').query(data).reply(422, { message: 'Validation failed' });
    const result = await handleHelpCenterToolCall(client, 'helpcenter_remove_portal_locale', {
      portal_id: 'help', ...data,
    }, false);
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toBe('Chatwoot API Error (422): Validation failed');
    scope.done();
  });

});
