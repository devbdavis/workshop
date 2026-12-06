import { useState } from 'react';
import type { McpServerConfig, McpTransportType } from '@foundation/types';
import { parseMcpTemplate } from './mcp-template';

const TRANSPORTS: McpTransportType[] = ['stdio', 'http', 'sse'];
const INPUT = 'w-full bg-gray-900 border border-gray-700 rounded px-2 py-1.5 text-sm';

function formatPairs(map: Record<string, string> | undefined, sep: string): string {
  return Object.entries(map ?? {}).map(([k, v]) => `${k}${sep}${v}`).join('\n');
}

// Splits on the first separator ('=' for env, ':' for headers) so values may contain it.
function parsePairs(text: string, isHeader: boolean): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const m = (isHeader ? /^([^:]+):(.*)$/ : /^([^=]+)=(.*)$/).exec(line);
    if (m) out[m[1].trim()] = m[2].trim();
    else out[line.trim()] = '';
  }
  return out;
}

export function ServerForm({ initial, onCancel, onSaved }: { initial?: McpServerConfig; onCancel: () => void; onSaved: () => void }) {
  const [name, setName] = useState(initial?.name ?? '');
  const [transportType, setTransportType] = useState<McpTransportType>(initial?.transportType ?? 'stdio');
  const [command, setCommand] = useState(initial?.command ?? '');
  const [args, setArgs] = useState((initial?.args ?? []).join('\n'));
  const [url, setUrl] = useState(initial?.url ?? '');
  const [pairs, setPairs] = useState(
    initial?.transportType === 'stdio' ? formatPairs(initial.env, '=') : formatPairs(initial?.headers, ': '),
  );
  const [showPaste, setShowPaste] = useState(false);
  const [pasted, setPasted] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const isStdio = transportType === 'stdio';

  function handleLoad() {
    try {
      const t = parseMcpTemplate(pasted);
      setName(t.name);
      setTransportType(t.transportType);
      setCommand(t.command ?? '');
      setArgs((t.args ?? []).join('\n'));
      setUrl(t.url ?? '');
      setPairs(t.transportType === 'stdio' ? formatPairs(t.env, '=') : formatPairs(t.headers, ': '));
      setShowPaste(false);
      setPasted('');
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid template');
    }
  }

  async function handleSubmit() {
    const map = parsePairs(pairs, !isStdio);
    const empty = Object.keys(map).filter((k) => map[k] === '');
    if (empty.length > 0) {
      setError(`Fill in values for: ${empty.join(', ')}`);
      return;
    }
    setSubmitting(true);
    setError(null);
    // Every field is sent so an edit clears what the other transport left behind.
    const body = isStdio
      ? { name: name.trim(), transportType, command: command.trim(), args: args.split('\n').map((a) => a.trim()).filter(Boolean), env: map, url: '', headers: {} }
      : { name: name.trim(), transportType, url: url.trim(), headers: map, command: '', args: [], env: {} };
    try {
      const res = await fetch(initial ? `/api/mcp-configs/${initial.id}` : '/api/mcp-configs', {
        method: initial ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data: { error?: string } = await res.json().catch(() => ({}));
        setError(data.error ?? `Failed to save server (${res.status})`);
        return;
      }
      onSaved();
    } catch {
      setError('Failed to save server');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="bg-gray-800 border border-gray-700 rounded-lg p-3 space-y-2">
      {initial ? (
        <p className="text-xs text-gray-400">Click Install again after saving to apply changes to the CLIs.</p>
      ) : (
        <button onClick={() => setShowPaste((s) => !s)} className="text-xs text-blue-400 hover:text-blue-300">
          {showPaste ? 'Hide template' : 'Paste template'}
        </button>
      )}
      {showPaste && (
        <div className="space-y-1">
          <textarea
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            rows={5}
            placeholder="Paste a template copied from another Workshop"
            className={`${INPUT} font-mono text-xs`}
          />
          <button onClick={handleLoad} className="text-xs px-2 py-1 rounded bg-gray-700 hover:bg-gray-600">Load</button>
        </div>
      )}
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" className={INPUT} />
      <select value={transportType} onChange={(e) => { setTransportType(TRANSPORTS.find((t) => t === e.target.value) ?? 'stdio'); setPairs(''); }} className={INPUT}>
        {TRANSPORTS.map((t) => <option key={t} value={t}>{t}</option>)}
      </select>
      {isStdio ? (
        <>
          <input value={command} onChange={(e) => setCommand(e.target.value)} placeholder="Command" className={`${INPUT} font-mono`} />
          <textarea value={args} onChange={(e) => setArgs(e.target.value)} rows={3} placeholder="Arguments (one per line)" className={`${INPUT} font-mono`} />
        </>
      ) : (
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="URL" className={`${INPUT} font-mono`} />
      )}
      <label className="block text-xs text-gray-400">{isStdio ? 'Environment variables' : 'Headers'}</label>
      <textarea
        value={pairs}
        onChange={(e) => setPairs(e.target.value)}
        rows={3}
        placeholder={isStdio ? 'KEY=value (one per line)' : 'Name: value (one per line)'}
        className={`${INPUT} font-mono`}
      />
      {error && <p className="text-xs text-red-400">{error}</p>}
      <div className="flex gap-2">
        <button
          onClick={handleSubmit}
          disabled={submitting}
          className="px-3 py-1.5 text-sm bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-lg transition-colors"
        >
          {submitting ? 'Saving...' : initial ? 'Save' : 'Add'}
        </button>
        <button onClick={onCancel} className="px-3 py-1.5 text-sm bg-gray-700 hover:bg-gray-600 rounded-lg transition-colors">Cancel</button>
      </div>
    </div>
  );
}
