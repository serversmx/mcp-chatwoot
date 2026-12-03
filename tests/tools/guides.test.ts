import { describe, it, expect } from 'vitest';
import { guideTools, handleGuideTool } from '../../src/tools/guides.js';

const TOPICS = ['multi-account', 'filters', 'pagination', 'reports', 'safe-mode', 'workflows'];
const textOf = (r: ReturnType<typeof handleGuideTool>) =>
  (r?.content[0] as { text: string }).text;

describe('get_guide', () => {
  it('defines a single tool with the topic enum', () => {
    expect(guideTools).toHaveLength(1);
    const props = guideTools[0].inputSchema.properties as Record<string, { enum: string[] }>;
    expect(props.topic.enum).toEqual(TOPICS);
  });

  it('returns an index without topic', () => {
    const t = textOf(handleGuideTool('get_guide', {}));
    for (const topic of TOPICS) expect(t).toContain(topic);
  });

  it.each(TOPICS)('topic %s is non-empty and <= 1600 chars', (topic) => {
    const r = handleGuideTool('get_guide', { topic });
    expect(r?.isError).toBe(false);
    const t = textOf(r);
    expect(t.length).toBeGreaterThan(100);
    expect(t.length).toBeLessThanOrEqual(1600);
  });

  it('returns an error for unknown topic', () => {
    const r = handleGuideTool('get_guide', { topic: 'nope' });
    expect(r?.isError).toBe(true);
    expect(textOf(r)).toContain('multi-account');
  });

  it('returns null for other tool names', () => {
    expect(handleGuideTool('list_inboxes', {})).toBeNull();
  });

  it('cites real parameter names and paging caveats', () => {
    const wf = textOf(handleGuideTool('get_guide', { topic: 'workflows' }));
    expect(wf).toContain('search_contacts (query)');
    expect(wf).not.toMatch(/search_contacts \(q\)/);
    const pg = textOf(handleGuideTool('get_guide', { topic: 'pagination' }));
    expect(pg).toContain('limited');
    expect(pg).toContain('MCP_DEFAULT_VERBOSE');
    expect(pg).toContain('Do NOT use limit');
  });
});
