import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import nock from 'nock';
import { realpath, mkdtemp, writeFile, readFile, symlink, link, mkdir, stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { lookup } from 'node:dns/promises';
import { createServer } from 'node:http';
import { vi } from 'vitest';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ChatwootClient } from '../../src/api/client.js';
import { handleToolCall } from '../../src/tools/handlers.js';
import { ChatwootPlatformClient } from '../../src/api/platform-client.js';
import { handlePlatformToolCall } from '../../src/tools/platform/handlers.js';
import { handleEnterpriseToolCall } from '../../src/tools/enterprise/handlers.js';
import { attachmentPath, readAttachment, saveAttachment } from '../../src/utils/attachments.js';
import { sanitizeResponse } from '../../src/utils/sanitize.js';
import { tools } from '../../src/tools/definitions.js';
import { validateToolArgs } from '../../src/tools/input-guard.js';
const base = 'https://chatwoot.example.com';
const client = new ChatwootClient({ baseUrl: base, apiToken: 'test-token', accountId: 1 });
const scope = () => nock(`${base}/api/v1/accounts/1`);
const call = (name: string, args: Record<string, unknown> = {}) => handleToolCall(client, name, args);
const data = (r: Awaited<ReturnType<typeof call>>) => JSON.parse((r.content[0] as { text: string }).text);
let dir: string; // MCP_ATTACHMENTS_DIR
let acct: string; // per-account subdirectory of account 1 (the client's default account)
beforeEach(async () => { nock.disableNetConnect(); dir = await realpath(await mkdtemp(join(tmpdir(), 'chatwoot-attachments-'))); process.env.MCP_ATTACHMENTS_DIR = dir; acct = join(dir, '1'); await mkdir(acct, { mode: 0o700 }); });
afterEach(() => { nock.cleanAll(); for (const k of ['MCP_ATTACHMENTS_DIR', 'MCP_ATTACHMENT_MAX_BYTES', 'MCP_SAFE_MODE', 'MCP_READ_ONLY', 'MCP_ATTACHMENT_PUBLIC_ORIGIN', 'MCP_ATTACHMENT_STORAGE_HOSTS', 'MCP_ALLOW_PRIVATE_URLS']) delete process.env[k]; });

describe('search, dashboard apps and CSAT', () => {
  const cases = [
    ['search_messages', { q: 'hello', inbox_id: 4, since: '100', until: '200', page: 2 }, 'get', '/search/messages', undefined, { q: 'hello', inbox_id: 4, since: '100', until: '200', page: 2 }],
    ['list_dashboard_apps', {}, 'get', '/dashboard_apps', undefined, undefined],
    ['create_dashboard_app', { title: 'Bot', url: 'https://app.example.com/bot' }, 'post', '/dashboard_apps', { dashboard_app: { title: 'Bot', content: [{ type: 'frame', url: 'https://app.example.com/bot' }] } }, undefined],
    ['update_dashboard_app', { dashboard_app_id: 2, title: 'New' }, 'patch', '/dashboard_apps/2', { dashboard_app: { title: 'New' } }, undefined],
    ['delete_dashboard_app', { dashboard_app_id: 2 }, 'delete', '/dashboard_apps/2', undefined, undefined],
    ['list_csat_responses', { since: '100', until: '200', inbox_id: 4, user_ids: [2, 3], page: 2 }, 'get', '/csat_survey_responses', undefined, { since: '100', until: '200', inbox_id: 4, 'user_ids[]': [2, 3], page: 2 }],
    ['get_csat_metrics', { since: '100', until: '200', inbox_id: 4, user_ids: [2] }, 'get', '/csat_survey_responses/metrics', undefined, { since: '100', until: '200', inbox_id: 4, 'user_ids[]': '2' }],
  ] as const;
  for (const [name, args, method, path, body, query] of cases) {
    it(`${name}: success uses the documented route and body`, async () => {
      const s = scope()[method](path, body).query(query ?? {}).reply(200, { id: 2, payload: [] });
      expect((await call(name, args)).isError).not.toBe(true); expect(s.isDone()).toBe(true);
    });
    it(`${name}: API error`, async () => {
      const s = scope()[method](path, body).query(query ?? {}).reply(403, { error: 'Forbidden: admin required' });
      const result = await call(name, args);
      expect(result.isError).toBe(true); expect(JSON.stringify(result)).toContain('API Error (403): Forbidden: admin required'); expect(JSON.stringify(result)).not.toContain('test-token'); expect(s.isDone()).toBe(true);
    });
    it(`${name}: input rejected before request`, () => {
      expect(validateToolArgs(tools.find(t => t.name === name)!, { ...args, account_id: -1 }).ok).toBe(false);
    });
  }
  it('validates nonempty query, update fields, URLs and date order', async () => {
    for (const [name, args] of [
      ['search_messages', { q: '' }], ['search_messages', { q: 'x', since: '200', until: '100' }],
      ['create_dashboard_app', { title: 'X', url: 'file:///etc/passwd' }], ['update_dashboard_app', { dashboard_app_id: 1 }],
      ['update_agent_bot', { bot_id: 1 }], ['update_agent_bot', { bot_id: 1, outgoing_url: 'bad' }],
      ['list_csat_responses', { since: 'yesterday' }],
    ] as const) expect((await call(name, args)).isError).toBe(true);
  });
  it('list summaries preserve meta, and verbose remains sanitized', async () => {
    for (const [name, path, item] of [
      ['list_dashboard_apps', '/dashboard_apps', { id: 1, title: 'App', extra: 1, content: [{ url: 'https://app.example.com/path?x=1' }], access_token: 'NEVER' }],
      ['list_csat_responses', '/csat_survey_responses', { id: 1, rating: 5, extra: 1 }],
    ] as const) {
      scope().get(path).twice().reply(200, { payload: [item], meta: { count: 20 } });
      const compact = data(await call(name)); expect(compact.payload[0].extra).toBeUndefined(); expect(compact.meta.count).toBe(20);
      const full = data(await call(name, { verbose: true })); expect(full.payload[0].extra).toBe(1); expect(JSON.stringify(full)).not.toContain('NEVER');
    }
  });
});

