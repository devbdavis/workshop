import { useEffect, useState } from 'react';
import type { McpServerConfig, McpInstallResult } from '@foundation/types';
import { ServerForm } from './ServerForm';
import { ServerCard, InstallResults } from './McpServerCard';

interface ToolStatus {
  claude: boolean;
  codex: boolean;
  gemini: boolean;
}

const TOOL_LABELS: Record<string, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  gemini: 'Gemini',
};

export function McpServers() {
  const [configs, setConfigs] = useState<McpServerConfig[]>([]);
  const [toolStatus, setToolStatus] = useState<ToolStatus | null>(null);
  const [importing, setImporting] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [installingAll, setInstallingAll] = useState(false);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [lastResults, setLastResults] = useState<McpInstallResult[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<Record<string, string> | null>(null);

  async function loadStatus() {
    setStatus(null);
    try {
      const res = await fetch('/api/mcp-configs/status');
      setStatus(res.ok ? await res.json() : {});
    } catch {
      setStatus({});
    }
  }

  async function load() {
    try {
      const [configsRes, statusRes] = await Promise.all([
        fetch('/api/mcp-configs'),
        fetch('/api/mcp-configs/tool-status'),
      ]);
      if (configsRes.ok) setConfigs(await configsRes.json());
      if (statusRes.ok) setToolStatus(await statusRes.json());
    } catch (err) {
      console.error('Failed to load MCP configs:', err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); loadStatus(); }, []);

  async function handleImport() {
    setImporting(true);
    setLastResults(null);
    try {
      const res = await fetch('/api/mcp-configs/import-from-claude', { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        console.log(`Imported ${data.count} MCP servers from Claude`);
        await load();
      }
    } catch (err) {
      console.error('Import failed:', err);
    } finally {
      setImporting(false);
    }
  }

  async function handleInstallAll(tools: string[]) {
    setInstallingAll(true);
    setLastResults(null);
    try {
      const res = await fetch('/api/mcp-configs/install-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tools }),
      });
      if (res.ok) {
        const data = await res.json();
        setLastResults(data.results);
      }
    } catch (err) {
      console.error('Install all failed:', err);
    } finally {
      setInstallingAll(false);
    }
    await loadStatus();
  }

  async function handleInstallOne(id: string, tools: string[]) {
    setInstallingId(id);
    setLastResults(null);
    try {
      const res = await fetch(`/api/mcp-configs/${id}/install`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tools }),
      });
      if (res.ok) {
        const results = await res.json();
        setLastResults(results);
      }
    } catch (err) {
      console.error('Install failed:', err);
    } finally {
      setInstallingId(null);
    }
    await loadStatus();
  }

  async function handleToggle(config: McpServerConfig) {
    await fetch(`/api/mcp-configs/${config.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: !config.enabled }),
    });
    await load();
  }

  async function handleDelete(id: string) {
    if (!confirm('Remove this MCP server config?')) return;
    await fetch(`/api/mcp-configs/${id}`, { method: 'DELETE' });
    await load();
  }

  if (loading) {
    return <p className="text-sm text-gray-500">Loading MCP servers...</p>;
  }

  const availableTools = toolStatus
    ? (Object.entries(toolStatus).filter(([, v]) => v).map(([k]) => k))
    : [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">MCP Servers</h2>
          <p className="text-sm text-gray-400 mt-1">
            Manage MCP server configs across CLI tools.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => setAdding((a) => !a)}
            className="px-3 py-1.5 text-sm bg-gray-700 hover:bg-gray-600 rounded-lg transition-colors"
          >
            Add server
          </button>
          <button
            onClick={handleImport}
            disabled={importing}
            className="px-3 py-1.5 text-sm bg-gray-700 hover:bg-gray-600 disabled:opacity-50 rounded-lg transition-colors"
          >
            {importing ? 'Importing...' : 'Import from Claude'}
          </button>
          {configs.length > 0 && availableTools.length > 0 && (
            <button
              onClick={() => handleInstallAll(availableTools)}
              disabled={installingAll}
              className="px-3 py-1.5 text-sm bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-lg transition-colors"
            >
              {installingAll ? 'Installing...' : 'Install All'}
            </button>
          )}
        </div>
      </div>

      {/* Tool availability badges */}
      {toolStatus && (
        <div className="flex flex-wrap gap-2">
          {Object.entries(toolStatus).map(([tool, available]) => (
            <span
              key={tool}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs ${
                available
                  ? 'bg-green-900/50 text-green-300'
                  : 'bg-gray-800 text-gray-500'
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${available ? 'bg-green-400' : 'bg-gray-600'}`} />
              {TOOL_LABELS[tool] || tool}
            </span>
          ))}
        </div>
      )}

      {/* Install results */}
      {lastResults && <InstallResults results={lastResults} onDismiss={() => setLastResults(null)} />}

      {adding && (
        <ServerForm
          onCancel={() => setAdding(false)}
          onSaved={async () => { setAdding(false); await load(); }}
        />
      )}

      {/* Server list */}
      {configs.length === 0 ? (
        <div className="text-center py-8">
          <p className="text-sm text-gray-500 italic">No MCP servers configured.</p>
          <p className="text-xs text-gray-600 mt-1">
            Click "Add server" to create one, or "Import from Claude" to pull in your Claude Code MCP servers.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {configs.map((config) => editingId === config.id ? (
            <ServerForm
              key={config.id}
              initial={config}
              onCancel={() => setEditingId(null)}
              onSaved={async () => { setEditingId(null); await load(); }}
            />
          ) : (
            <ServerCard
              key={config.id}
              config={config}
              availableTools={availableTools}
              installing={installingId === config.id}
              status={status === null ? undefined : (status[config.name] ?? null)}
              onInstall={(tools) => handleInstallOne(config.id, tools)}
              onEdit={() => setEditingId(config.id)}
              onToggle={() => handleToggle(config)}
              onDelete={() => handleDelete(config.id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
