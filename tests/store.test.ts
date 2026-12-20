import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { JsonConfigStore } from '../electron/store';

describe('JsonConfigStore', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('creates default config on first load and persists updates', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-desktop-store-'));
    tempDirs.push(dir);
    const store = new JsonConfigStore(dir);

    const initial = store.load();
    expect(initial.servers.length).toBeGreaterThan(0);
    expect(initial.servers[0].url).toContain('/mcp/sse');
    expect(fs.existsSync(store.getPath())).toBe(true);

    const updated = {
      ...initial,
      servers: [
        ...initial.servers,
        { id: 'srv-2', name: '测试 MCP', transport: 'sse' as const, url: 'http://127.0.0.1:9999/sse' },
      ],
      selectedServerId: 'srv-2',
    };
    store.save(updated);

    const reloaded = store.load();
    expect(reloaded.servers).toHaveLength(2);
    expect(reloaded.selectedServerId).toBe('srv-2');
  });
});
