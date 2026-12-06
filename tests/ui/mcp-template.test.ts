import { describe, it, expect } from 'vitest';
import { toMcpTemplate, parseMcpTemplate } from '../../src/ui/settings/mcp-template';
import type { McpServerConfig } from '../../src/foundation/types';

const config = {
  id: 'abc',
  name: 'gh',
  transportType: 'stdio',
  command: 'npx',
  args: ['-y', 'gh-mcp'],
  env: { TOKEN: 'secret' },
  headers: {},
  enabled: true,
  source: 'manual',
  createdAt: 'now',
  updatedAt: 'now',
} as unknown as McpServerConfig;

describe('toMcpTemplate', () => {
  it('blanks env/header values and drops ids, timestamps and empty fields', () => {
    expect(toMcpTemplate(config)).toEqual({
      name: 'gh', transportType: 'stdio', command: 'npx', args: ['-y', 'gh-mcp'], env: { TOKEN: '' },
    });
  });

  it('blanks url credentials and query values', () => {
    const http = { ...config, transportType: 'http', url: 'https://u:p@host/mcp?key=sk-1&v=2', headers: { Authorization: 'Bearer x' } } as McpServerConfig;
    const t = toMcpTemplate(http);
    expect(t.url).toBe('https://host/mcp?key=&v=');
    expect(t.headers).toEqual({ Authorization: '' });
  });
});

describe('parseMcpTemplate', () => {
  it('round-trips a template', () => {
    const t = toMcpTemplate(config);
    expect(parseMcpTemplate(JSON.stringify(t))).toEqual(t);
  });

  it('ignores unknown fields', () => {
    expect(parseMcpTemplate('{"name":"a","transportType":"http","url":"http://x","evil":1}')).toEqual({
      name: 'a', transportType: 'http', url: 'http://x',
    });
  });

  it('rejects bad input', () => {
    expect(() => parseMcpTemplate('nope')).toThrow(/JSON/);
    expect(() => parseMcpTemplate('{"transportType":"stdio"}')).toThrow(/name/);
    expect(() => parseMcpTemplate('{"name":"a","transportType":"ws"}')).toThrow(/transportType/);
    expect(() => parseMcpTemplate('{"name":"a","transportType":"stdio","args":[1]}')).toThrow(/args/);
    expect(() => parseMcpTemplate('{"name":"a","transportType":"stdio","env":{"A":1}}')).toThrow(/env/);
  });
});
