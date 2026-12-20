import type {
  FetchLike,
  Transport,
  TransportSendOptions,
} from '@modelcontextprotocol/sdk/shared/transport.js';
import type { JSONRPCMessage, MessageExtraInfo } from '@modelcontextprotocol/sdk/types.js';
import type {
  McpTransportType,
  ProtocolTraceEntry,
  ProtocolTraceHttpInfo,
} from '../shared/types';

export interface TraceMeta {
  connectionId: string;
  transport: McpTransportType;
  serverName: string;
  stdioCommand?: string;
  stdioArgs?: string[];
}

export type TraceAppender = (
  entry: Omit<ProtocolTraceEntry, 'id' | 'seq' | 'timestamp'>
) => ProtocolTraceEntry;

export type TraceUpdater = (
  id: string,
  updater: (entry: ProtocolTraceEntry) => ProtocolTraceEntry
) => void;

interface ActiveStreamRef {
  id: string;
  seq: number;
  url: string;
  pathLabel: string;
  reader?: ReadableStreamDefaultReader<Uint8Array>;
  closed: boolean;
}

interface PendingOutgoingCarrier {
  traceId: string;
  rawBody: string;
}

interface CapturedSseFrame {
  eventId?: string;
  rawData: string;
  rawFrame: string;
}

/** 对齐队列上限：影子流与 SDK 解析任一侧异常时避免无限堆积 */
const MAX_FRAME_QUEUE = 100;
/** 非 JSON-RPC 响应体原文的最大保留长度 */
const MAX_RESPONSE_BODY_CHARS = 16 * 1024;

export interface TraceSessionContext {
  meta: TraceMeta;
  appendTrace: TraceAppender;
  updateTrace: TraceUpdater;
  activeSseStream: ActiveStreamRef | null;
  inFlightSends: PendingOutgoingCarrier[];
  /** GET 长连接影子流已读到、尚未与 onmessage 报文对齐的 `event: message` 原始帧（FIFO） */
  pendingSseFrames: CapturedSseFrame[];
  /** 已由 onmessage 记录、但影子流尚未读到对应原始帧的接收报文 trace id（FIFO） */
  awaitingSseFrameTraceIds: string[];
  /** 以 text/event-stream 流式返回的 POST（Streamable HTTP）对应的发送报文 trace id */
  eventStreamPostTraceIds: Set<string>;
  /** 仅用于观测的影子读取器，断开时统一取消 */
  shadowReaders: Set<ReadableStreamDefaultReader<Uint8Array>>;
  closeActiveStreams: () => void;
}

export function createTraceSessionContext(
  meta: TraceMeta,
  appendTrace: TraceAppender,
  updateTrace: TraceUpdater
): TraceSessionContext {
  const ctx: TraceSessionContext = {
    meta,
    appendTrace,
    updateTrace,
    activeSseStream: null,
    inFlightSends: [],
    pendingSseFrames: [],
    awaitingSseFrameTraceIds: [],
    eventStreamPostTraceIds: new Set(),
    shadowReaders: new Set(),
    closeActiveStreams: () => {
      for (const reader of ctx.shadowReaders) {
        void reader.cancel().catch(() => {});
      }
      ctx.shadowReaders.clear();
      const stream = ctx.activeSseStream;
      if (stream && !stream.closed) {
        stream.closed = true;
        if (stream.reader) {
          void stream.reader.cancel().catch(() => {});
          stream.reader = undefined;
        }
        ctx.updateTrace(stream.id, (prev) => ({
          ...prev,
          http: prev.http ? { ...prev.http, state: 'closed' } : prev.http,
        }));
      }
    },
  };
  return ctx;
}

function cloneAndMeasure(value: unknown): { cloned: unknown; sizeBytes: number; serialized: string } {
  try {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) {
      return { cloned: value, sizeBytes: 0, serialized: '' };
    }
    return {
      cloned: JSON.parse(serialized),
      sizeBytes: Buffer.byteLength(serialized, 'utf-8'),
      serialized,
    };
  } catch {
    return { cloned: value, sizeBytes: 0, serialized: '' };
  }
}

