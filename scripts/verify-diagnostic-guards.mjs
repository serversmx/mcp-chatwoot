/**
 * Deliberately remove each guard, prove its regression test fails. The mutations are applied to a
 * temporary COPY of the project (outside the repository, node_modules linked), never to the worktree,
 * so even a SIGKILL cannot leave the real sources mutated. No live API: the tests use simulated HTTP
 * (nock) and a mocked DNS. Run from the repository root:
 *   node scripts/verify-diagnostic-guards.mjs
 */
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// [name, file, [[from, to], ...], test-name filter (regex)]
const mutations = [
  ['merge default (client)', 'src/api/client.ts', [['merge = true,', 'merge = false,']], 'merge guard'],
  ['merge default (handler)', 'src/tools/handlers.ts', [['args.merge === undefined || args.merge === null ? true : args.merge as boolean', 'args.merge === true']], 'merge guard'],
  ['merge read-modify-write', 'src/api/client.ts', [['    if (merge) {\n', '    if (false) {\n']], 'merge guard'],
  ['mask_pii', 'src/tools/diagnostics.ts', [['args.mask_pii === false ? messages : maskPii(messages)', 'messages']], 'mask_pii guard'],
    ['read-only listing', 'src/tools/gate.ts', [["!(process.env.MCP_READ_ONLY === 'true' && isWriteTool(tool.name))", 'true']], 'read-only guard'],
  ['read-only gate call', 'src/tools/gate.ts', [["if (process.env.MCP_READ_ONLY === 'true' && isWriteTool(name)) {", 'if (false) {']], 'read-only guard'],
  ['read-only handler', 'src/tools/handlers.ts', [["if (process.env.MCP_READ_ONLY === 'true' && isWriteTool(toolName))", 'if (false)']], 'read-only guard'],
  ['read-only registry', 'src/tools/registry.ts', [["if (process.env.MCP_READ_ONLY === 'true' && isWriteTool(name))", 'if (false)']], 'real registry applies read-only'],
  ['safe mode: deletion not blocked', 'src/tools/handlers.ts', [["  'delete_dashboard_app',\n", '']], 'safe mode policy'],
  ['safe mode: blocks every write', 'src/tools/handlers.ts', [['(DESTRUCTIVE_TOOLS.has(toolName) ||', '(isWriteTool(toolName) ||']], 'safe mode policy'],
  ['private by default', 'src/tools/diagnostics.ts', [['args.private !== false, acct)', 'args.private === true, acct)']], 'private note unless'],
  ['private URL guard', 'src/utils/url-guard.ts', [['  if (isPrivateHost(url.hostname)) {', '  if (false) {']], 'outgoing URL guard'],
  ['private URL guard: IPv6 mapped', 'src/utils/url-guard.ts', [['  if (hexMapped) {', '  if (false) {']], 'outgoing URL guard'],
  ['bot update shares the guard', 'src/api/client.ts', [["    // Shared by update_agent_bot and enterprise_update_agent_bot. An empty URL clears it.\n    if (data.outgoing_url) await assertOutgoingUrl(data.outgoing_url, 'outgoing_url');\n", '']], 'outgoing URL guard'],
  ['download: any origin allowed', 'src/utils/attachment-download.ts', [['  return matchesStorageHost(url, origins.storageHosts);', '  return true;']], 'download redirects'],
  ['download: redirect limit', 'src/utils/attachment-download.ts', [['MAX_ATTACHMENT_REDIRECTS = 3', 'MAX_ATTACHMENT_REDIRECTS = 30']], 'download redirects'],
  ['download: token to other origins', 'src/utils/attachment-download.ts', [['timeout: 30000, headers: {},', "timeout: 30000, headers: { api_access_token: 'leak' },"]], 'download redirects'],
  ['download: public origin rewrite', 'src/utils/attachment-download.ts', [['    request.pathname = target.pathname;\n    request.search = target.search;', '    request = target;']], 'download redirects'],
  ['download: streaming size cap', 'src/utils/attachment-download.ts', [['if (total > maxBytes) { stream.destroy(); throw', 'if (false) { stream.destroy(); throw']], 'size cap while streaming'],
  ['download: Content-Length precheck', 'src/utils/attachment-download.ts', [['if (Number.isFinite(declared) && declared > maxBytes)', 'if (false)']], 'Content-Length over the cap'],
  ['download: original SSRF (relative resolution, no // check, no revalidation)', 'src/utils/attachment-download.ts', [['return isAllowedRequestOrigin(request, origins) ? request : undefined;', 'return request;'], ['    request = new URL(origins.base.href);\n    request.pathname = target.pathname;\n    request.search = target.search;', '    request = new URL(target.pathname + target.search, origins.base.origin);'], ["if (target.pathname.startsWith('//') || target.pathname.includes('\\\\') || target.href.includes('\\\\')) return undefined;", '']], 'no authority tricks'],
  ['download: // and backslash paths', 'src/utils/attachment-download.ts', [["if (target.pathname.startsWith('//') || target.pathname.includes('\\\\') || target.href.includes('\\\\')) return undefined;", '']], 'no authority tricks'],
  ['download: final origin revalidation', 'src/utils/attachment-download.ts', [['return isAllowedRequestOrigin(request, origins) ? request : undefined;', 'return request;']], 'download redirects'],
  ['safe mode: bot URL change allowed (core)', 'src/tools/safe-mode.ts', [["if (key === 'outgoing_url' && value === '') continue;", "if (key === 'outgoing_url') continue;"]], 'safe mode policy'],
  ['safe mode: dashboard create/update', 'src/tools/handlers.ts', [["  'create_dashboard_app',\n  'update_dashboard_app',\n", '']], 'safe mode policy'],
  ['safe mode: bot assignment', 'src/tools/handlers.ts', [["  'set_inbox_agent_bot',\n", '']], 'safe mode policy'],
  ['safe mode: core bot update unguarded', 'src/tools/handlers.ts', [["(toolName === 'update_agent_bot' && !agentBotUpdateAllowedInSafeMode(args))", 'false']], 'safe mode policy'],
  ['safe mode: enterprise bot update unguarded', 'src/tools/enterprise/handlers.ts', [["ENTERPRISE_DESTRUCTIVE_TOOLS.has(toolName) && !allowedUpdate", "ENTERPRISE_DESTRUCTIVE_TOOLS.has(toolName) && toolName !== 'enterprise_update_agent_bot'"]], 'safe mode policy'],
  ['merge: unexpected read response', 'src/api/client.ts', [["if (!hasField || !existing || typeof existing !== 'object' || Array.isArray(existing)) {", 'if (false) {']], 'unexpected read response'],
  ['merge: empty input', 'src/api/client.ts', [['if (Object.keys(customAttributes).length === 0) {', 'if (false) {']], 'empty input with merge'],
  ['DNS check', 'src/utils/url-guard.ts', [['if (addresses.length === 0 || addresses.some(isPrivateHost))', 'if (false)']], 'outgoing URL guard'],
  ['sanitize: URL password', 'src/utils/sanitize.ts', [['if (parsed.password) {', 'if (false) {']], 'sanitizer: credentials'],
  ['sanitize: query credentials', 'src/utils/sanitize.ts', [['return SECRET_PARAMS.has(canonicalKey(decodeName(pair.slice(0, eq)))) ?', 'return false ?']], 'sanitizer: credentials'],
  ['sanitize: normalized names', 'src/utils/sanitize.ts', [[".toLowerCase().replace(/[-_]/g, '')", '']], 'sanitizer: credentials'],
  ['transcript per-request budget', 'src/tools/diagnostics.ts', [['{ signal: controller.signal, timeout: remaining }', '{}']], 'time budget'],
  ['sanitize: encoded parameter names', 'src/utils/sanitize.ts', [['canonicalKey(decodeName(pair.slice(0, eq)))', 'canonicalKey(pair.slice(0, eq))']], 'sanitizer: credentials'],
  ['sanitize: full userinfo (password with @)', 'src/utils/sanitize.ts', [["const at = authority.lastIndexOf('@');", "const at = authority.indexOf('@');"]], 'sanitizer: credentials'],
  ['sanitize: query only (path scanned too)', 'src/utils/sanitize.ts', [['  const scrubbedQuery = query.length > 1', '  const scrubbedPath = path.replace(/([&;])([a-z_]+)=([^/]*)/gi, "$1$2=[redacted]");\n  const scrubbedQuery = query.length > 1'], ['return scheme + authority + path + scrubbedQuery', 'return scheme + authority + scrubbedPath + scrubbedQuery']], 'sanitizer: credentials'],
  ['safe mode: null keys ignored', 'src/tools/safe-mode.ts', [['    if (ALLOWED_KEYS.has(key)) continue;', '    if (value === null || value === undefined || ALLOWED_KEYS.has(key)) continue;']], 'safe mode policy'],
  ['safe mode: blank outgoing_url counts as clearing', 'src/tools/safe-mode.ts', [["if (key === 'outgoing_url' && value === '') continue;", "if (key === 'outgoing_url' && (value === '' || value === null || String(value).trim() === '')) continue;"]], 'safe mode policy'],
  ['storage hosts: default port normalization', 'src/utils/attachment-download.ts', [['host.port === undefined || host.port === port', 'host.port === undefined || host.port === url.port']], 'storage host entries'],
  ['storage hosts: validated at startup', 'src/api/client.ts', [['    attachmentOrigins(config.baseUrl); //', '    //']], 'storage host entries'],
  ['dns timer unref', 'src/utils/url-guard.ts', [['timer.unref?.();', '']], 'late lookup result'],
  ['sanitize: empty-user userinfo', 'src/utils/sanitize.ts', [['if (at >= 0 && colon >= 0 && colon < at)', 'if (at >= 0 && colon > 0 && colon < at)']], 'sanitizer: credentials'],
  ['sanitize: trailing punctuation trimmed', 'src/utils/sanitize.ts', [['return text.replace(URL_IN_TEXT, scrubUrl);', "return text.replace(URL_IN_TEXT, (m) => { const t = /[.,;:!?)\\]}]+$/.exec(m)?.[0] ?? ''; return scrubUrl(t ? m.slice(0, -t.length) : m) + t; });"]], 'sanitizer: credentials'],
  ['sanitize: URL not stopped at backslash', 'src/utils/sanitize.ts', [[String.raw`const URL_IN_TEXT = /https?:\/\/[^\s<>"'\\]+/gi;`, String.raw`const URL_IN_TEXT = /https?:\/\/[^\s<>"']+/gi;`]], 'sanitizer: credentials'],
  ['sanitize: nested JSON strings', 'src/utils/sanitize.ts', [['const first = text.trimStart()[0];', "const first = '';"]], 'sanitizer: credentials'],
  ['sanitize: JSON always re-serialized', 'src/utils/sanitize.ts', [['return JSON.stringify(clean) === JSON.stringify(parsed) ? text : JSON.stringify(clean);', 'return JSON.stringify(clean);']], 'sanitizer: credentials'],
  ['platform bot create without URL guard', 'src/api/platform-client.ts', [["    if (data.outgoing_url) await assertOutgoingUrl(data.outgoing_url, 'outgoing_url');\n    const res = await this.http.post", '    const res = await this.http.post']], 'platform agent bots use the same'],
  ['platform bot update without URL guard', 'src/api/platform-client.ts', [["  }): Promise<unknown> {\n    if (data.outgoing_url) await assertOutgoingUrl(data.outgoing_url, 'outgoing_url');\n    const res = await this.http.patch", '  }): Promise<unknown> {\n    const res = await this.http.patch']], 'platform agent bots use the same'],
  ['strict guard leaks to existing tools', 'src/tools/input-guard.ts', [['const strict = options.strict === true;', 'const strict = true;']], 'keeps existing clients working'],
  ['attachment opt-in', 'src/utils/attachments.ts', [['const configured = process.env.MCP_ATTACHMENTS_DIR;', 'const configured = process.env.MCP_ATTACHMENTS_DIR ?? dirname(input);']], 'base guard:'],
  ['attachment account isolation', 'src/utils/attachments.ts', [['const base = join(root, String(accountId));', 'const base = root;']], 'account isolation'],
  ['attachment account dir symlink', 'src/utils/attachments.ts', [['if (!stat.isDirectory() || await realpath(base) !== base)', 'if (false)']], 'account directory symlink'],
  ['attachment traversal', 'src/utils/attachments.ts', [[" || input.split('/').includes('..')", '']], 'path guard:'],
  ['attachment symlink', 'src/utils/attachments.ts', [['constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK', 'constants.O_RDONLY | constants.O_NONBLOCK']], 'symlink guard:'],
  ['attachment base symlink', 'src/utils/attachments.ts', [['if (await realpath(root) !== root)', 'if (false)']], 'base symlinks'],
  ['attachment confinement', 'src/utils/attachments.ts', [["if (dirname(target) !== base || target === base || !target.startsWith(base + sep) || basename(target).startsWith('.'))", 'if (false)']], 'path guard:'],
  ['attachment byte cap', 'src/utils/attachments.ts', [['if (stat.size > max)', 'if (false)'], ['if (size > max)', 'if (false)'], ['if (bytes.length > attachmentLimit())', 'if (false)']], 'size guard:'],
  ['attachment overwrite', 'src/utils/attachments.ts', [['constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW', 'constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW']], 'regular file and no-overwrite'],
];


