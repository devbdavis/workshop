import { useState } from 'react';
import type { McpServerConfig, McpInstallResult } from '@foundation/types';
import { toMcpTemplate } from './mcp-template';

export function ServerCard({
  config,
  availableTools,
  installing,
  status,
  onInstall,
  onEdit,
  onToggle,
  onDelete,
}: {
  config: McpServerConfig;
  availableTools: string[];
  installing: boolean;
  /** Claude's health-check text; undefined while loading, null when not installed in Claude */
  status: string | null | undefined;
  onInstall: (tools: string[]) => void;
  onEdit: () => void;
  onToggle: () => void;
  onDelete: () => void;
}) {
  const [copied, setCopied] = useState(false);

  async function handleCopyTemplate() {
    const json = JSON.stringify(toMcpTemplate(config), null, 2);
    try {
      await navigator.clipboard.writeText(json);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard API is unavailable in non-secure contexts
      window.prompt('Copy template', json);
    }
  }

  const typeColors: Record<string, string> = {
    stdio: 'bg-violet-900/60 text-violet-300',
    http: 'bg-sky-900/60 text-sky-300',
    sse: 'bg-amber-900/60 text-amber-300',
  };

  return (
    <div className={`bg-gray-800 border border-gray-700 rounded-lg p-3 ${!config.enabled ? 'opacity-50' : ''}`}>
      <div className="flex items-start justify-between">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-gray-200">{config.name}</span>
            <span className={`text-[10px] px-1.5 py-0.5 rounded ${typeColors[config.transportType] || 'bg-gray-700 text-gray-400'}`}>
              {config.transportType}
            </span>
            <StatusBadge status={status} />
            {config.source === 'claude-import' && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-700 text-gray-400">imported</span>
            )}
          </div>
          <p className="text-xs text-gray-500 mt-1 font-mono truncate">
            {config.transportType === 'stdio'
              ? `${config.command || ''} ${(config.args || []).join(' ')}`.trim()
              : config.url || ''}
          </p>
          {status && !/Connected/.test(status) && (
            <p className="text-[10px] text-red-400 mt-0.5 break-words">{status}</p>
          )}
          {config.env && Object.keys(config.env).length > 0 && (
            <p className="text-[10px] text-gray-600 mt-0.5">
              env: {Object.keys(config.env).join(', ')}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2 ml-3 shrink-0">
          <button
            onClick={() => onInstall(availableTools)}
            disabled={installing || !config.enabled || availableTools.length === 0}
            className="text-xs px-2 py-1 rounded bg-green-800 hover:bg-green-700 text-green-200 disabled:opacity-40 transition-colors"
            title="Install in all available CLI tools"
          >
            {installing ? '...' : 'Install'}
          </button>
          <button
            onClick={onEdit}
            className="text-xs px-2 py-1 rounded bg-gray-700 text-gray-300 hover:bg-gray-600 transition-colors"
          >
            Edit
          </button>
          <button
            onClick={handleCopyTemplate}
            className="text-xs px-2 py-1 rounded bg-gray-700 text-gray-300 hover:bg-gray-600 transition-colors"
            title="Copy this config with env, header and URL secrets blanked (check args yourself)"
          >
            {copied ? 'Copied' : 'Copy template'}
          </button>
          <button
            onClick={onToggle}
            className={`text-xs px-2 py-1 rounded transition-colors ${
              config.enabled
                ? 'bg-gray-700 text-gray-300 hover:bg-gray-600'
                : 'bg-gray-700 text-gray-500 hover:bg-gray-600'
            }`}
          >
            {config.enabled ? 'Disable' : 'Enable'}
          </button>
          <button
            onClick={onDelete}
            className="text-xs text-red-500 hover:text-red-400"
          >
            &times;
          </button>
        </div>
      </div>
    </div>
  );
}

export function InstallResults({ results, onDismiss }: { results: McpInstallResult[]; onDismiss: () => void }) {
  const successes = results.filter((r) => r.success);
  const failures = results.filter((r) => !r.success);

  return (
    <div className="p-3 rounded-lg bg-gray-800 border border-gray-700 text-xs space-y-1">
      <div className="flex items-center justify-between">
        <span className="font-medium text-gray-300">
          Install results: {successes.length} ok, {failures.length} failed
        </span>
        <button onClick={onDismiss} className="text-gray-500 hover:text-gray-300">&times;</button>
      </div>
      {failures.length > 0 && (
        <div className="text-red-400 space-y-0.5">
          {failures.map((f, i) => (
            <p key={i}>{f.tool}/{f.serverName}: {f.message}</p>
          ))}
        </div>
      )}
    </div>
  );
}

function StatusBadge({ status }: { status: string | null | undefined }) {
  const [label, color] =
    status === undefined ? ['checking…', 'bg-gray-700 text-gray-400']
    : status === null ? ['not installed', 'bg-gray-700 text-gray-400']
    : /Connected/.test(status) ? ['connected', 'bg-green-900/60 text-green-300']
    : /Failed/.test(status) ? ['failed', 'bg-red-900/60 text-red-300']
    : ['needs attention', 'bg-amber-900/60 text-amber-300'];
  return <span title={status ?? undefined} className={`text-[10px] px-1.5 py-0.5 rounded ${color}`}>{label}</span>;
}