function normalizeHeadersRecord(
  headers?: RequestInit['headers']
): Record<string, string> | undefined {
  if (!headers) return undefined;
  const result: Record<string, string> = {};
  if (headers instanceof Headers) {
    headers.forEach((value, key) => {
      result[key] = value;
    });
  } else if (Array.isArray(headers)) {
    for (const [key, value] of headers) {
      result[key] = value;
    }
  } else {
    for (const [key, value] of Object.entries(headers)) {
      if (value !== undefined) {
        result[key] = String(value);
      }
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function pushCapped<T>(queue: T[], item: T): void {
  queue.push(item);
  if (queue.length > MAX_FRAME_QUEUE) {
    queue.shift();
  }
}

function shouldCaptureResponseBody(response: Response, contentType?: string): boolean {
  if (response.status === 204) return false;
  if (!response.ok) return true;
  const lowered = (contentType ?? '').toLowerCase();
  // JSON-RPC 响应体（application/json）与 SSE 流由 JSON-RPC 报文卡片展示，这里只保留其余短文本
  return !lowered.includes('json') && !lowered.includes('event-stream');
}

/** 克隆响应异步读取短文本响应体，不影响 SDK 对原响应的消费 */
function captureResponseBodyText(response: Response, onText: (text: string) => void): void {
  let cloned: Response;
  try {
    cloned = response.clone();
  } catch {
    return;
  }
  void cloned
    .text()
    .then((text) => {
      if (!text) return;
      onText(
        text.length > MAX_RESPONSE_BODY_CHARS
          ? `${text.slice(0, MAX_RESPONSE_BODY_CHARS)}\n…（已截断）`
          : text
      );
    })
    .catch(() => {});
}

function rewrapResponse(
  response: Response,
  body: ReadableStream<Uint8Array>,
  url: string
): Response {
  const wrapped = new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
  try {
    Object.defineProperty(wrapped, 'url', { value: response.url || url });
  } catch {
    // 忽略只读属性设置失败
  }
  return wrapped;
}

/** 读尽影子分支仅为感知流结束时机（如 Streamable HTTP 的 POST 流式响应） */
function drainShadowStream(
  stream: ReadableStream<Uint8Array>,
  ctx: TraceSessionContext,
  onEnded: () => void
): void {
  const reader = stream.getReader();
  ctx.shadowReaders.add(reader);
  void (async () => {
    try {
      while (true) {
        const { done } = await reader.read();
        if (done) break;
      }
    } catch {
      // 中止属正常结束
    } finally {
      ctx.shadowReaders.delete(reader);
      onEnded();
    }
  })();
}

function extractUrlPath(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return rawUrl;
  }
}

function parseBodyIfJson(
  body: RequestInit['body'] | undefined
): { parsed?: unknown; sizeBytes?: number; rawText?: string } {
  if (typeof body !== 'string' || !body.trim()) return {};
  const sizeBytes = Buffer.byteLength(body, 'utf-8');
  try {
    return { parsed: JSON.parse(body), sizeBytes, rawText: body };
  } catch {
    return { parsed: body, sizeBytes, rawText: body };
  }
}

function getRpcId(message: JSONRPCMessage): string | number | undefined {
  if ('id' in message && (typeof message.id === 'string' || typeof message.id === 'number')) {
    return message.id;
  }
  return undefined;
}

function getRpcMethod(message: JSONRPCMessage): string | undefined {
  if ('method' in message && typeof message.method === 'string') {
    return message.method;
  }
  return undefined;
}

function extractToolName(message: JSONRPCMessage): string | undefined {
  if ('method' in message && message.method === 'tools/call' && 'params' in message) {
    const params = message.params as Record<string, unknown> | undefined;
    if (params && typeof params.name === 'string') {
      return params.name;
    }
  }
  return undefined;
}

function buildIncomingSummary(
  rpcKind: NonNullable<ProtocolTraceEntry['rpcKind']>,
  method: string | undefined,
  toolName: string | undefined,
  message: JSONRPCMessage
): { summary: string; isError: boolean } {
  if (rpcKind === 'error' && 'error' in message) {
    const errObj = message.error as { code?: number; message?: string };
    const prefix = method ? `${method}` : 'JSON-RPC';
    const detail = errObj?.message || `错误码 ${errObj?.code ?? '未知'}`;
    return { summary: `${prefix} 返回错误：${detail}`, isError: true };
  }

  if (rpcKind === 'notification') {
    return { summary: `服务端通知：${method ?? 'unknown'}`, isError: false };
  }

  if (rpcKind === 'request') {
    return { summary: `服务端请求：${method ?? 'unknown'}`, isError: false };
  }

  const result = 'result' in message ? (message.result as Record<string, unknown> | undefined) : undefined;
  if (method === 'tools/list' && Array.isArray(result?.tools)) {
    return { summary: `tools/list 响应（${result.tools.length} 个工具）`, isError: false };
  }
  if (method === 'resources/list' && Array.isArray(result?.resources)) {
    return { summary: `resources/list 响应（${result.resources.length} 个资源）`, isError: false };
  }
  if (method === 'prompts/list' && Array.isArray(result?.prompts)) {
    return { summary: `prompts/list 响应（${result.prompts.length} 个提示词）`, isError: false };
  }
  if (method === 'tools/call') {
    const isToolErr = Boolean(result?.isError);
    const label = toolName ? `tools/call (${toolName})` : 'tools/call';
    return {
      summary: `${label} 响应${isToolErr ? '（isError=true）' : ''}`,
      isError: isToolErr,
    };
  }
  if (method) {
    return { summary: `${method} 响应`, isError: false };
  }
  return { summary: 'JSON-RPC 响应', isError: false };
}

function buildOutgoingSummary(
  rpcKind: NonNullable<ProtocolTraceEntry['rpcKind']>,
  method: string | undefined,
  toolName: string | undefined
): string {
  if (rpcKind === 'notification') {
    return `通知：${method ?? 'unknown'}`;
  }
  if (rpcKind === 'response') {
    return method ? `响应 ${method}` : '响应服务端请求';
  }
  if (rpcKind === 'error') {
    return method ? `错误响应 ${method}` : '返回错误给服务端';
  }
  if (method === 'tools/call' && toolName) {
    return `tools/call (${toolName})`;
  }
  return method ?? 'JSON-RPC 请求';
}

function consumeSseShadowStream(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  streamRef: ActiveStreamRef,
  ctx: TraceSessionContext,
  onStreamEnded: () => void
): void {
  const decoder = new TextDecoder();
  let buffer = '';

  const dispatchBlock = (rawBlock: string) => {
    const lines = rawBlock.split(/\r?\n/);
    let eventName = 'message';
    let eventId: string | undefined;
    const dataLines: string[] = [];

    for (const line of lines) {
      if (!line || line.startsWith(':')) continue;
      const colonIdx = line.indexOf(':');
      const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
      const rawVal = colonIdx === -1 ? '' : line.slice(colonIdx + 1);
      const value = rawVal.startsWith(' ') ? rawVal.slice(1) : rawVal;
      if (field === 'event') {
        eventName = value || 'message';
      } else if (field === 'id') {
        eventId = value;
      } else if (field === 'data') {
        dataLines.push(value);
      }
    }

    if (dataLines.length === 0) return;
    const rawData = dataLines.join('\n');
    const rawFrame = rawBlock.replace(/\r\n?/g, '\n');

    if (eventName === 'message') {
      // JSON-RPC 报文本身由 TracingTransport.onmessage 记录；这里只把线路上的原始帧按 FIFO 对齐回该报文。
      // 仅 SSE 传输的所有接收报文都来自这条 GET 长连接，FIFO 对齐才成立。
      if (ctx.meta.transport !== 'sse') return;
      const frame: CapturedSseFrame = { eventId, rawData, rawFrame };
      const awaitingId = ctx.awaitingSseFrameTraceIds.shift();
      if (awaitingId) {
        ctx.updateTrace(awaitingId, (prev) => ({
          ...prev,
          sse: { ...prev.sse, event: 'message', ...frame },
        }));
      } else {
        pushCapped(ctx.pendingSseFrames, frame);
      }
      return;
    }

    // 非 message 事件（如 SSE 建连后的 event: endpoint）直接作为独立 SSE 事件帧记录
    const sizeBytes = Buffer.byteLength(rawData, 'utf-8');
    const summary =
      eventName === 'endpoint'
        ? `SSE 握手端点：${rawData}`
        : `SSE 事件：event: ${eventName}`;

    ctx.appendTrace({
      connectionId: ctx.meta.connectionId,
      transport: ctx.meta.transport,
      serverName: ctx.meta.serverName,
      kind: 'sse-event',
      direction: 'incoming',
      summary,
      sizeBytes,
      sse: {
        event: eventName,
        eventId,
        rawData,
        rawFrame,
      },
      payload: eventName === 'endpoint' ? { event: eventName, endpoint: rawData } : rawData,
      parentTraceId: streamRef.id,
      parentTraceSeq: streamRef.seq,
      parentTraceLabel: `GET ${streamRef.pathLabel}`,
    });
  };

  void (async () => {
    try {
      while (!streamRef.closed) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split(/\r?\n\r?\n/);
          buffer = blocks.pop() ?? '';
          for (const block of blocks) {
            if (block.trim()) {
              dispatchBlock(block);
            }
          }
        }
      }
    } catch {
      // 流关闭或中止时的读取异常属正常结束
    } finally {
      if (!streamRef.closed) {
        streamRef.closed = true;
        onStreamEnded();
      }
      streamRef.reader = undefined;
    }
  })();
}