describe('webhooks and credentials', () => {
  it('presence is true/false/unknown, never returns the value or secret URL parts', async () => {
    const webhooks = [
      { id: 1, secret: 'NEVER', url: 'https://host.example/hook', subscriptions: ['message_created'], account_id: 1, extra: 'kept' },
      { id: 2, secret: '' }, { id: 3 }, { id: 4, has_secret: false },
    ];
    scope().get('/webhooks').reply(200, { payload: { webhooks } });
    const r = data(await call('list_webhooks'));
    expect(r.payload.webhooks.map((w: { has_secret: unknown }) => w.has_secret)).toEqual([true, false, null, false]);
    expect(JSON.stringify(r)).not.toContain('NEVER');
    // same fields as origin/main (no summary view), plus has_secret, without the secret value
    expect(r.payload.webhooks[0]).toEqual({ id: 1, url: 'https://host.example/hook', subscriptions: ['message_created'], account_id: 1, extra: 'kept', has_secret: true });
  });
  it('webhook API error', async () => {
    scope().get('/webhooks').reply(500, {});
    expect((await call('list_webhooks')).isError).toBe(true);
  });
  it('sanitizer strips credential fields by name (any case, any depth), including bot tokens and webhook secrets', () => {
    const r = JSON.stringify(sanitizeResponse({ Access_Token: 'NEVER', accessToken: 'NEVER', apiKey: 'NEVER', clientSecret: 'NEVER', cookies: 'NEVER', secret: 'NEVER', nested: { api_token: 'NEVER', agent_bots: [{ id: 1, access_token: 'NEVER' }], credentials: { value: 'NEVER' } } }));
    expect(r).not.toContain('NEVER');
    expect(r).toContain('"id":1');
  });
  it('sanitizer leaves URLs and text untouched so values round-trip (articles, canned responses, SSO links, data_url)', () => {
    const input = { content: 'See https://help.example.com/a/b?token=abc#x', data_url: base + '/rails/active_storage/blobs/redirect/1/f.png', thumb_url: 'https://cdn.example.com/t.png?v=2', url: 'https://app.chatwoot.com/auth/sso?token=abc', website_token: 'public-widget-token' };
    expect(sanitizeResponse(input)).toEqual(input);
  });
});

