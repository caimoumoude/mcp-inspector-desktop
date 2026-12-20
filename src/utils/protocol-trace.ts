import type {
  McpTransportType,
  ProtocolTraceEntry,
  ProtocolTraceHttpInfo,
  ProtocolTraceStdioInfo,
} from '../../shared/types';

/**
 * 「底层报文」视图模型。
 *
 * 设计原则：每条原始 trace 都是列表中的独立一行（长连接、HTTP 请求、SSE 帧、JSON-RPC 报文均不隐藏），
 * 再把「承载它的传输载体」与「请求/响应配对关系」作为派生信息挂到行上，供详情区渲染
 * 「外层载体卡片 → SSE 帧 → JSON-RPC 报文 → 内嵌业务 JSON」的层级结构。
 */

/** 行在协议栈中的角色：载体（长连接 / 独立 HTTP）、客户端发送、服务端发送、传输层事件 */
export type TraceRowRole = 'carrier' | 'client' | 'server' | 'transport';

/** 行状态色调：live=长连接保持中，closed=长连接已关闭 */
export type TraceTone = 'ok' | 'pending' | 'live' | 'closed' | 'error';

/** 承载某条报文的最外层传输载体 */
export interface TraceCarrier {
  /**
   * - http-request：报文本身就是一次独立 HTTP 请求的请求体（客户端 POST）或独立 HTTP 请求行
   * - http-stream：经 HTTP GET 建立的 SSE 长连接（本行就是长连接，或报文由它推送）
   * - http-response：报文是某次 POST 的响应体 / 响应流（Streamable HTTP）
   * - stdio：子进程 stdin / stdout 管道
   * - connection：无具体载体的传输层事件
   */
  type: 'http-request' | 'http-stream' | 'http-response' | 'stdio' | 'connection';
  /** 左侧列表固定宽度载体标签：POST / GET / SSE / stdin / stdout / CONN */
  tag: string;
  /** 详情区载体卡片标题，如「HTTP POST」「HTTP GET · SSE 长连接」 */
  label: string;
  /** 左侧列表第二行的简短载体说明（不重复整段 URL） */
  note: string;
  /** 载体 HTTP 信息（对推送报文取其父长连接，对 Streamable HTTP 响应取其 POST） */
  http?: ProtocolTraceHttpInfo;
  /** 拥有该载体 HTTP 信息的 trace（自身或父载体） */
  carrierEntry?: ProtocolTraceEntry;
  stdio?: ProtocolTraceStdioInfo;
  /** 载体与 JSON-RPC 之间的 SSE 帧层（若有） */
  sseFrame?: ProtocolTraceEntry['sse'];
}

export interface TraceRow {
  id: string;
  seq: number;
  entry: ProtocolTraceEntry;
  connectionId: string;
  transport: McpTransportType;
  serverName: string;
  timestamp: string;
  role: TraceRowRole;
  /** 主标题（方法名 / 请求行 / 事件名） */
  title: string;
  /** 语义标签：握手请求、响应、服务端心跳、SSE 长连接… */
  kindLabel: string;
  carrier: TraceCarrier;
  tone: TraceTone;
  isPing: boolean;
  isError: boolean;
  /** 请求 ↔ 响应配对的另一方 */
  partnerId?: string;
  partnerSeq?: number;
  exchangeRole?: 'request' | 'response';
  durationMs?: number;
  /** 本行若为长连接 / 父载体，其承载的子报文数量 */
  carriedCount: number;
}

export interface TraceConnectionInfo {
  connectionId: string;
  transport: McpTransportType;
  serverName: string;
  startedAt: string;
  /** 该连接最近一条 SSE 长连接 trace（SSE / Streamable HTTP 的 GET 流） */
  streamEntry?: ProtocolTraceEntry;
}

export interface TraceViewModel {
  rows: TraceRow[];
  rowById: Map<string, TraceRow>;
  entryById: Map<string, ProtocolTraceEntry>;
  connections: Map<string, TraceConnectionInfo>;
  /** 每个父载体 id → 其承载的子 trace（按时间顺序） */
  childrenByParent: Map<string, ProtocolTraceEntry[]>;
}

export const TRANSPORT_LABELS: Record<McpTransportType, string> = {
  sse: 'SSE',
  'streamable-http': 'Streamable HTTP',
  stdio: 'STDIO',
};

export function extractShortUrlPath(rawUrl?: string): string {
  if (!rawUrl) return '';
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return rawUrl;
  }
}

