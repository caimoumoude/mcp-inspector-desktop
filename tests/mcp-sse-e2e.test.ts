import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { McpManager } from '../electron/mcp-manager';

describe('McpManager real SSE E2E', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0).reverse()) {
      await fn();
    }
  });

  it('connects over real HTTP SSE, discovers tools, calls a tool, and parses inner JSON', async () => {
    const transports = new Map<string, SSEServerTransport>();

    const httpServer = http.createServer(async (req, res) => {
      const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (req.method === 'GET' && reqUrl.pathname === '/mcp/sse') {
        const mcpServer = new Server(
          { name: 'fixture-demo-mcp', version: '1.0.0' },
          { capabilities: { tools: {} } }
        );
        mcpServer.setRequestHandler(ListToolsRequestSchema, async () => ({
          tools: [
            {
              name: 'demo_catalog_search',
              description: '按关键词检索示例目录',
              inputSchema: {
                type: 'object',
                properties: {
                  query: { type: 'string' },
                  limit: { type: 'integer', default: 10 },
                },
                required: ['query'],
              },
            },
          ],
        }));
        mcpServer.setRequestHandler(CallToolRequestSchema, async (request) => {
          const args = (request.params.arguments ?? {}) as Record<string, unknown>;
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  ok: true,
                  query: args.query,
                  items: [{ itemId: '0047', itemName: '示例目录条目' }],
                }),
              },
            ],
            isError: false,
          };
        });

        const transport = new SSEServerTransport('/mcp/messages', res);
        transports.set(transport.sessionId, transport);
        res.on('close', () => transports.delete(transport.sessionId));
        await mcpServer.connect(transport);
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === '/mcp/messages') {
        const sessionId = reqUrl.searchParams.get('sessionId') ?? '';
        const transport = transports.get(sessionId);
        if (!transport) {
          res.writeHead(404).end('Session not found');
          return;
        }
        await transport.handlePostMessage(req, res);
        return;
      }

      res.writeHead(404).end();
    });

    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
    cleanups.push(async () => {
      for (const t of transports.values()) {
        await t.close().catch(() => {});
      }
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    });

    const address = httpServer.address();
    const port = typeof address === 'object' && address ? address.port : 0;

    const manager = new McpManager();
    cleanups.push(async () => {
      await manager.disconnect();
    });

    const snapshot = await manager.connect({
      id: 'sse-e2e',
      name: 'E2E SSE',
      transport: 'sse',
      url: `http://127.0.0.1:${port}/mcp/sse`,
    });

    expect(snapshot.status).toBe('connected');
    expect(snapshot.serverName).toBe('fixture-demo-mcp');
    expect(snapshot.tools).toHaveLength(1);
    expect(snapshot.tools[0].name).toBe('demo_catalog_search');

    const callRes = await manager.callTool('demo_catalog_search', { query: '示例检索', limit: 5 });
    expect(callRes.ok).toBe(true);
    expect(callRes.isError).toBe(false);
    expect(callRes.parsedContent).toEqual([
      {
        ok: true,
        query: '示例检索',
        items: [{ itemId: '0047', itemName: '示例目录条目' }],
      },
    ]);

    const traces = manager.getTraces();
    expect(traces.length).toBeGreaterThanOrEqual(6);

    // 1. HTTP GET SSE 长连接记录存在且处于保持中（open）状态
    const httpGet = traces.find(
      (t) => t.kind === 'http' && t.http?.method === 'GET' && t.http.url.includes('/mcp/sse')
    );
    expect(httpGet?.http?.status).toBe(200);
    expect(httpGet?.http?.state).toBe('open');

    // 2. 捕获到 SSE 建连首帧 event: endpoint，且归属于 GET 长连接
    const endpointEvent = traces.find((t) => t.kind === 'sse-event' && t.sse?.event === 'endpoint');
    expect(endpointEvent?.parentTraceId).toBe(httpGet?.id);
    expect(endpointEvent?.sse?.rawData).toContain('/mcp/messages');

    // 3. 发送报文直接合并挂载 HTTP POST 载体（不产生孤立的 POST 行）
    const standalonePosts = traces.filter((t) => t.kind === 'http' && t.http?.method === 'POST');
    expect(standalonePosts).toHaveLength(0);

    const outInit = traces.find(
      (t) => t.kind === 'jsonrpc' && t.direction === 'outgoing' && t.method === 'initialize'
    );
    const inInit = traces.find(
      (t) =>
        t.kind === 'jsonrpc' &&
        t.direction === 'incoming' &&
        t.rpcKind === 'response' &&
        t.rpcId === outInit?.rpcId
    );
    expect(outInit?.payload).toMatchObject({ jsonrpc: '2.0', method: 'initialize' });
    expect(outInit?.http?.method).toBe('POST');
    expect(outInit?.http?.url).toContain('/mcp/messages');
    expect(outInit?.http?.status).toBe(202);
    expect(outInit?.http?.state).toBe('completed');
    expect(inInit?.method).toBe('initialize');
    expect(inInit?.parentTraceId).toBe(httpGet?.id);
    expect(inInit?.sse?.event).toBe('message');
    expect(inInit?.durationMs).toBeGreaterThanOrEqual(0);

    const outCall = traces.find(
      (t) =>
        t.kind === 'jsonrpc' &&
        t.direction === 'outgoing' &&
        t.method === 'tools/call' &&
        t.toolName === 'demo_catalog_search'
    );
    const inCall = traces.find(
      (t) =>
        t.kind === 'jsonrpc' &&
        t.direction === 'incoming' &&
        t.rpcKind === 'response' &&
        t.rpcId === outCall?.rpcId
    );
    expect(outCall?.payload).toMatchObject({
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { name: 'demo_catalog_search', arguments: { query: '示例检索', limit: 5 } },
    });
    expect(outCall?.http?.method).toBe('POST');
    expect(outCall?.http?.status).toBe(202);
    expect(inCall?.method).toBe('tools/call');
    expect(inCall?.toolName).toBe('demo_catalog_search');
    expect(inCall?.parentTraceId).toBe(httpGet?.id);
    expect(inCall?.sse?.event).toBe('message');
    expect(inCall?.payload).toMatchObject({
      jsonrpc: '2.0',
      id: outCall?.rpcId,
      result: { isError: false },
    });

    // 3.1 接收报文回填线路上的原始 SSE 帧；SSE 模式 POST 的短响应体原文（Accepted）被保留
    await vi.waitFor(() => {
      const latest = manager.getTraces();
      const inCallNow = latest.find((t) => t.id === inCall?.id);
      expect(inCallNow?.sse?.rawFrame).toMatch(/^event: message\ndata: \{/);
      expect(inCallNow?.sse?.rawData).toContain('"jsonrpc":"2.0"');
      const outCallNow = latest.find((t) => t.id === outCall?.id);
      expect(outCallNow?.http?.responseBody).toBe('Accepted');
    });

    const afterDisconnect = await manager.disconnect();
    expect(afterDisconnect.status).toBe('disconnected');

    // 4. 断开连接后，SSE 长连接卡片状态自动切为 closed
    const closedGet = manager.getTraces().find((t) => t.id === httpGet?.id);
    expect(closedGet?.http?.state).toBe('closed');
  });
});