describe('attachment guards', () => {
  it('base guard: disabled in both directions without configured directory', async () => {
    await writeFile(join(acct, 'file.txt'), 'ok');
    delete process.env.MCP_ATTACHMENTS_DIR;
    await expect(readAttachment(join(acct, 'file.txt'), 1)).rejects.toThrow(/disabled/);
    await expect(saveAttachment(join(acct, 'denied.txt'), 1, Buffer.from('ok'))).rejects.toThrow(/disabled/);
  });
  it('path guard: rejects traversal (including normalized inside), absolute escape and hidden files', async () => {
    for (const path of ['../outside.txt', 'sub/../file.txt', '/tmp/outside.txt', '.hidden', 'sub/file.txt', 'sub\\file.txt']) await expect(attachmentPath(path, 1), path).rejects.toThrow();
    expect(await attachmentPath(join(acct, 'file.txt'), 1)).toBe(join(acct, 'file.txt'));
  });
  it('symlink guard: no reads outside and no overwriting through a link', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'outside-attachment-'));
    await writeFile(join(outside, 'value.txt'), 'private data');
    await symlink(join(outside, 'value.txt'), join(acct, 'link.txt'));
    await expect(readAttachment('link.txt', 1)).rejects.toThrow();
    await expect(saveAttachment('link.txt', 1, Buffer.from('changed'))).rejects.toThrow();
    expect(await readFile(join(outside, 'value.txt'), 'utf8')).toBe('private data');
  });
  it('base symlinks and hard links are rejected', async () => {
    await writeFile(join(acct, 'file.txt'), 'ok'); await link(join(acct, 'file.txt'), join(acct, 'hard.txt'));
    await expect(readAttachment('hard.txt', 1)).rejects.toThrow(/one hard link/);
    await mkdir(join(dir, 'nested')); const linkdir = join(dir, 'linked'); await symlink(join(dir, 'nested'), linkdir);
    process.env.MCP_ATTACHMENTS_DIR = linkdir;
    await expect(attachmentPath('file.txt', 1)).rejects.toThrow(/symlinks/);
  });
  it('size guard: caps both reads and writes', async () => {
    process.env.MCP_ATTACHMENT_MAX_BYTES = '2';
    await writeFile(join(acct, 'large.txt'), '123');
    await expect(readAttachment('large.txt', 1)).rejects.toThrow(/size limit/);
    await expect(saveAttachment('new.txt', 1, Buffer.from('123'))).rejects.toThrow(/size limit/);
  });
  it('regular file and no-overwrite guards', async () => {
    await mkdir(join(acct, 'directory')); await expect(readAttachment('directory', 1)).rejects.toThrow(/regular file/);
    await saveAttachment('new.txt', 1, Buffer.from('ok'));
    await expect(saveAttachment('new.txt', 1, Buffer.from('no'))).rejects.toThrow();
    expect(await readFile(join(acct, 'new.txt'), 'utf8')).toBe('ok');
  });
  it('account isolation: a file of account 1 cannot be read or sent as account 2', async () => {
    await writeFile(join(acct, 'secret.txt'), 'ACCT1');
    const hits: string[] = [];
    nock(base).persist().post(/.*/).reply(function () { hits.push(this.req.path); return [200, {}]; });
    const noDir = await call('send_message_attachment', { conversation_id: 2, path: 'secret.txt', account_id: 2 });
    expect(noDir.isError).toBe(true); expect(JSON.stringify(noDir)).toMatch(/No attachments directory for this account/);
    await mkdir(join(dir, '2'), { mode: 0o700 });
    for (const path of ['secret.txt', join(acct, 'secret.txt')]) {
      const result = await call('send_message_attachment', { conversation_id: 2, path, account_id: 2 });
      expect(result.isError, path).toBe(true);
    }
    await expect(readAttachment(join(acct, 'secret.txt'), 2)).rejects.toThrow(/direct child/);
    expect(hits).toEqual([]);
    // the same file is sendable as account 1
    nock.cleanAll();
    const s = nock(`${base}/api/v1/accounts/1`).post('/conversations/2/messages').reply(200, { id: 1 });
    expect((await call('send_message_attachment', { conversation_id: 2, path: 'secret.txt' })).isError).not.toBe(true);
    expect(s.isDone()).toBe(true);
  });
  it('downloads land in a 0700 subdirectory of the call account and an account directory symlink is refused', async () => {
    nock(`${base}/api/v1/accounts/3`).get('/conversations/2/messages').query({ before: 4 }).reply(200, { payload: [{ id: 3, attachments: [{ id: 5, data_url: base + '/file' }] }] });
    nock(base).get('/file').reply(200, 'THREE');
    const r = await call('download_message_attachment', { conversation_id: 2, message_id: 3, attachment_id: 5, path: 'three.txt', account_id: 3 });
    expect(r.isError, JSON.stringify(r)).not.toBe(true);
    expect(await readFile(join(dir, '3', 'three.txt'), 'utf8')).toBe('THREE');
    expect((await stat(join(dir, '3'))).mode & 0o777).toBe(0o700);
    await symlink(acct, join(dir, '4'));
    await expect(readAttachment('three.txt', 4)).rejects.toThrow(/real directory/);
    await expect(saveAttachment('x.txt', 4, Buffer.from('x'))).rejects.toThrow(/real directory/);
  });
  it('download: resolves IDs in the conversation, no API token on file fetch, saves locally', async () => {
    scope().get('/conversations/2/messages').query({ before: 4 }).reply(200, { payload: [{ id: 3, attachments: [{ id: 5, data_url: base + '/file' }] }] });
    const download = nock(base, { badheaders: ['api_access_token'] }).get('/file').reply(200, 'file data');
    expect((await call('download_message_attachment', { conversation_id: 2, message_id: 3, attachment_id: 5, path: 'download.txt' })).isError).not.toBe(true);
    expect(await readFile(join(acct, 'download.txt'), 'utf8')).toBe('file data'); expect(download.isDone()).toBe(true);
  });
  it('download API error, missing attachment and invalid ID/path', async () => {
    scope().get('/conversations/2/messages').query(true).reply(500, {});
    expect((await call('download_message_attachment', { conversation_id: 2, message_id: 3, attachment_id: 5, path: 'd.txt' })).isError).toBe(true);
    scope().get('/conversations/2/messages').query(true).reply(200, { payload: [{ id: 3, attachments: [] }] });
    expect((await call('download_message_attachment', { conversation_id: 2, message_id: 3, attachment_id: 5, path: 'd.txt' })).isError).toBe(true);
    expect((await call('download_message_attachment', { conversation_id: -1, message_id: 3, attachment_id: 5, path: 'd.txt' })).isError).toBe(true);
    expect((await call('download_message_attachment', { conversation_id: 2, message_id: 3, attachment_id: 5, path: '../d.txt' })).isError).toBe(true);
  });
  describe('download redirects and origins', () => {
    const noAuth = { badheaders: ['api_access_token', 'authorization', 'cookie'] };
    const blob = '/rails/active_storage/blobs/redirect/abc/file.png';
    it('follows an ActiveStorage redirect chain to an allowed storage host, never sending the API token', async () => {
      process.env.MCP_ATTACHMENT_STORAGE_HOSTS = 'bucket.s3.example.net';
      const first = nock(base, noAuth).get(blob).reply(302, '', { Location: '/rails/active_storage/blobs/proxy/abc/file.png' });
      const second = nock(base, noAuth).get('/rails/active_storage/blobs/proxy/abc/file.png').reply(302, '', { Location: 'https://bucket.s3.example.net/file.png?sig=1' });
      const storage = nock('https://bucket.s3.example.net', noAuth).get('/file.png').query({ sig: '1' }).reply(200, 'PNG-DATA');
      expect((await client.downloadAttachment(base + blob, 1000)).toString()).toBe('PNG-DATA');
      expect([first, second, storage].every(s => s.isDone())).toBe(true);
    });
    it('through the tool: the message lookup carries the token, the file hops do not', async () => {
      scope().get('/conversations/2/messages').query({ before: 4 }).reply(200, { payload: [{ id: 3, attachments: [{ id: 5, data_url: base + blob }] }] });
      const hop = nock(base, noAuth).get(blob).reply(302, '', { Location: base + '/rails/active_storage/disk/x/file.png' });
      const file = nock(base, noAuth).get('/rails/active_storage/disk/x/file.png').reply(200, 'DATA');
      expect((await call('download_message_attachment', { conversation_id: 2, message_id: 3, attachment_id: 5, path: 'a.png' })).isError).not.toBe(true);
      expect(await readFile(join(acct, 'a.png'), 'utf8')).toBe('DATA');
      expect(hop.isDone() && file.isDone()).toBe(true);
    });
    it('rejects a redirect to a host that is not allowed, without requesting it', async () => {
      nock(base).get(blob).reply(302, '', { Location: 'https://evil.example/file' });
      const evil = nock('https://evil.example').get('/file').reply(200, 'LEAK');
      await expect(client.downloadAttachment(base + blob, 1000)).rejects.toThrow(/not allowed/);
      expect(evil.isDone()).toBe(false);
      await expect(client.downloadAttachment('https://evil.example/file', 1000)).rejects.toThrow(/not allowed/);
      await expect(client.downloadAttachment('ftp://chatwoot.example.com/file', 1000)).rejects.toThrow(/not allowed/);
    });
    it('an off-list storage host is rejected until it is listed', async () => {
      nock(base).get(blob).twice().reply(302, '', { Location: 'https://bucket.s3.example.net/file.png' });
      await expect(client.downloadAttachment(base + blob, 1000)).rejects.toThrow(/not allowed/);
      process.env.MCP_ATTACHMENT_STORAGE_HOSTS = 'other.example.net';
      await expect(client.downloadAttachment(base + blob, 1000)).rejects.toThrow(/not allowed/);
    });
    it('rejects too many redirects', async () => {
      for (const [from, to] of [['/r0', '/r1'], ['/r1', '/r2'], ['/r2', '/r3'], ['/r3', '/r4']]) nock(base).get(from).reply(302, '', { Location: to });
      await expect(client.downloadAttachment(base + '/r0', 1000)).rejects.toThrow(/redirects/);
      nock.cleanAll();
      for (const [from, to] of [['/r0', '/r1'], ['/r1', '/r2'], ['/r2', '/r3']]) nock(base).get(from).reply(302, '', { Location: to });
      nock(base).get('/r3').reply(200, 'ok');
      expect((await client.downloadAttachment(base + '/r0', 1000)).toString()).toBe('ok');
    });
    it('internal base URL with public links: the public origin is requested against the base URL', async () => {
      process.env.MCP_ATTACHMENT_PUBLIC_ORIGIN = 'https://chat.example.com';
      const internal = new ChatwootClient({ baseUrl: 'http://chatwoot-web:3000', apiToken: 'test-token', accountId: 1 });
      const a = nock('http://chatwoot-web:3000', noAuth).get(blob).reply(302, '', { Location: 'https://chat.example.com/rails/active_storage/disk/x/file.png' });
      const b = nock('http://chatwoot-web:3000', noAuth).get('/rails/active_storage/disk/x/file.png').reply(200, 'INTERNAL');
      expect((await internal.downloadAttachment('https://chat.example.com' + blob, 1000)).toString()).toBe('INTERNAL');
      expect(a.isDone() && b.isDone()).toBe(true);
      delete process.env.MCP_ATTACHMENT_PUBLIC_ORIGIN;
      await expect(internal.downloadAttachment('https://chat.example.com' + blob, 1000)).rejects.toThrow(/not allowed/);
    });
    it('size cap while streaming: reading stops early instead of downloading everything', async () => {
      // A real local server (the only one the cap can be observed on: nock buffers streams eagerly).
      nock.enableNetConnect('127.0.0.1');
      let sent = 0;
      const server = createServer((_req, res) => {
        res.writeHead(200);
        const chunk = Buffer.alloc(65536);
        const write = () => { while (sent < 400 * 65536) { sent += chunk.length; if (!res.write(chunk)) { res.once('drain', write); return; } } res.end(); };
        write();
      });
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
      try {
        const local = new ChatwootClient({ baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}`, apiToken: 'test-token', accountId: 1 });
        // Compare a string, never the 25 MiB buffer, if the cap were missing.
        const outcome = await local.downloadAttachment(`http://127.0.0.1:${(server.address() as { port: number }).port}/big`, 100000).then(() => 'resolved', (error: Error) => error.message);
        expect(outcome).toMatch(/size limit/);
        expect(sent).toBeLessThan(10 * 1024 * 1024); // 25 MiB would have been sent without the cap
      } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    });
    it('a Content-Length over the cap is refused up front', async () => {
      nock(base).get('/declared').reply(200, () => Readable.from([Buffer.from('abc')]), { 'Content-Length': '1000000' });
      await expect(client.downloadAttachment(base + '/declared', 100)).rejects.toThrow(/size limit/);
      nock(base).get('/ok').reply(200, 'abc');
      expect((await client.downloadAttachment(base + '/ok', 3)).toString()).toBe('abc');
    });
    it('rejects error statuses and redirects without a Location', async () => {
      nock(base).get('/missing').reply(404, 'no'); await expect(client.downloadAttachment(base + '/missing', 2)).rejects.toThrow(/HTTP 404/);
      nock(base).get('/bare').reply(302); await expect(client.downloadAttachment(base + '/bare', 2)).rejects.toThrow(/Location/);
    });
    describe('public origin: no authority tricks (SSRF)', () => {
      const publicLink = 'https://chat.example.com';
      let hits: string[];
      let internal: ChatwootClient;
      beforeEach(() => {
        process.env.MCP_ATTACHMENT_PUBLIC_ORIGIN = publicLink;
        internal = new ChatwootClient({ baseUrl: 'http://chatwoot-web:3000', apiToken: 'test-token', accountId: 1 });
        hits = [];
        for (const origin of ['http://169.254.169.254', 'https://169.254.169.254', 'https://evil.example', 'http://evil.example', 'https://chat.example.com', 'http://chat.example.com', 'https://chat.example.com:8443']) {
          nock(origin).persist().get(/.*/).reply(function () { hits.push(`${origin}${this.req.path}`); return [200, 'LEAK']; });
        }
      });
      const evil = [
        'https://chat.example.com//169.254.169.254/latest/meta-data',
        'https://chat.example.com//evil.example/x',
        'https://chat.example.com/\\169.254.169.254/latest',
        'https://chat.example.com/\\evil.example/x',
        'https://user@chat.example.com/x', 'https://user:pw@chat.example.com/x', 'https://chat.example.com@evil.example/x',
        'https://chat.example.com:8443/x', 'http://chat.example.com/x', 'ftp://chat.example.com/x',
        'https://chat.example.com./x', 'https://[::1]/x', 'https://[::ffff:169.254.169.254]/x', 'http://[fd00::1]/x',
      ];
      it('rejects every variant as the starting URL without requesting anything', async () => {
        nock('http://chatwoot-web:3000').persist().get(/.*/).reply(function () { hits.push(`base${this.req.path}`); return [200, 'LEAK']; });
        for (const url of evil) await expect(internal.downloadAttachment(url, 100), url).rejects.toThrow();
        expect(hits).toEqual([]);
      });
      it('rejects the same variants as a redirect Location', async () => {
        for (const location of ['//169.254.169.254/latest', ...evil]) {
          nock('http://chatwoot-web:3000').get('/rails/active_storage/blobs/redirect/x/f').reply(302, '', { Location: location });
          await expect(internal.downloadAttachment(publicLink + '/rails/active_storage/blobs/redirect/x/f', 100), location).rejects.toThrow();
        }
        expect(hits).toEqual([]);
      });
      it('an upper-case public host is the same origin and is requested against the base URL only', async () => {
        nock.cleanAll();
        const ok = nock('http://chatwoot-web:3000').get('/rails/x').query({ a: '1' }).reply(200, 'OK');
        expect((await internal.downloadAttachment('https://CHAT.EXAMPLE.COM/rails/x?a=1', 100)).toString()).toBe('OK');
        expect(ok.isDone()).toBe(true);
      });
    });
    describe('storage host entries are normalized like destinations', () => {
      it('host:443, upper case and trailing dot match https://host/ with the default port dropped', async () => {
        for (const entry of ['cdn.example.com:443', 'CDN.Example.com.', 'cdn.example.com', 'cdn.example.com.:443']) {
          process.env.MCP_ATTACHMENT_STORAGE_HOSTS = entry;
          for (const url of ['https://cdn.example.com:443/x', 'https://cdn.example.com/x', 'https://CDN.EXAMPLE.COM/x']) {
            nock('https://cdn.example.com').get('/x').reply(200, 'CDN');
            expect((await client.downloadAttachment(url, 100)).toString(), `${entry} ${url}`).toBe('CDN');
          }
        }
      });
      it('an explicit port restricts to that port, no port allows any', async () => {
        process.env.MCP_ATTACHMENT_STORAGE_HOSTS = 'cdn.example.com:8443';
        nock('https://cdn.example.com:8443').get('/x').reply(200, 'P');
        expect((await client.downloadAttachment('https://cdn.example.com:8443/x', 100)).toString()).toBe('P');
        await expect(client.downloadAttachment('https://cdn.example.com/x', 100)).rejects.toThrow(/not allowed/);
        await expect(client.downloadAttachment('https://cdn.example.com:9443/x', 100)).rejects.toThrow(/not allowed/);
        await expect(client.downloadAttachment('https://other.example.com:8443/x', 100)).rejects.toThrow(/not allowed/);
      });
      it('invalid entries fail at startup (client construction) with a clear message', () => {
        for (const entry of ['cdn.example.com:99999', 'cdn.example.com:0', 'https://cdn.example.com', 'cdn.example.com/x', 'a b', 'user@cdn.example.com', 'cdn.example.com:', ',x y']) {
          process.env.MCP_ATTACHMENT_STORAGE_HOSTS = entry;
          expect(() => new ChatwootClient({ baseUrl: base, apiToken: 'test-token', accountId: 1 }), entry).toThrow(/Invalid MCP_ATTACHMENT_STORAGE_HOSTS entry/);
        }
        delete process.env.MCP_ATTACHMENT_STORAGE_HOSTS;
        process.env.MCP_ATTACHMENT_PUBLIC_ORIGIN = 'not a url';
        expect(() => new ChatwootClient({ baseUrl: base, apiToken: 'test-token', accountId: 1 })).toThrow(/MCP_ATTACHMENT_PUBLIC_ORIGIN/);
      });
    });
    it('rejects invalid configuration', async () => {
      process.env.MCP_ATTACHMENT_STORAGE_HOSTS = 'https://bad host/';
      await expect(client.downloadAttachment(base + '/x', 2)).rejects.toThrow(/MCP_ATTACHMENT_STORAGE_HOSTS/);
      delete process.env.MCP_ATTACHMENT_STORAGE_HOSTS; process.env.MCP_ATTACHMENT_PUBLIC_ORIGIN = 'not a url';
      await expect(client.downloadAttachment(base + '/x', 2)).rejects.toThrow(/MCP_ATTACHMENT_PUBLIC_ORIGIN/);
    });
  });
  it('send_message_attachment is a private note unless the caller explicitly passes private=false', async () => {
    await writeFile(join(acct, 'upload.txt'), 'FILE DATA');
    for (const [args, expected] of [[{}, true], [{ private: null }, true], [{ private: true }, true], [{ private: false }, false]] as const) {
      const s = scope().post('/conversations/2/messages', body => String(body).includes('name="private"\r\n\r\n' + expected)).reply(200, { id: 6 });
      expect((await call('send_message_attachment', { conversation_id: 2, path: 'upload.txt', ...args })).isError, JSON.stringify(args)).not.toBe(true);
      expect(s.isDone(), JSON.stringify(args)).toBe(true);
    }
    const spec = tools.find(t => t.name === 'send_message_attachment')!.inputSchema.properties!.private as { default: boolean };
    expect(spec.default).toBe(true);
  });
  it('upload multipart message and private note, with API errors and input validation', async () => {
    await writeFile(join(acct, 'upload.txt'), 'FILE DATA');
    for (const privateNote of [false, true]) {
      const s = scope().post('/conversations/2/messages', body => {
        const raw = typeof body === 'string' ? body : String(body);
        return raw.includes('FILE DATA') && raw.includes('name="attachments[]"') && raw.includes('name="private"\r\n\r\n' + privateNote);
      }).matchHeader('content-type', /^multipart\/form-data; boundary=/).reply(200, { id: 6 });
      expect((await call('send_message_attachment', { conversation_id: 2, path: 'upload.txt', private: privateNote })).isError).not.toBe(true); expect(s.isDone()).toBe(true);
    }
    scope().post('/conversations/2/messages').reply(422, {});
    expect((await call('send_message_attachment', { conversation_id: 2, path: 'upload.txt', private: false })).isError).toBe(true);
    expect((await call('send_message_attachment', { conversation_id: 2, path: 'upload.txt', private: 'yes' })).isError).toBe(true);
  });
});

