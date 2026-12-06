import { describe, it, expect } from 'vitest';
import { parseClaudeMcpStatus } from '@infrastructure/mcp-tools/claude-adapter';

describe('parseClaudeMcpStatus', () => {
  it('maps each server to its health-check text', () => {
    const out = [
      'Checking MCP server health…',
      '',
      'claude.ai Gmail: https://gmailmcp.googleapis.com/mcp/v1 - ✔ Connected',
      'workshop: npx tsx /app/src/mcp/server.ts - ✓ Connected',
      'HomeAssistant: https://hass-internal.chu.zone/api/mcp (HTTP) - ✘ Failed to connect — Server rejected the configured Authorization header (HTTP 401).',
    ].join('\n');
    expect(parseClaudeMcpStatus(out)).toEqual({
      'claude.ai Gmail': '✔ Connected',
      workshop: '✓ Connected',
      HomeAssistant: '✘ Failed to connect — Server rejected the configured Authorization header (HTTP 401).',
    });
  });
});