export function isSseStreamTrace(entry?: ProtocolTraceEntry): boolean {
  return Boolean(
    entry &&
      entry.kind === 'http' &&
      entry.http?.method === 'GET' &&
      (entry.http.state === 'open' ||
        entry.http.state === 'closed' ||
        entry.http.contentType?.toLowerCase().includes('text/event-stream'))
  );
}

export function formatHttpStatus(http?: ProtocolTraceHttpInfo): string {
  if (!http) return '';
  if (http.status !== undefined) {
    return `${http.status}${http.statusText ? ` ${http.statusText}` : ''}`;
  }
  if (http.state === 'pending') return '请求中';
  return '失败';
}

/** HTTP 载体的人类可读生命周期状态 */
export function describeHttpState(http?: ProtocolTraceHttpInfo, isStream = false): string {
  switch (http?.state) {
    case 'open':
      return isStream ? '长连接保持中' : '流式响应中';
    case 'closed':
      return '长连接已关闭';
    case 'completed':
      return '已完成';
    case 'pending':
      return '请求中';
    case 'error':
      return '失败';
    default:
      return '';
  }
}

function buildRpcTitle(entry: ProtocolTraceEntry): string {
  if (entry.method === 'tools/call' && entry.toolName) {
    return `tools/call (${entry.toolName})`;
  }
  return entry.method || entry.summary;
}

function countSuffix(payload: unknown, method?: string): string {
  const result = (payload as { result?: Record<string, unknown> } | undefined)?.result;
  if (!result) return '';
  if (method === 'tools/list' && Array.isArray(result.tools)) return ` · ${result.tools.length} 个工具`;
  if (method === 'resources/list' && Array.isArray(result.resources)) {
    return ` · ${result.resources.length} 个资源`;
  }
  if (method === 'prompts/list' && Array.isArray(result.prompts)) {
    return ` · ${result.prompts.length} 个提示词`;
  }
  return '';
}

function getKindLabel(entry: ProtocolTraceEntry): string {
  if (entry.kind === 'http') return isSseStreamTrace(entry) ? 'SSE 长连接' : 'HTTP 请求';
  if (entry.kind === 'transport') return entry.isError ? '传输异常' : '连接事件';
  if (entry.kind === 'sse-event') {
    return entry.sse?.event === 'endpoint' ? '会话端点' : 'SSE 事件';
  }

  const outgoing = entry.direction === 'outgoing';
  switch (entry.rpcKind) {
    case 'request':
      if (!outgoing) return entry.method === 'ping' ? '服务端心跳' : '服务端请求';
      if (entry.method === 'initialize') return '握手请求';
      if (entry.method === 'tools/call') return '工具调用';
      if (entry.method === 'ping') return '心跳请求';
      return '请求';
    case 'notification':
      return outgoing ? '通知' : '服务端通知';
    case 'error':
      return outgoing ? '错误回复' : '错误响应';
    case 'response':
    default:
      return outgoing ? '回复服务端' : `响应${countSuffix(entry.payload, entry.method)}`;
  }
}

/** 解析某条 trace 的承载载体（自身 HTTP、父长连接、父 POST 响应或 STDIO 管道） */
export function resolveCarrier(
  entry: ProtocolTraceEntry,
  entryById: Map<string, ProtocolTraceEntry>
): TraceCarrier {
  if (entry.stdio) {
    const isIn = entry.stdio.pipe === 'stdin';
    return {
      type: 'stdio',
      tag: entry.stdio.pipe,
      label: 'STDIO 管道',
      note: isIn ? '写入子进程' : '子进程输出',
      stdio: entry.stdio,
    };
  }

  if (entry.kind === 'http' && entry.http) {
    const http = entry.http;
    if (isSseStreamTrace(entry)) {
      return {
        type: 'http-stream',
        tag: http.method,
        label: 'HTTP GET · SSE 长连接',
        note: formatHttpStatus(http),
        http,
        carrierEntry: entry,
      };
    }
    const duration = http.durationMs !== undefined ? ` · ${http.durationMs} ms` : '';
    return {
      type: 'http-request',
      tag: http.method,
      label: `HTTP ${http.method}`,
      note: `${formatHttpStatus(http)}${duration}`,
      http,
      carrierEntry: entry,
    };
  }

  const parent = entry.parentTraceId ? entryById.get(entry.parentTraceId) : undefined;
  if (parent?.http) {
    if (isSseStreamTrace(parent)) {
      return {
        type: 'http-stream',
        tag: 'SSE',
        label: 'HTTP GET · SSE 长连接',
        note: `长连接 #${parent.seq}`,
        http: parent.http,
        carrierEntry: parent,
        sseFrame: entry.sse ?? { event: 'message' },
      };
    }
    return {
      type: 'http-response',
      tag: entry.sse ? 'SSE' : parent.http.method,
      label: `HTTP ${parent.http.method} 响应`,
      note: entry.sse ? `#${parent.seq} 的响应流` : `#${parent.seq} 的响应体`,
      http: parent.http,
      carrierEntry: parent,
      sseFrame: entry.sse,
    };
  }

  if (entry.http) {
    const http = entry.http;
    const duration = http.durationMs !== undefined ? ` · ${http.durationMs} ms` : '';
    return {
      type: 'http-request',
      tag: http.method,
      label: `HTTP ${http.method}`,
      note: `${formatHttpStatus(http)}${duration}`,
      http,
      carrierEntry: entry,
    };
  }

  if (entry.sse) {
    return {
      type: 'http-stream',
      tag: 'SSE',
      label: 'SSE 长连接',
      note: entry.parentTraceLabel ?? `event: ${entry.sse.event}`,
      sseFrame: entry.sse,
    };
  }

  if (entry.kind === 'jsonrpc' && entry.direction === 'outgoing' && entry.transport !== 'stdio') {
    // 已发出但 fetch 尚未把 HTTP 载体回填到该报文上
    return { type: 'http-request', tag: 'POST', label: 'HTTP POST', note: '发送中' };
  }

  return {
    type: 'connection',
    tag: 'CONN',
    label: `${TRANSPORT_LABELS[entry.transport]} 传输连接`,
    note: entry.parentTraceLabel ?? TRANSPORT_LABELS[entry.transport],
  };
}

