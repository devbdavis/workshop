import type { McpServerConfig, McpTransportType } from '@foundation/types';

export interface McpTemplate {
  name: string;
  transportType: McpTransportType;
  command?: string;
  args?: string[];
  url?: string;
  env?: Record<string, string>;
  headers?: Record<string, string>;
}

function isTransport(v: unknown): v is McpTransportType {
  return v === 'stdio' || v === 'http' || v === 'sse';
}

function blank(map: Record<string, string> | undefined): Record<string, string> | undefined {
  if (!map || Object.keys(map).length === 0) return undefined;
  return Object.fromEntries(Object.keys(map).map((k) => [k, '']));
}

// Blanks userinfo and query values, where tokens commonly ride along in a URL.
function scrubUrl(url: string): string {
  try {
    const u = new URL(url);
    u.username = '';
    u.password = '';
    for (const k of [...u.searchParams.keys()]) u.searchParams.set(k, '');
    return u.toString();
  } catch {
    return url;
  }
}

// shortcut: secrets passed in args are kept, scrub those by hand
export function toMcpTemplate(config: McpServerConfig): McpTemplate {
  const t: McpTemplate = { name: config.name, transportType: config.transportType };
  if (config.command) t.command = config.command;
  if (config.args && config.args.length > 0) t.args = config.args;
  if (config.url) t.url = scrubUrl(config.url);
  const env = blank(config.env);
  if (env) t.env = env;
  const headers = blank(config.headers);
  if (headers) t.headers = headers;
  return t;
}

function stringMap(v: unknown, field: string): Record<string, string> | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error(`${field} must be an object`);
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v)) {
    if (typeof val !== 'string') throw new Error(`${field}.${k} must be a string`);
    out[k] = val;
  }
  return out;
}

export function parseMcpTemplate(text: string): McpTemplate {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('Template is not valid JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('Template must be a JSON object');
  const o: Record<string, unknown> = Object.fromEntries(Object.entries(raw));
  if (typeof o.name !== 'string' || !o.name.trim()) throw new Error('Template is missing a name');
  const transportType = o.transportType;
  if (!isTransport(transportType)) throw new Error('transportType must be stdio, http or sse');
  const t: McpTemplate = { name: o.name, transportType };
  if (o.command !== undefined) {
    if (typeof o.command !== 'string') throw new Error('command must be a string');
    t.command = o.command;
  }
  if (o.url !== undefined) {
    if (typeof o.url !== 'string') throw new Error('url must be a string');
    t.url = o.url;
  }
  if (o.args !== undefined) {
    if (!Array.isArray(o.args) || !o.args.every((a): a is string => typeof a === 'string')) {
      throw new Error('args must be an array of strings');
    }
    t.args = o.args;
  }
  const env = stringMap(o.env, 'env');
  if (env) t.env = env;
  const headers = stringMap(o.headers, 'headers');
  if (headers) t.headers = headers;
  return t;
}