describe('sanitizer: credentials inside URLs and unusual field names', () => {
  const clean = (value: unknown) => sanitizeResponse(value);
  it('removes the userinfo password of any URL, in any text', () => {
    expect(clean('https://usuario:clave@host.example/a?x=1')).toBe('https://usuario:[redacted]@host.example/a?x=1');
    expect(clean('see http://u:p%40ss@h.example/x now')).toBe('see http://u:[redacted]@h.example/x now');
    expect(clean({ nested: ['https://a:b@c.example/'] })).toEqual({ nested: ['https://a:[redacted]@c.example/'] });
  });
  it('redacts only the value of exactly named credential query parameters', () => {
    expect(clean('https://x.example/p?access_token=A&keep=1&api_key=K&apikey=K2&secret=S&password=P&hmac_token=H&api_access_token=T#ok'))
      .toBe('https://x.example/p?access_token=[redacted]&keep=1&api_key=[redacted]&apikey=[redacted]&secret=[redacted]&password=[redacted]&hmac_token=[redacted]&api_access_token=[redacted]#ok');
    expect(clean('call https://x.example/h?a=1&secret=S then stop')).toBe('call https://x.example/h?a=1&secret=[redacted] then stop');
  });
  it('handles encoded parameter names, passwords containing @, repeated and upper-case parameters, fragments and markdown', () => {
    expect(clean('https://host.example/?%61ccess_token=SECRET')).toBe('https://host.example/?%61ccess_token=[redacted]');
    expect(clean('https://host.example/?a=1&%41PI%5FKEY=S1&Api-Key=S2&api_key=S3&keep=ok')).toBe('https://host.example/?a=1&%41PI%5FKEY=[redacted]&Api-Key=[redacted]&api_key=[redacted]&keep=ok');
    expect(clean('https://u:p@ss@host.example/x')).toBe('https://u:[redacted]@host.example/x');
    expect(clean('https://u:p:q@host.example/x?id=1')).toBe('https://u:[redacted]@host.example/x?id=1');
    expect(clean('https://host.example/cb?x=1#access_token=SECRET&state=ok')).toBe('https://host.example/cb?x=1#access_token=[redacted]&state=ok');
    expect(clean('Docs: [guide](https://host.example/g?secret=SECRET&p=2) and <https://h.example/y?password=PW>.')).toBe('Docs: [guide](https://host.example/g?secret=[redacted]&p=2) and <https://h.example/y?password=[redacted]>.');
    // closing prose punctuation can be part of a secret value: redact one character too many rather than leak it
    expect(clean('(see https://host.example/g?apikey=K).')).toBe('(see https://host.example/g?apikey=[redacted]');
  });
  it('redacts the password of an empty-user userinfo and secrets made only of punctuation', () => {
    expect(clean('https://:SECRET@host.example/x')).toBe('https://:[redacted]@host.example/x');
    expect(clean('https://host.example/?secret=!!!')).toBe('https://host.example/?secret=[redacted]');
    expect(clean('go to https://host.example/?secret=!!!.')).toBe('go to https://host.example/?secret=[redacted]');
    expect(clean('https://host.example/?password=).&x=1')).toBe('https://host.example/?password=[redacted]&x=1');
  });
  const SECRET = 'SECRET';
  const objectText = JSON.stringify({ url: `https://host.example/?access_token=${SECRET}`, keep: 'https://host.example/p?id=1' });
  it('keeps JSON valid and redacts inside it: double serialization, escaped slashes, markdown', () => {
    const doubly = JSON.stringify(JSON.stringify({ url: 'https://host.example/?access_token=SECRET' }));
    const out = clean(doubly) as string;
    expect(() => JSON.parse(out)).not.toThrow();
    expect(out).not.toContain(SECRET);
    expect(JSON.parse(JSON.parse(out) as string)).toEqual({ url: 'https://host.example/?access_token=[redacted]' });
    const escaped = '{"url":"https:\\/\\/host.example\\/?access_token=SECRET"}';
    expect(JSON.parse(clean(escaped) as string)).toEqual({ url: 'https://host.example/?access_token=[redacted]' });
    expect(clean(escaped) as string).not.toContain(SECRET);
  });
  it('property: valid JSON stays valid and never contains the secret (plain, 1x, 2x, 3x, escaped slashes, markdown, arrays, nested keys)', () => {
    const url = `https://host.example/?access_token=${SECRET}&k=1`;
    const values: unknown[] = [
      { url }, [url], { a: { b: [{ c: url }] } }, { text: `see [doc](${url}) now` }, { text: `<${url}>.` }, { u: `https://:${SECRET}@h.example/x` },
      { api_access_token: SECRET, nested: { 'api-key': SECRET } }, `${url}`, { s: `https://host.example/?secret=!!!${SECRET}` },
    ];
    for (const value of values) {
      let text = JSON.stringify(value);
      for (let level = 0; level < 4; level++) {
        for (const variant of [text, text.replace(/\//g, '\\/')]) {
          const out = clean(variant);
          expect(typeof out).toBe('string');
          expect(() => JSON.parse(out as string), variant).not.toThrow();
          expect(out as string, variant).not.toContain(SECRET);
        }
        text = JSON.stringify(text);
      }
    }
  });
  it('a URL inside escaped JSON embedded in prose stops at the backslash and keeps every escape', () => {
    const input = 'log body="{\\"url\\":\\"https://h.example/?access_token=SECRET\\",\\"n\\":1}" end';
    expect(clean(input)).toBe('log body="{\\"url\\":\\"https://h.example/?access_token=[redacted]\\",\\"n\\":1}" end');
  });
  it('JSON text with nothing to redact is returned byte for byte, formatting and escapes included', () => {
    for (const text of ['{ "a" : 1,\n "b":["x" ,"https:\\/\\/host.example\\/p?token=abc"] }', '"plain \\u00e9 string"', '[1, 2.50, 1e3]', JSON.stringify(objectText.replace(SECRET, 'ok').replace('access_token', 'page'))])
      expect(clean(text)).toBe(text);
  });
  it('never touches the path: a credential-looking word in the path is data', () => {
    for (const url of ['https://docs.example/path&secret=chapter/file', 'https://docs.example/a?x=1/secret=abc', 'https://docs.example/password=abc/x?q=1', 'https://docs.example/p;access_token=abc'])
      expect(clean(url), url).toBe(url);
    expect(clean('https://docs.example/path&secret=chapter/file?secret=real')).toBe('https://docs.example/path&secret=chapter/file?secret=[redacted]');
  });
  it('leaves normal, signed-storage and SSO URLs byte-identical', () => {
    for (const url of ['https://help.example.com/a/b?lang=es#top', 'https://t.example/x?token=abc&sso_auth_token=def&id=3', 'https://app.chatwoot.com/auth/sso?email=a%40b.c&token=abc',
      'https://b.s3.amazonaws.com/f.png?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIA%2F20261203%2Fus%2Fs3&X-Amz-Signature=abc123&X-Amz-Expires=300', 'https://x.example/p?my_secret_x=1&passwords=2', 'https://x.example/a%20b?q=%7Efoo&x=a+b&e=%E2%9C%93#frag%20ment', 'https://x.example/?t=%61ccess&=empty&secret=&flag'])
      expect(clean({ url, text: `see ${url}.` })).toEqual({ url, text: `see ${url}.` });
  });
  it('matches field names regardless of case, hyphens and underscores', () => {
    const r = JSON.stringify(clean({ apiAccessToken: 'NEVER', HMACToken: 'NEVER', 'api-key': 'NEVER', Api_Key: 'NEVER', 'ACCESS-TOKEN': 'NEVER', 'Set-Cookie': 'NEVER', clientSecret: 'NEVER', keep: 'yes' }));
    expect(r).toBe('{"keep":"yes"}');
  });
});

describe('platform agent bots use the same outgoing URL guard', () => {
  const platform = new ChatwootPlatformClient({ baseUrl: 'https://test.chatwoot.com', apiToken: 'platform-token' });
  it('create and update reject loopback/private/internal URLs before any request; public URLs and the env opt-out work', async () => {
    for (const url of ['http://localhost/x', 'http://169.254.169.254/x', 'http://10.0.0.1/x', 'http://chatwoot-web:3000/x']) {
      const create = await handlePlatformToolCall(platform, 'platform_create_agent_bot', { name: 'B', outgoing_url: url }, false);
      const update = await handlePlatformToolCall(platform, 'platform_update_agent_bot', { id: 1, outgoing_url: url }, false);
      for (const r of [create, update]) { expect(r.isError, url).toBe(true); expect(JSON.stringify(r), url).toMatch(/Invalid outgoing_url/); }
    }
    const s = nock('https://test.chatwoot.com/platform/api/v1').post('/agent_bots').reply(200, { id: 1 }).patch('/agent_bots/1').reply(200, { id: 1 });
    expect((await handlePlatformToolCall(platform, 'platform_create_agent_bot', { name: 'B', outgoing_url: 'https://hooks.example.com/b' }, false)).isError).not.toBe(true);
    expect((await handlePlatformToolCall(platform, 'platform_update_agent_bot', { id: 1, outgoing_url: 'https://hooks.example.com/b' }, false)).isError).not.toBe(true);
    expect(s.isDone()).toBe(true);
    process.env.MCP_ALLOW_PRIVATE_URLS = 'true';
    nock('https://test.chatwoot.com/platform/api/v1').patch('/agent_bots/1').reply(200, { id: 1 });
    expect((await handlePlatformToolCall(platform, 'platform_update_agent_bot', { id: 1, outgoing_url: 'http://localhost/x' }, false)).isError).not.toBe(true);
  });
  it('MCP_PLATFORM_SAFE_MODE is a separate, unchanged policy: it still blocks both writes', async () => {
    for (const name of ['platform_create_agent_bot', 'platform_update_agent_bot']) {
      const r = await handlePlatformToolCall(platform, name, { id: 1, name: 'B', outgoing_url: 'https://hooks.example.com/b' }, true);
      expect(JSON.stringify(r)).toMatch(/MCP_PLATFORM_SAFE_MODE/);
    }
  });
});

describe('outgoing URL guard (bots and dashboard apps)', () => {
  beforeEach(() => { vi.mocked(lookup).mockClear(); });
  const dnsBot = (url: string) => call('update_agent_bot', { bot_id: 3, outgoing_url: url });
  it('rejects names that resolve to loopback, link-local, private or CGNAT addresses (A and AAAA)', async () => {
    for (const addresses of [['127.0.0.1'], ['169.254.169.254'], ['10.0.0.8'], ['100.64.1.1'], ['::1'], ['fd00::5'], ['93.184.216.34', '10.0.0.8'], ['93.184.216.34', 'fe80::1'], []]) {
      vi.mocked(lookup).mockResolvedValueOnce(addresses.map(address => ({ address, family: address.includes(':') ? 6 : 4 })) as never);
      const result = await dnsBot('http://127.0.0.1.nip.io/x');
      expect(result.isError, addresses.join()).toBe(true);
      expect(JSON.stringify(result)).toMatch(/resolves to a loopback|Invalid outgoing_url/);
    }
    expect(lookup).toHaveBeenCalledWith('127.0.0.1.nip.io', { all: true });
  });
  it('rejects with a clear message when the name cannot be resolved or resolution times out', async () => {
    vi.mocked(lookup).mockRejectedValueOnce(new Error('ENOTFOUND'));
    expect(JSON.stringify(await dnsBot('https://nope.example/x'))).toMatch(/could not resolve .{1,4}nope\.example.{1,4} \(lookup failed\)/);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      vi.mocked(lookup).mockImplementationOnce(() => new Promise(() => {}));
      const pending = dnsBot('https://slow.example/x');
      await vi.advanceTimersByTimeAsync(3100);
      expect(JSON.stringify(await pending)).toMatch(/could not resolve .{1,4}slow\.example.{1,4} \(timed out after 3s\)/);
    } finally { vi.useRealTimers(); }
  });
  it('after a timeout the late lookup result is swallowed (no unhandled rejection) and the timer does not keep the process alive', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      let fail: (error: Error) => void = () => {};
      vi.mocked(lookup).mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
      const pending = dnsBot('https://slow.example/x');
      await vi.advanceTimersByTimeAsync(3100);
      expect((await pending).isError).toBe(true);
      fail(new Error('late ENOTFOUND'));
      await vi.advanceTimersByTimeAsync(10);
    } finally { vi.useRealTimers(); process.off('unhandledRejection', onUnhandled); }
    expect(unhandled).toEqual([]);
    const source = await readFile(new URL('../../src/utils/url-guard.ts', import.meta.url), 'utf8');
    expect(source).toMatch(/timer\.unref\?\.\(\)/);
  });
  it('accepts a public resolution; IP literals skip DNS; MCP_ALLOW_PRIVATE_URLS skips the check entirely', async () => {
    const s = scope().patch('/agent_bots/3').times(2).reply(200, { id: 3 });
    expect((await dnsBot('https://hooks.example.com/x')).isError).not.toBe(true);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect((await dnsBot('https://93.184.216.34/x')).isError).not.toBe(true);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(s.isDone()).toBe(true);
    process.env.MCP_ALLOW_PRIVATE_URLS = 'true';
    vi.mocked(lookup).mockClear();
    nock.cleanAll(); scope().patch('/agent_bots/3').reply(200, { id: 3 });
    expect((await dnsBot('http://127.0.0.1.nip.io/x')).isError).not.toBe(true);
    expect(lookup).not.toHaveBeenCalled();
  });

  const blocked = ['http://localhost:3000/x', 'http://app.localhost/x', 'http://127.0.0.1/x', 'http://127.1/x', 'http://2130706433/x', 'http://0x7f.0.0.1/x',
    'http://169.254.169.254/latest/meta-data', 'http://10.0.0.5/x', 'http://192.168.1.10/x', 'http://172.16.0.1/x', 'http://172.31.255.1/x', 'http://100.64.0.1/x',
    'http://[::1]/x', 'http://[fe80::1]/x', 'http://[fd00::1]/x', 'http://[::ffff:127.0.0.1]/x', 'http://[::ffff:7f00:1]/x',
    'http://chatwoot-web:3000/x', 'http://metadata.google.internal/x', 'http://printer.local/x', 'https://user:pass@public.example.com/x', 'ftp://public.example.com/x'];
  const bot = (outgoing_url: string) => call('update_agent_bot', { bot_id: 3, outgoing_url });
  it('update_agent_bot rejects loopback, link-local, private and internal hosts before any request', async () => {
    for (const url of blocked) {
      const result = await bot(url);
      expect(result.isError, url).toBe(true);
      expect(JSON.stringify(result), url).toMatch(/Invalid outgoing_url/);
    }
  });
  it('enterprise_update_agent_bot and create share the same check', async () => {
    const update = await handleEnterpriseToolCall(client, 'enterprise_update_agent_bot', { bot_id: 3, outgoing_url: 'http://169.254.169.254/x' }, false);
    expect(update.isError).toBe(true); expect(JSON.stringify(update)).toMatch(/Invalid outgoing_url/);
    const create = await handleEnterpriseToolCall(client, 'enterprise_create_agent_bot', { name: 'b', outgoing_url: 'http://localhost/x' }, false);
    expect(create.isError).toBe(true); expect(JSON.stringify(create)).toMatch(/Invalid outgoing_url/);
  });
  it('dashboard apps reject the same hosts on create and update', async () => {
    for (const url of ['http://localhost/x', 'http://169.254.169.254/x', 'http://10.1.2.3/x']) {
      expect((await call('create_dashboard_app', { title: 'App', url })).isError, url).toBe(true);
      expect((await call('update_dashboard_app', { dashboard_app_id: 1, url })).isError, url).toBe(true);
    }
  });
  it('public URLs, and an empty string to clear the bot URL, still work', async () => {
    const s = scope().patch('/agent_bots/3', { outgoing_url: 'https://hooks.example.com/bot' }).reply(200, { id: 3 })
      .patch('/agent_bots/3', { outgoing_url: '' }).reply(200, { id: 3 });
    expect((await bot('https://hooks.example.com/bot')).isError).not.toBe(true);
    expect((await bot('')).isError).not.toBe(true);
    expect(s.isDone()).toBe(true);
  });
  it('MCP_ALLOW_PRIVATE_URLS=true explicitly allows them', async () => {
    process.env.MCP_ALLOW_PRIVATE_URLS = 'true';
    const s = scope().patch('/agent_bots/3', { outgoing_url: 'http://chatwoot-web:3000/bot' }).reply(200, { id: 3 });
    expect((await bot('http://chatwoot-web:3000/bot')).isError).not.toBe(true);
    expect(s.isDone()).toBe(true);
  });
});
