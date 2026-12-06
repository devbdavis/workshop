import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import { createMcpConfigRouter, type McpConfigRouterDeps } from '@server/mcp-config-routes.js';
import type { McpServerConfigRepository } from '@domain/mcp-config/repository';
import type { McpServerConfig, McpServerConfigId } from '@foundation/types';

function createFakeRepository(): McpServerConfigRepository {
  const rows = new Map<string, McpServerConfig>();
  let seq = 0;
  const repo: McpServerConfigRepository = {
    findAll: () => [...rows.values()],
    findById: (id) => rows.get(id) ?? null,
    findByName: (name) => [...rows.values()].find((c) => c.name === name) ?? null,
    create(data) {
      const c = { ...data, id: `mcp-${seq++}` as McpServerConfigId, createdAt: 'now', updatedAt: 'now' };
      rows.set(c.id, c);
      return c;
    },
    update(id, data) {
      const existing = rows.get(id);
      if (!existing) return null;
      const c = { ...existing, ...data };
      rows.set(id, c);
      return c;
    },
    upsertByName: (data) => repo.create(data),
    delete: (id) => rows.delete(id),
  };
  return repo;
}

let server: Server;
let base: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api', createMcpConfigRouter({ mcpConfigs: createFakeRepository(), adapters: {} as McpConfigRouterDeps['adapters'] }));
  await new Promise<void>((resolve) => { server = app.listen(0, resolve); });
  const addr = server.address();
  base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}/api/mcp-configs`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const send = (method: string, url: string, body: unknown) =>
  fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

describe('mcp-config routes', () => {
  it('validates creates and edits, including name clashes', async () => {
    const ha = await (await send('POST', base, { name: 'ha', transportType: 'http', url: 'https://ha/api/mcp' })).json();
    await send('POST', base, { name: 'gh', transportType: 'stdio', command: 'npx' });

    expect((await send('POST', base, { name: 'ha', transportType: 'http', url: 'https://x' })).status).toBe(409);
    expect((await send('POST', base, { name: '-x', transportType: 'stdio', command: 'npx' })).status).toBe(400);
    expect((await send('POST', base, { name: 'y', transportType: 'http' })).status).toBe(400);

    expect((await send('PUT', `${base}/${ha.id}`, { name: 'gh' })).status).toBe(409);
    expect((await send('PUT', `${base}/${ha.id}`, { transportType: 'stdio' })).status).toBe(400);
    const edited = await send('PUT', `${base}/${ha.id}`, { name: 'ha', headers: { Authorization: 'Bearer t' } });
    expect(edited.status).toBe(200);
    expect((await edited.json()).headers).toEqual({ Authorization: 'Bearer t' });
    expect((await send('PUT', `${base}/${ha.id}`, { enabled: false })).status).toBe(200);
    expect((await send('PUT', `${base}/nope`, { enabled: false })).status).toBe(404);
  });
});