function consumeMatchingSendTrace(
  ctx: TraceSessionContext,
  rawBody?: string
): string | undefined {
  if (ctx.inFlightSends.length === 0) return undefined;
  if (rawBody) {
    const exactIdx = ctx.inFlightSends.findIndex((item) => item.rawBody === rawBody);
    if (exactIdx !== -1) {
      return ctx.inFlightSends.splice(exactIdx, 1)[0].traceId;
    }
  }
  return ctx.inFlightSends.shift()?.traceId;
}

export function createTracingFetch(ctx: TraceSessionContext): FetchLike {
  return async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input.href;
    const method = (init?.method ?? 'GET').toUpperCase();
    const requestHeaders = normalizeHeadersRecord(init?.headers);
    const { parsed: requestBody, sizeBytes, rawText } = parseBodyIfJson(init?.body);
    const startedAt = Date.now();
    const pathLabel = extractUrlPath(url);

    // 若是客户端 send() 触发的 POST，直接绑定到对应的 JSON-RPC 报文卡片上，不再生成孤立 HTTP 行
    const attachedTraceId =
      method === 'POST' ? consumeMatchingSendTrace(ctx, rawText) : undefined;

    let standaloneTraceId: string | undefined;

    if (attachedTraceId) {
      const pendingHttp: ProtocolTraceHttpInfo = {
        method,
        url,
        state: 'pending',
        requestHeaders,
      };
      ctx.updateTrace(attachedTraceId, (prev) => ({
        ...prev,
        http: pendingHttp,
      }));
    } else {
      const created = ctx.appendTrace({
        connectionId: ctx.meta.connectionId,
        transport: ctx.meta.transport,
        serverName: ctx.meta.serverName,
        kind: 'http',
        direction: 'transport',
        summary: `${method} ${pathLabel}（连接中...）`,
        sizeBytes,
        http: {
          method,
          url,
          state: 'pending',
          requestHeaders,
          requestBody,
        },
      });
      standaloneTraceId = created.id;
    }

    try {
      const response = await fetch(input, init);
      const durationMs = Date.now() - startedAt;
      const responseHeaders = normalizeHeadersRecord(response.headers);
      const rawContentType = response.headers.get('content-type') ?? undefined;
      const shortType = rawContentType ? rawContentType.split(';')[0].trim() : undefined;
      const isEventStream = Boolean(
        response.ok && rawContentType && rawContentType.toLowerCase().includes('text/event-stream')
      );

      if (attachedTraceId) {
        const finishedHttp: ProtocolTraceHttpInfo = {
          method,
          url,
          status: response.status,
          statusText: response.statusText,
          contentType: rawContentType,
          state: !response.ok ? 'error' : isEventStream ? 'open' : 'completed',
          durationMs,
          requestHeaders,
          responseHeaders,
        };
        ctx.updateTrace(attachedTraceId, (prev) => ({
          ...prev,
          isError: prev.isError || !response.ok,
          http: finishedHttp,
        }));

        // Streamable HTTP 流式响应：记录该 POST 以 SSE 帧承载回包，并在流结束时把状态置为 completed
        if (isEventStream && response.body) {
          const postTraceId = attachedTraceId;
          ctx.eventStreamPostTraceIds.add(postTraceId);
          const [clientBranch, shadowBranch] = response.body.tee();
          drainShadowStream(shadowBranch, ctx, () => {
            ctx.updateTrace(postTraceId, (prev) =>
              prev.http?.state === 'open'
                ? { ...prev, http: { ...prev.http, state: 'completed' } }
                : prev
            );
          });
          return rewrapResponse(response, clientBranch, url);
        }

        if (shouldCaptureResponseBody(response, rawContentType)) {
          const postTraceId = attachedTraceId;
          captureResponseBodyText(response, (text) => {
            ctx.updateTrace(postTraceId, (prev) =>
              prev.http ? { ...prev, http: { ...prev.http, responseBody: text } } : prev
            );
          });
        }
        return response;
      }

      // 独立 HTTP 请求（如 GET /sse 长连接）
      const targetId = standaloneTraceId!;
      let entrySeq = 0;
      const state: ProtocolTraceHttpInfo['state'] = !response.ok
        ? 'error'
        : isEventStream
          ? 'open'
          : 'completed';

      ctx.updateTrace(targetId, (prev) => {
        entrySeq = prev.seq;
        return {
          ...prev,
          summary: isEventStream
            ? `${method} ${pathLabel} → ${response.status} SSE 长连接`
            : `${method} ${pathLabel} → ${response.status}${response.statusText ? ` ${response.statusText}` : ''}${shortType ? ` (${shortType})` : ''}`,
          durationMs,
          isError: !response.ok,
          http: {
            method,
            url,
            status: response.status,
            statusText: response.statusText,
            contentType: rawContentType,
            state,
            durationMs,
            requestHeaders,
            responseHeaders,
            requestBody,
          },
        };
      });

      // 如果是 SSE 长连接（GET text/event-stream），tee 分流只读不缓存，捕获 event: endpoint 与断连时机
      if (isEventStream && method === 'GET' && response.body) {
        const [clientBranch, shadowBranch] = response.body.tee();
        const shadowReader = shadowBranch.getReader();
        const streamRef: ActiveStreamRef = {
          id: targetId,
          seq: entrySeq,
          url,
          pathLabel,
          reader: shadowReader,
          closed: false,
        };
        ctx.activeSseStream = streamRef;

        consumeSseShadowStream(shadowReader, streamRef, ctx, () => {
          ctx.updateTrace(targetId, (prev) => ({
            ...prev,
            http: prev.http ? { ...prev.http, state: 'closed' } : prev.http,
          }));
        });

        return rewrapResponse(response, clientBranch, url);
      }

      if (!isEventStream && shouldCaptureResponseBody(response, rawContentType)) {
        captureResponseBodyText(response, (text) => {
          ctx.updateTrace(targetId, (prev) =>
            prev.http ? { ...prev, http: { ...prev.http, responseBody: text } } : prev
          );
        });
      }

      return response;
    } catch (err) {
      const durationMs = Date.now() - startedAt;
      const errorMessage = err instanceof Error ? err.message : String(err);

      if (attachedTraceId) {
        ctx.updateTrace(attachedTraceId, (prev) => ({
          ...prev,
          isError: true,
          http: {
            method,
            url,
            state: 'error',
            durationMs,
            requestHeaders,
            errorMessage,
          },
        }));
      } else if (standaloneTraceId) {
        ctx.updateTrace(standaloneTraceId, (prev) => ({
          ...prev,
          summary: `${method} ${pathLabel} 失败：${errorMessage}`,
          durationMs,
          isError: true,
          http: {
            method,
            url,
            state: 'error',
            durationMs,
            requestHeaders,
            requestBody,
            errorMessage,
          },
        }));
      }
      throw err;
    }
  };
}