const root = resolve('.');
const files = [...new Set(mutations.map(m => m[1]))];
const digest = (base) => files.map(f => createHash('sha256').update(readFileSync(join(base, f))).digest('hex')).join();
const before = digest(root);

// Temporary copy outside the repository; node_modules is linked, not copied.
const tmp = mkdtempSync(join(tmpdir(), 'verify-guards-'));
for (const entry of ['package.json', 'tsconfig.json', 'vitest.config.ts', 'src', 'tests']) cpSync(join(root, entry), join(tmp, entry), { recursive: true });
symlinkSync(join(root, 'node_modules'), join(tmp, 'node_modules'), 'dir');
const cleanup = () => { try { rmSync(tmp, { recursive: true, force: true }); } catch { /* best effort */ } };
process.on('exit', cleanup);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(130));

const TESTS = ['tests/tools/diagnostics.test.ts', 'tests/tools/diagnostic-operations.test.ts', 'tests/api/client.test.ts'];
function runTests(filter) {
  const result = spawnSync('node', ['node_modules/vitest/vitest.mjs', 'run', ...TESTS, '-t', filter], { cwd: tmp, encoding: 'utf8', timeout: 180000 });
  const out = (result.stdout ?? '') + (result.stderr ?? '');
  return { status: result.status, out, failed: /Tests\s+.*[1-9]\d* failed/.test(out), passed: /Tests\s+.*[1-9]\d* passed/.test(out) };
}

try {
  // Baseline: every filter must select tests that pass on the unmodified copy.
  for (const filter of new Set(mutations.map(m => m[3]))) {
    const base = runTests(filter);
    if (base.status !== 0 || !base.passed) throw new Error(`Baseline failed or selected no tests for "${filter}"\n${base.out}`);
  }
  for (const [name, path, changes, filter] of mutations) {
    const target = join(tmp, path);
    const original = readFileSync(join(root, path), 'utf8');
    let changed = original;
    for (const [from, to] of changes) {
      if (!changed.includes(from)) throw new Error(`Mutation not found: ${name}`);
      changed = changed.replace(from, to);
    }
    try {
      writeFileSync(target, changed);
      const result = runTests(filter);
      if (result.status !== 1 || !result.failed) throw new Error(`Mutation survived or runner errored: ${name}\n${result.out}`);
      console.log(`Detected: ${name} (regression test failed as expected)`);
    } finally { writeFileSync(target, original); }
  }
  if (digest(root) !== before) throw new Error('The worktree sources changed during the run (this must never happen).');
  console.log(`${mutations.length} guard mutations detected, all in a temporary copy; the worktree was not touched.`);
} finally { cleanup(); }
