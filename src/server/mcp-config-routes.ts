import { Router } from 'express';
import type { McpServerConfigId, McpTransportType, McpInstallResult } from '@foundation/types';
import type { McpServerConfigRepository } from '@domain/mcp-config/repository';
import type { McpToolAdapter, CliTool } from '@infrastructure/mcp-tools/types.js';
import { broadcast } from './events.js';

export interface McpConfigRouterDeps {
  mcpConfigs: McpServerConfigRepository;
  adapters: Record<CliTool, McpToolAdapter>;
}

export function createMcpConfigRouter(deps: McpConfigRouterDeps): Router {
  const router = Router();
  const { mcpConfigs, adapters } = deps;

  // --- Check which CLI tools are available (must be before :id route) ---

  router.get('/mcp-configs/tool-status', async (_req, res) => {
    const [claude, codex, gemini] = await Promise.all([
      adapters.claude.isAvailable(),
      adapters.codex.isAvailable(),
      adapters.gemini.isAvailable(),
    ]);
    res.json({ claude, codex, gemini });
  });

  // Slow: `claude mcp list` health-checks every server, so the UI fetches this separately.
  router.get('/mcp-configs/status', async (_req, res) => {
    const claude = adapters.claude;
    if (!claude.listStatus || !(await claude.isAvailable())) {
      res.json({});
      return;
    }
    try {
      res.json(await claude.listStatus());
    } catch (err) {
      console.error('Failed to read MCP status from Claude:', err);
      res.status(500).json({ error: 'Failed to read MCP status from Claude CLI' });
    }
  });

  // --- List all stored MCP configs ---

  router.get('/mcp-configs', (_req, res) => {
    res.json(mcpConfigs.findAll());
  });

  // --- Get single config ---

  router.get('/mcp-configs/:id', (req, res) => {
    const config = mcpConfigs.findById(req.params.id as McpServerConfigId);
    if (!config) {
      res.status(404).json({ error: 'MCP config not found' });
      return;
    }
    res.json(config);
  });

  // --- Create config manually ---

  router.post('/mcp-configs', (req, res) => {
    const { name, transportType, command, args, env, url, headers } = req.body;
    const error = validateConfig(req.body, null);
    if (error) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    const config = mcpConfigs.create({
      name,
      transportType: transportType as McpTransportType,
      command, args, env, url, headers,
      enabled: true,
      source: 'manual',
    });
    broadcast('mcp-config:updated', config.id);
    res.status(201).json(config);
  });

  // --- Update config ---

  router.put('/mcp-configs/:id', (req, res) => {
    const id = req.params.id as McpServerConfigId;
    const existing = mcpConfigs.findById(id);
    if (!existing) {
      res.status(404).json({ error: 'MCP config not found' });
      return;
    }
    // Toggling enabled alone must not fail on an imported config that lacks details.
    const touchesDefinition = Object.keys(req.body).some((k) => k !== 'enabled');
    const error = touchesDefinition ? validateConfig({ ...existing, ...req.body }, id) : null;
    if (error) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    const updated = mcpConfigs.update(id, req.body)!;
    broadcast('mcp-config:updated', id);
    res.json(updated);
  });

  // --- Delete config ---

  router.delete('/mcp-configs/:id', (req, res) => {
    const id = req.params.id as McpServerConfigId;
    const deleted = mcpConfigs.delete(id);
    if (!deleted) {
      res.status(404).json({ error: 'MCP config not found' });
      return;
    }
    broadcast('mcp-config:updated', id);
    res.status(204).send();
  });

  // --- Import from Claude Code ---

  router.post('/mcp-configs/import-from-claude', async (_req, res) => {
    try {
      const claude = adapters.claude;
      if (!(await claude.isAvailable())) {
        res.status(400).json({ error: 'Claude CLI is not available' });
        return;
      }

      const servers = await claude.listServers();
      const imported: string[] = [];

      for (const server of servers) {
        if (!server.name || !server.transportType) continue;
        mcpConfigs.upsertByName({
          name: server.name,
          transportType: server.transportType,
          command: server.command,
          args: server.args,
          env: server.env,
          url: server.url,
          headers: server.headers,
          enabled: true,
          source: 'claude-import',
        });
        imported.push(server.name);
      }

      broadcast('mcp-config:updated', 'bulk');
      res.json({ imported, count: imported.length });
    } catch (err) {
      console.error('Failed to import from Claude:', err);
      res.status(500).json({ error: 'Failed to import from Claude CLI' });
    }
  });

  // --- Install single config to tools ---

  router.post('/mcp-configs/:id/install', async (req, res) => {
    const config = mcpConfigs.findById(req.params.id as McpServerConfigId);
    if (!config) {
      res.status(404).json({ error: 'MCP config not found' });
      return;
    }

    const tools = (req.body.tools || ['claude', 'codex', 'gemini']) as CliTool[];
    const results = await installToTools(config, tools);
    res.json(results);
  });

  // --- Install all enabled configs to tools ---

  router.post('/mcp-configs/install-all', async (req, res) => {
    const tools = (req.body.tools || ['claude', 'codex', 'gemini']) as CliTool[];
    const configs = mcpConfigs.findAll().filter((c) => c.enabled);
    const results: McpInstallResult[] = [];

    for (const config of configs) {
      const r = await installToTools(config, tools);
      results.push(...r);
    }

    res.json({ results, configCount: configs.length });
  });

  function validateConfig(
    c: { name?: unknown; transportType?: unknown; command?: unknown; url?: unknown },
    selfId: McpServerConfigId | null,
  ): { status: number; message: string } | null {
    if (!c.name || !c.transportType) return { status: 400, message: 'name and transportType are required' };
    // Names are passed as CLI args to `claude mcp`, so a leading '-' would read as a flag.
    if (typeof c.name !== 'string' || c.name.trim() !== c.name || c.name.startsWith('-')) {
      return { status: 400, message: 'name must not start with "-" or have surrounding spaces' };
    }
    if (c.transportType !== 'stdio' && c.transportType !== 'http' && c.transportType !== 'sse') {
      return { status: 400, message: 'transportType must be stdio, http or sse' };
    }
    if (c.transportType === 'stdio' ? !c.command : !c.url) {
      return { status: 400, message: c.transportType === 'stdio' ? 'command is required for stdio' : 'url is required for http/sse' };
    }
    const clash = mcpConfigs.findByName(c.name);
    if (clash && clash.id !== selfId) return { status: 409, message: 'An MCP server with that name already exists' };
    return null;
  }

  async function installToTools(
    config: import('@foundation/types').McpServerConfig,
    tools: CliTool[],
  ): Promise<McpInstallResult[]> {
    const results: McpInstallResult[] = [];
    for (const tool of tools) {
      const adapter = adapters[tool];
      if (!(await adapter.isAvailable())) {
        results.push({ tool, serverName: config.name, success: false, message: `${tool} CLI not available` });
        continue;
      }
      const result = await adapter.installServer(config);
      results.push(result);
    }
    return results;
  }

  return router;
}