export class TracingTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: <T extends JSONRPCMessage>(message: T, extra?: MessageExtraInfo) => void;

  private readonly pendingOutgoingRequests = new Map<
    string,
    { traceId: string; traceSeq: number; method?: string; toolName?: string; startedAt: number }
  >();
  private readonly pendingIncomingRequests = new Map<
    string,
    { traceId: string; traceSeq: number; method?: string; startedAt: number }
  >();

  constructor(
    private readonly inner: Transport,
    private readonly ctx: TraceSessionContext
  ) {}

  get sessionId(): string | undefined {
    return this.inner.sessionId;
  }

  setProtocolVersion(version: string): void {
    this.inner.setProtocolVersion?.(version);
  }

  async start(): Promise<void> {
    this.inner.onmessage = (message, extra) => {
      const rpcId = getRpcId(message);
      const incomingMethod = getRpcMethod(message);
      let rpcKind: NonNullable<ProtocolTraceEntry['rpcKind']>;
      if (incomingMethod) {
        rpcKind = rpcId !== undefined ? 'request' : 'notification';
      } else if ('error' in message) {
        rpcKind = 'error';
      } else {
        rpcKind = 'response';
      }

      let matchedMethod = incomingMethod;
      let matchedToolName = extractToolName(message);
      let durationMs: number | undefined;
      let pairedOutgoing: { traceId: string; traceSeq: number } | undefined;

      if ((rpcKind === 'response' || rpcKind === 'error') && rpcId !== undefined) {
        const pending = this.pendingOutgoingRequests.get(String(rpcId));
        if (pending) {
          matchedMethod = pending.method;
          matchedToolName = pending.toolName;
          durationMs = Date.now() - pending.startedAt;
          pairedOutgoing = { traceId: pending.traceId, traceSeq: pending.traceSeq };
          this.pendingOutgoingRequests.delete(String(rpcId));
        }
      }

      const { cloned, sizeBytes } = cloneAndMeasure(message);
      const { summary, isError } = buildIncomingSummary(
        rpcKind,
        matchedMethod,
        matchedToolName,
        message
      );

      // 确定该条接收消息的承载通道（SSE 长连接 / Streamable HTTP POST 响应 / STDIO stdout）
      const activeStream = this.ctx.activeSseStream;
      let parentTraceId: string | undefined;
      let parentTraceSeq: number | undefined;
      let parentTraceLabel: string | undefined;
      let sseInfo: ProtocolTraceEntry['sse'];
      let stdioInfo: ProtocolTraceEntry['stdio'];
      let awaitingRawFrame = false;

      if (this.ctx.meta.transport === 'sse' && activeStream) {
        parentTraceId = activeStream.id;
        parentTraceSeq = activeStream.seq;
        parentTraceLabel = `GET ${activeStream.pathLabel}`;
        const frame = this.ctx.pendingSseFrames.shift();
        if (frame) {
          sseInfo = { event: 'message', ...frame };
        } else {
          // 影子流尚未读到该帧，稍后由 consumeSseShadowStream 回填原始帧
          sseInfo = { event: 'message' };
          awaitingRawFrame = true;
        }
      } else if (this.ctx.meta.transport === 'streamable-http') {
        if (pairedOutgoing) {
          parentTraceId = pairedOutgoing.traceId;
          parentTraceSeq = pairedOutgoing.traceSeq;
          parentTraceLabel = `HTTP POST 响应 (#${pairedOutgoing.traceSeq})`;
          if (this.ctx.eventStreamPostTraceIds.has(pairedOutgoing.traceId)) {
            sseInfo = { event: 'message' };
          }
        } else if (activeStream) {
          parentTraceId = activeStream.id;
          parentTraceSeq = activeStream.seq;
          parentTraceLabel = `GET ${activeStream.pathLabel}`;
          sseInfo = { event: 'message' };
        }
      } else if (this.ctx.meta.transport === 'stdio' && this.ctx.meta.stdioCommand) {
        stdioInfo = {
          command: this.ctx.meta.stdioCommand,
          args: this.ctx.meta.stdioArgs,
          pipe: 'stdout',
        };
      }

      const created = this.ctx.appendTrace({
        connectionId: this.ctx.meta.connectionId,
        transport: this.ctx.meta.transport,
        serverName: this.ctx.meta.serverName,
        kind: 'jsonrpc',
        direction: 'incoming',
        rpcKind,
        rpcId,
        method: matchedMethod,
        toolName: matchedToolName,
        summary,
        durationMs,
        sizeBytes,
        isError,
        payload: cloned,
        sse: sseInfo,
        stdio: stdioInfo,
        parentTraceId,
        parentTraceSeq,
        parentTraceLabel,
      });

      if (awaitingRawFrame) {
        pushCapped(this.ctx.awaitingSseFrameTraceIds, created.id);
      }

      if (rpcKind === 'request' && rpcId !== undefined) {
        this.pendingIncomingRequests.set(String(rpcId), {
          traceId: created.id,
          traceSeq: created.seq,
          method: incomingMethod,
          startedAt: Date.now(),
        });
      }

      this.onmessage?.(message, extra);
    };

    this.inner.onerror = (error) => {
      this.ctx.appendTrace({
        connectionId: this.ctx.meta.connectionId,
        transport: this.ctx.meta.transport,
        serverName: this.ctx.meta.serverName,
        kind: 'transport',
        direction: 'transport',
        summary: `传输层异常：${error.message || error.name}`,
        isError: true,
        payload: {
          name: error.name,
          message: error.message,
        },
      });
      this.onerror?.(error);
    };

    this.inner.onclose = () => {
      this.ctx.closeActiveStreams();
      this.ctx.appendTrace({
        connectionId: this.ctx.meta.connectionId,
        transport: this.ctx.meta.transport,
        serverName: this.ctx.meta.serverName,
        kind: 'transport',
        direction: 'transport',
        summary: '传输连接已关闭',
      });
      this.onclose?.();
    };

    await this.inner.start();
  }

  async send(message: JSONRPCMessage, options?: TransportSendOptions): Promise<void> {
    const rpcId = getRpcId(message);
    let method = getRpcMethod(message);
    const toolName = extractToolName(message);
    let rpcKind: NonNullable<ProtocolTraceEntry['rpcKind']>;
    if (method) {
      rpcKind = rpcId !== undefined ? 'request' : 'notification';
    } else if ('error' in message) {
      rpcKind = 'error';
    } else {
      rpcKind = 'response';
    }

    // 如果是客户端回复服务端发起的请求（如 ping），自动关联方法名和耗时
    let durationMs: number | undefined;
    if ((rpcKind === 'response' || rpcKind === 'error') && rpcId !== undefined) {
      const pendingIn = this.pendingIncomingRequests.get(String(rpcId));
      if (pendingIn) {
        method = pendingIn.method;
        durationMs = Date.now() - pendingIn.startedAt;
        this.pendingIncomingRequests.delete(String(rpcId));
      }
    }

    const { cloned, sizeBytes, serialized } = cloneAndMeasure(message);
    const stdioInfo =
      this.ctx.meta.transport === 'stdio' && this.ctx.meta.stdioCommand
        ? {
            command: this.ctx.meta.stdioCommand,
            args: this.ctx.meta.stdioArgs,
            pipe: 'stdin' as const,
          }
        : undefined;

    const created = this.ctx.appendTrace({
      connectionId: this.ctx.meta.connectionId,
      transport: this.ctx.meta.transport,
      serverName: this.ctx.meta.serverName,
      kind: 'jsonrpc',
      direction: 'outgoing',
      rpcKind,
      rpcId,
      method,
      toolName,
      summary: buildOutgoingSummary(rpcKind, method, toolName),
      durationMs,
      sizeBytes,
      payload: cloned,
      stdio: stdioInfo,
    });

    if (rpcKind === 'request' && rpcId !== undefined) {
      this.pendingOutgoingRequests.set(String(rpcId), {
        traceId: created.id,
        traceSeq: created.seq,
        method,
        toolName,
        startedAt: Date.now(),
      });
    }

    if (this.ctx.meta.transport !== 'stdio') {
      this.ctx.inFlightSends.push({ traceId: created.id, rawBody: serialized });
    }

    try {
      await this.inner.send(message, options);
    } finally {
      const idx = this.ctx.inFlightSends.findIndex((item) => item.traceId === created.id);
      if (idx !== -1) {
        this.ctx.inFlightSends.splice(idx, 1);
      }
    }
  }

  async close(): Promise<void> {
    this.ctx.closeActiveStreams();
    await this.inner.close();
  }
}
