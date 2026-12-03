import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { tools as coreTools } from '../../src/tools/definitions.js';
import { loadOAuthConfig } from '../../src/oauth/config.js';
import { oauthEnv } from './helpers.js';

const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8');
const envExample = readFileSync(new URL('../../.env.example', import.meta.url), 'utf8');

function profile(text: string, heading: RegExp): string[] {
  const section = text.slice(text.search(heading));
  const match = /OAUTH_ALLOWED_TOOLS=(\S+)/.exec(section);
  expect(match, String(heading)).not.toBeNull();
  return match![1].split(',');
}

const a = profile(readme, /\*\*Profile \(a\)/);
const b = profile(readme, /\*\*Profile \(b\)/);
const coreNames = new Set(coreTools.map((t) => t.name));

const FORBIDDEN = /^(delete_|remove_|merge_|create_|public_|platform_|enterprise_|helpcenter_|.*webhook|.*custom_attribute|.*automation|.*custom_filter|add_labels_to_contact|update_contact)/;
const ALLOWED_WRITES = new Set(['send_message', 'update_conversation_status', 'assign_conversation', 'add_labels_to_conversation', 'set_conversation_priority']);

describe('documented OAuth tool profiles', () => {
  it('only contain registered core tools', () => {
    for (const name of [...a, ...b]) expect(coreNames.has(name), name).toBe(true);
  });

  it('contain no destructive, configuration or other-bucket tools', () => {
    for (const name of [...a, ...b]) expect(FORBIDDEN.test(name), name).toBe(false);
  });

  it('profile (a) is read-only plus send_message; (b) adds exactly the four conversation actions', () => {
    const isRead = (name: string) => /^(list|get|search|filter|count)_|^chatwoot_health$/.test(name);
    expect(a.filter((name) => !isRead(name))).toEqual(['send_message']);
    expect(b.filter((name) => !a.includes(name)).sort()).toEqual(
      ['add_labels_to_conversation', 'assign_conversation', 'set_conversation_priority', 'update_conversation_status'],
    );
    expect(b.filter((name) => !isRead(name)).every((name) => ALLOWED_WRITES.has(name))).toBe(true);
  });

  it('load through the real configuration validator', () => {
    for (const [tools, mode] of [[a, 'private_only'], [b, 'outgoing']] as const) {
      const env = oauthEnv(3001, { OAUTH_ALLOWED_TOOLS: tools.join(','), OAUTH_MESSAGE_MODE: mode }) as NodeJS.ProcessEnv;
      expect(loadOAuthConfig(env, { toolNames: coreNames, mainPort: 3000 })?.allowedTools.size).toBe(tools.length);
    }
  });

  it('.env.example documents the same profiles', () => {
    const lines = envExample.split('\n').filter((line) => line.startsWith('# OAUTH_ALLOWED_TOOLS='));
    expect(lines.map((line) => line.slice('# OAUTH_ALLOWED_TOOLS='.length).split(','))).toEqual([a, b]);
  });
});