function resolveRole(entry: ProtocolTraceEntry): TraceRowRole {
  if (entry.kind === 'http') return 'carrier';
  if (entry.kind === 'transport') return 'transport';
  if (entry.kind === 'sse-event') return 'server';
  return entry.direction === 'outgoing' ? 'client' : 'server';
}

function resolveTone(entry: ProtocolTraceEntry, carrier: TraceCarrier): TraceTone {
  if (entry.isError || entry.http?.state === 'error') return 'error';
  if (entry.kind === 'http') {
    if (entry.http?.state === 'open') return 'live';
    if (entry.http?.state === 'closed') return 'closed';
    if (entry.http?.state === 'pending') return 'pending';
    return 'ok';
  }
  if (carrier.type === 'http-request' && (!carrier.http || carrier.http.state === 'pending')) {
    return 'pending';
  }
  return 'ok';
}

function rowTitle(entry: ProtocolTraceEntry): string {
  if (entry.kind === 'http' && entry.http) {
    return `${entry.http.method} ${extractShortUrlPath(entry.http.url)}`;
  }
  if (entry.kind === 'sse-event') return `event: ${entry.sse?.event ?? 'message'}`;
  if (entry.kind === 'jsonrpc') return buildRpcTitle(entry);
  return entry.summary;
}

export function buildTraceViewModel(traces: ProtocolTraceEntry[]): TraceViewModel {
  const entryById = new Map<string, ProtocolTraceEntry>();
  const childrenByParent = new Map<string, ProtocolTraceEntry[]>();
  const connections = new Map<string, TraceConnectionInfo>();

  for (const entry of traces) {
    entryById.set(entry.id, entry);
    if (entry.parentTraceId) {
      const list = childrenByParent.get(entry.parentTraceId) ?? [];
      list.push(entry);
      childrenByParent.set(entry.parentTraceId, list);
    }
    const conn = connections.get(entry.connectionId);
    if (!conn) {
      connections.set(entry.connectionId, {
        connectionId: entry.connectionId,
        transport: entry.transport,
        serverName: entry.serverName,
        startedAt: entry.timestamp,
        streamEntry: isSseStreamTrace(entry) ? entry : undefined,
      });
    } else if (isSseStreamTrace(entry)) {
      conn.streamEntry = entry;
    }
  }

  // 请求 ↔ 响应配对：键中带上请求方向，避免客户端 id=0 与服务端 id=0 冲突
  const partnerOf = new Map<string, { id: string; seq: number; role: 'request' | 'response' }>();
  const pendingRequests = new Map<string, ProtocolTraceEntry>();
  for (const entry of traces) {
    if (entry.kind !== 'jsonrpc' || entry.rpcId === undefined) continue;
    if (entry.rpcKind === 'request') {
      pendingRequests.set(`${entry.connectionId}::${entry.direction}::${String(entry.rpcId)}`, entry);
      continue;
    }
    if (entry.rpcKind === 'response' || entry.rpcKind === 'error') {
      const requestDirection = entry.direction === 'incoming' ? 'outgoing' : 'incoming';
      const key = `${entry.connectionId}::${requestDirection}::${String(entry.rpcId)}`;
      const request = pendingRequests.get(key);
      if (request) {
        pendingRequests.delete(key);
        partnerOf.set(request.id, { id: entry.id, seq: entry.seq, role: 'request' });
        partnerOf.set(entry.id, { id: request.id, seq: request.seq, role: 'response' });
      }
    }
  }

  const rows: TraceRow[] = [];
  const rowById = new Map<string, TraceRow>();
  for (const entry of traces) {
    const carrier = resolveCarrier(entry, entryById);
    const partner = partnerOf.get(entry.id);
    const partnerEntry = partner ? entryById.get(partner.id) : undefined;
    const response = partner?.role === 'request' ? partnerEntry : entry;
    const row: TraceRow = {
      id: entry.id,
      seq: entry.seq,
      entry,
      connectionId: entry.connectionId,
      transport: entry.transport,
      serverName: entry.serverName,
      timestamp: entry.timestamp,
      role: resolveRole(entry),
      title: rowTitle(entry),
      kindLabel: getKindLabel(entry),
      carrier,
      tone: resolveTone(entry, carrier),
      isPing: entry.method === 'ping' || partnerEntry?.method === 'ping',
      isError: Boolean(entry.isError || entry.http?.state === 'error'),
      partnerId: partner?.id,
      partnerSeq: partner?.seq,
      exchangeRole: partner?.role,
      durationMs: partner ? response?.durationMs : entry.kind === 'http' ? entry.http?.durationMs : undefined,
      carriedCount: childrenByParent.get(entry.id)?.length ?? 0,
    };
    rows.push(row);
    rowById.set(row.id, row);
  }

  return { rows, rowById, entryById, connections, childrenByParent };
}

