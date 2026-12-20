import { describe, expect, it } from 'vitest';
import type { ProtocolTraceEntry } from '../shared/types';
import {
  buildTraceViewModel,
  extractEmbeddedJson,
  filterTraceRows,
  resolveExchange,
} from '../src/utils/protocol-trace';

const POST_URL = 'http://127.0.0.1:8080/mcp/messages?sessionId=abc';

function sseFixture(): ProtocolTraceEntry[] {
  const base = { connectionId: 'conn-1', transport: 'sse' as const, serverName: 'Demo SSE' };
  return [
    {
      ...base,
      id: 't1',
      seq: 1,
      timestamp: '2026-12-08T15:11:15.197Z',
      kind: 'http',
      direction: 'transport',
      summary: 'GET /mcp/sse → 200 SSE 长连接',
      http: {
        method: 'GET',
        url: 'http://127.0.0.1:8080/mcp/sse',
        status: 200,
        statusText: 'OK',
        contentType: 'text/event-stream',
        state: 'open',
      },
    },
    {
      ...base,
      id: 't2',
      seq: 2,
      timestamp: '2026-12-08T15:11:15.210Z',
      kind: 'sse-event',
      direction: 'incoming',
      summary: 'SSE 握手端点：/mcp/messages?sessionId=abc',
      parentTraceId: 't1',
      parentTraceSeq: 1,
      sse: {
        event: 'endpoint',
        rawData: '/mcp/messages?sessionId=abc',
        rawFrame: 'event: endpoint\ndata: /mcp/messages?sessionId=abc',
      },
    },
    {
      ...base,
      id: 't3',
      seq: 3,
      timestamp: '2026-12-08T15:11:15.211Z',
      kind: 'jsonrpc',
      direction: 'outgoing',
      rpcKind: 'request',
      rpcId: 0,
      method: 'initialize',
      summary: 'initialize',
      http: { method: 'POST', url: POST_URL, status: 202, statusText: 'Accepted', state: 'completed', durationMs: 4 },
      payload: { jsonrpc: '2.0', id: 0, method: 'initialize' },
    },
    {
      ...base,
      id: 't4',
      seq: 4,
      timestamp: '2026-12-08T15:11:15.217Z',
      kind: 'jsonrpc',
      direction: 'incoming',
      rpcKind: 'response',
      rpcId: 0,
      method: 'initialize',
      summary: 'initialize 响应',
      durationMs: 6,
      parentTraceId: 't1',
      parentTraceSeq: 1,
      sse: { event: 'message', rawFrame: 'event: message\ndata: {"jsonrpc":"2.0","id":0}' },
      payload: { jsonrpc: '2.0', id: 0, result: { protocolVersion: '2024-11-05' } },
    },
    {
      ...base,
      id: 't5',
      seq: 5,
      timestamp: '2026-12-08T15:11:20.932Z',
      kind: 'jsonrpc',
      direction: 'incoming',
      rpcKind: 'request',
      rpcId: 0,
      method: 'ping',
      summary: '服务端请求：ping',
      parentTraceId: 't1',
      parentTraceSeq: 1,
      sse: { event: 'message' },
      payload: { jsonrpc: '2.0', id: 0, method: 'ping' },
    },
    {
      ...base,
      id: 't6',
      seq: 6,
      timestamp: '2026-12-08T15:11:20.933Z',
      kind: 'jsonrpc',
      direction: 'outgoing',
      rpcKind: 'response',
      rpcId: 0,
      method: 'ping',
      summary: '响应 ping',
      durationMs: 1,
      http: { method: 'POST', url: POST_URL, status: 202, state: 'completed', durationMs: 2 },
      payload: { jsonrpc: '2.0', id: 0, result: {} },
    },
    {
      ...base,
      id: 't7',
      seq: 7,
      timestamp: '2026-12-08T15:11:21.000Z',
      kind: 'jsonrpc',
      direction: 'outgoing',
      rpcKind: 'notification',
      method: 'notifications/initialized',
      summary: '通知：notifications/initialized',
    },
  ];
}