/** 选中某行后详情区展示的交互：请求在前、响应在后；无配对时只有自身 */
export function resolveExchange(
  row: TraceRow,
  rowById: Map<string, TraceRow>
): { request: TraceRow; response?: TraceRow } {
  const partner = row.partnerId ? rowById.get(row.partnerId) : undefined;
  if (!partner) return { request: row };
  return row.exchangeRole === 'response'
    ? { request: partner, response: row }
    : { request: row, response: partner };
}

export interface TraceFilterOptions {
  filter: 'all' | 'client' | 'server' | 'carrier' | 'error';
  hidePing: boolean;
  keyword: string;
}

function safeStringify(value: unknown): string {
  if (value === undefined) return '';
  try {
    return typeof value === 'string' ? value : JSON.stringify(value);
  } catch {
    return '';
  }
}

export function filterTraceRows(rows: TraceRow[], options: TraceFilterOptions): TraceRow[] {
  const q = options.keyword.trim().toLowerCase();
  return rows.filter((row) => {
    if (options.hidePing && row.isPing) return false;
    if (options.filter === 'client' && row.role !== 'client') return false;
    if (options.filter === 'server' && row.role !== 'server') return false;
    if (options.filter === 'carrier' && row.role !== 'carrier' && row.role !== 'transport') return false;
    if (options.filter === 'error' && !row.isError) return false;
    if (!q) return true;

    const entry = row.entry;
    const haystack = [
      row.title,
      row.kindLabel,
      row.carrier.tag,
      entry.rpcId !== undefined ? String(entry.rpcId) : '',
      entry.http?.url ?? '',
      entry.sse?.rawData ?? '',
      safeStringify(entry.payload),
    ]
      .join('\n')
      .toLowerCase();
    return haystack.includes(q);
  });
}

/** 若 tools/call 等响应的 result.content[].text 内是 JSON 字符串，解析出来作为「内嵌业务 JSON」层 */
export function extractEmbeddedJson(payload: unknown): unknown[] | null {
  if (!payload || typeof payload !== 'object') return null;
  const result = (payload as { result?: unknown }).result;
  if (!result || typeof result !== 'object') return null;
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) return null;

  const parsed: unknown[] = [];
  let hasJson = false;
  for (const item of content) {
    const text =
      item && typeof item === 'object' && (item as { type?: unknown }).type === 'text'
        ? (item as { text?: unknown }).text
        : undefined;
    if (typeof text !== 'string') {
      parsed.push(item);
      continue;
    }
    const trimmed = text.trim();
    if (
      (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
      (trimmed.startsWith('[') && trimmed.endsWith(']'))
    ) {
      try {
        parsed.push(JSON.parse(trimmed));
        hasJson = true;
        continue;
      } catch {
        // 非合法 JSON，按原文保留
      }
    }
    parsed.push(trimmed);
  }
  return hasJson ? parsed : null;
}