describe('buildTraceViewModel', () => {
  it('keeps every raw trace as its own row, including the SSE long connection and endpoint frame', () => {
    const { rows, childrenByParent, connections } = buildTraceViewModel(sseFixture());

    expect(rows.map((r) => r.id)).toEqual(['t1', 't2', 't3', 't4', 't5', 't6', 't7']);
    expect(rows[0]).toMatchObject({
      role: 'carrier',
      title: 'GET /mcp/sse',
      kindLabel: 'SSE 长连接',
      tone: 'live',
      carriedCount: 3,
    });
    expect(rows[0].carrier).toMatchObject({ type: 'http-stream', tag: 'GET' });
    expect(rows[1]).toMatchObject({ role: 'server', title: 'event: endpoint', kindLabel: '会话端点' });
    expect(rows[1].carrier).toMatchObject({ tag: 'SSE', note: '长连接 #1' });
    expect(childrenByParent.get('t1')?.map((e) => e.id)).toEqual(['t2', 't4', 't5']);
    expect(connections.get('conn-1')?.streamEntry?.id).toBe('t1');
  });

  it('resolves the carrier that wraps each JSON-RPC message', () => {
    const { rowById } = buildTraceViewModel(sseFixture());

    const outInit = rowById.get('t3')!;
    expect(outInit.carrier).toMatchObject({ type: 'http-request', tag: 'POST', note: '202 Accepted · 4 ms' });
    expect(outInit.carrier.http?.url).toBe(POST_URL);
    expect(outInit.carrier.sseFrame).toBeUndefined();

    const inInit = rowById.get('t4')!;
    expect(inInit.carrier).toMatchObject({ type: 'http-stream', tag: 'SSE', note: '长连接 #1' });
    expect(inInit.carrier.carrierEntry?.id).toBe('t1');
    expect(inInit.carrier.http?.state).toBe('open');
    expect(inInit.carrier.sseFrame?.rawFrame).toContain('event: message');

    // 尚未回填 HTTP 的通知显示为发送中，而不是凭空漂浮
    expect(rowById.get('t7')!.carrier).toMatchObject({ tag: 'POST', note: '发送中' });
    expect(rowById.get('t7')!.tone).toBe('pending');
  });

  it('pairs client- and server-initiated RPCs without id collisions', () => {
    const { rowById } = buildTraceViewModel(sseFixture());

    expect(rowById.get('t3')).toMatchObject({ partnerId: 't4', exchangeRole: 'request', durationMs: 6, kindLabel: '握手请求' });
    expect(rowById.get('t4')).toMatchObject({ partnerId: 't3', exchangeRole: 'response' });
    // 服务端 ping 同样使用 id=0，不得与客户端 initialize 串号
    expect(rowById.get('t5')).toMatchObject({ partnerId: 't6', kindLabel: '服务端心跳', isPing: true });
    expect(rowById.get('t6')).toMatchObject({ partnerId: 't5', kindLabel: '回复服务端', isPing: true, durationMs: 1 });

    const exchange = resolveExchange(rowById.get('t6')!, rowById);
    expect(exchange.request.id).toBe('t5');
    expect(exchange.response?.id).toBe('t6');
  });

  it('filters by role, ping and keyword', () => {
    const { rows } = buildTraceViewModel(sseFixture());
    const ids = (opts: Parameters<typeof filterTraceRows>[1]) => filterTraceRows(rows, opts).map((r) => r.id);

    expect(ids({ filter: 'all', hidePing: true, keyword: '' })).toEqual(['t1', 't2', 't3', 't4', 't7']);
    expect(ids({ filter: 'client', hidePing: false, keyword: '' })).toEqual(['t3', 't6', 't7']);
    expect(ids({ filter: 'server', hidePing: false, keyword: '' })).toEqual(['t2', 't4', 't5']);
    expect(ids({ filter: 'carrier', hidePing: false, keyword: '' })).toEqual(['t1']);
    expect(ids({ filter: 'all', hidePing: false, keyword: 'protocolVersion' })).toEqual(['t4']);
  });

  it('models Streamable HTTP responses as carried by their POST and STDIO by pipes', () => {
    const traces: ProtocolTraceEntry[] = [
      {
        id: 'h1',
        seq: 1,
        connectionId: 'conn-2',
        timestamp: '2026-12-08T15:12:00.000Z',
        transport: 'streamable-http',
        serverName: 'Demo HTTP',
        kind: 'jsonrpc',
        direction: 'outgoing',
        rpcKind: 'request',
        rpcId: 1,
        method: 'tools/list',
        summary: 'tools/list',
        http: {
          method: 'POST',
          url: 'http://127.0.0.1/mcp',
          status: 200,
          contentType: 'text/event-stream',
          state: 'completed',
        },
      },
      {
        id: 'h2',
        seq: 2,
        connectionId: 'conn-2',
        timestamp: '2026-12-08T15:12:00.010Z',
        transport: 'streamable-http',
        serverName: 'Demo HTTP',
        kind: 'jsonrpc',
        direction: 'incoming',
        rpcKind: 'response',
        rpcId: 1,
        method: 'tools/list',
        summary: 'tools/list 响应',
        parentTraceId: 'h1',
        parentTraceSeq: 1,
        sse: { event: 'message' },
        payload: { jsonrpc: '2.0', id: 1, result: { tools: [{ name: 'a' }, { name: 'b' }] } },
      },
      {
        id: 's1',
        seq: 3,
        connectionId: 'conn-3',
        timestamp: '2026-12-08T15:13:00.000Z',
        transport: 'stdio',
        serverName: 'Local',
        kind: 'jsonrpc',
        direction: 'outgoing',
        rpcKind: 'request',
        rpcId: 0,
        method: 'initialize',
        summary: 'initialize',
        stdio: { command: 'node', args: ['server.js'], pipe: 'stdin' },
      },
    ];

    const { rowById } = buildTraceViewModel(traces);
    expect(rowById.get('h2')!.carrier).toMatchObject({
      type: 'http-response',
      tag: 'SSE',
      label: 'HTTP POST 响应',
      note: '#1 的响应流',
    });
    expect(rowById.get('h2')!.kindLabel).toBe('响应 · 2 个工具');
    expect(rowById.get('s1')!.carrier).toMatchObject({ type: 'stdio', tag: 'stdin', note: '写入子进程' });
  });
});

describe('extractEmbeddedJson', () => {
  it('parses JSON strings nested in result.content[].text', () => {
    expect(
      extractEmbeddedJson({
        jsonrpc: '2.0',
        id: 3,
        result: { content: [{ type: 'text', text: '{"ok":true,"items":[1]}' }], isError: false },
      })
    ).toEqual([{ ok: true, items: [1] }]);
    expect(extractEmbeddedJson({ result: { content: [{ type: 'text', text: 'plain' }] } })).toBeNull();
  });
});
