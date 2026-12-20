import crypto from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type {
  KeyValuePair,
  LogEntry,
  McpConnectionSnapshot,
  McpPromptInfo,
  McpResourceInfo,
  McpServerConfig,
  McpToolInfo,
  PromptGetResult,
  ProtocolTraceEntry,
  ResourceReadResult,
  ToolCallExecutionResult,
} from '../shared/types';
import {
  createTraceSessionContext,
  createTracingFetch,
  TracingTransport,
} from './tracing-transport';

const MAX_LOG_ENTRIES = 300;
const MAX_TRACE_ENTRIES = 500;

export function pairsToRecord(pairs?: KeyValuePair[]): Record<string, string> {
  const result: Record<string, string> = {};
  if (!pairs) return result;
  for (const item of pairs) {
    const key = item.key?.trim();
    if (key) {
      result[key] = item.value ?? '';
    }
  }
  return result;
}

export function extractParsedContent(rawResult: unknown): unknown[] | undefined {
  if (!rawResult || typeof rawResult !== 'object') return undefined;
  const content = (rawResult as { content?: unknown }).content;
  if (!Array.isArray(content)) return undefined;

  const parsed: unknown[] = [];
  let hasParsedJson = false;
  for (const item of content) {
    if (item && typeof item === 'object' && (item as { type?: unknown }).type === 'text') {
      const text = (item as { text?: unknown }).text;
      if (typeof text === 'string') {
        const trimmed = text.trim();
        if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
          try {
            parsed.push(JSON.parse(trimmed));
            hasParsedJson = true;
            continue;
          } catch {
            // 非合法 JSON 时保留原始文本
          }
        }
        parsed.push(text);
        continue;
      }
    }
    parsed.push(item);
  }
  return hasParsedJson ? parsed : undefined;
}

export function formatError(err: unknown): string {
  if (err instanceof Error) {
    return err.message || err.name;
  }
  return String(err);
}

export class McpManager {
  private client: Client | null = null;
  private activeTransport: { close: () => Promise<void> } | null = null;
  private snapshot: McpConnectionSnapshot = {
    serverId: null,
    status: 'disconnected',
    tools: [],
    resources: [],
    prompts: [],
  };
  private readonly logs: LogEntry[] = [];
  private readonly traces: ProtocolTraceEntry[] = [];
  private traceSeq = 0;
  private readonly onSnapshotChanged?: (snapshot: McpConnectionSnapshot) => void;
  private readonly onLogAdded?: (entry: LogEntry) => void;
  private readonly onTraceAdded?: (entry: ProtocolTraceEntry) => void;
  private readonly onTraceUpdated?: (entry: ProtocolTraceEntry) => void;

  constructor(callbacks?: {
    onSnapshotChanged?: (snapshot: McpConnectionSnapshot) => void;
    onLogAdded?: (entry: LogEntry) => void;
    onTraceAdded?: (entry: ProtocolTraceEntry) => void;
    onTraceUpdated?: (entry: ProtocolTraceEntry) => void;
  }) {
    this.onSnapshotChanged = callbacks?.onSnapshotChanged;
    this.onLogAdded = callbacks?.onLogAdded;
    this.onTraceAdded = callbacks?.onTraceAdded;
    this.onTraceUpdated = callbacks?.onTraceUpdated;
  }

  getSnapshot(): McpConnectionSnapshot {
    return { ...this.snapshot };
  }

  getLogs(): LogEntry[] {
    return [...this.logs];
  }

  clearLogs(): void {
    this.logs.length = 0;
  }

  getTraces(): ProtocolTraceEntry[] {
    return [...this.traces];
  }

  clearTraces(): void {
    this.traces.length = 0;
    this.traceSeq = 0;
  }

  appendTrace(entry: Omit<ProtocolTraceEntry, 'id' | 'seq' | 'timestamp'>): ProtocolTraceEntry {
    const fullEntry: ProtocolTraceEntry = {
      ...entry,
      id: crypto.randomUUID(),
      seq: ++this.traceSeq,
      timestamp: new Date().toISOString(),
    };
    this.traces.push(fullEntry);
    if (this.traces.length > MAX_TRACE_ENTRIES) {
      this.traces.splice(0, this.traces.length - MAX_TRACE_ENTRIES);
    }
    this.onTraceAdded?.(fullEntry);
    return fullEntry;
  }

  updateTrace(id: string, updater: (entry: ProtocolTraceEntry) => ProtocolTraceEntry): void {
    const idx = this.traces.findIndex((item) => item.id === id);
    if (idx === -1) return;
    const next = updater(this.traces[idx]);
    this.traces[idx] = next;
    this.onTraceUpdated?.(next);
  }

  appendLog(
    level: LogEntry['level'],
    category: LogEntry['category'],
    summary: string,
    detail?: unknown
  ): LogEntry {
    const entry: LogEntry = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      level,
      category,
      summary,
      detail,
    };
    this.logs.unshift(entry);
    if (this.logs.length > MAX_LOG_ENTRIES) {
      this.logs.length = MAX_LOG_ENTRIES;
    }
    this.onLogAdded?.(entry);
    return entry;
  }

  private emitSnapshot(next: McpConnectionSnapshot): McpConnectionSnapshot {
    this.snapshot = next;
    this.onSnapshotChanged?.(this.getSnapshot());
    return this.getSnapshot();
  }

  async connect(server: McpServerConfig): Promise<McpConnectionSnapshot> {
    await this.disconnectInternal(false);

    this.emitSnapshot({
      serverId: server.id,
      status: 'connecting',
      tools: [],
      resources: [],
      prompts: [],
    });
    this.appendLog('info', 'connection', `正在连接「${server.name}」（${server.transport.toUpperCase()}）`, {
      transport: server.transport,
      url: server.url,
      command: server.command,
      args: server.args,
    });

    try {
      const transport = this.createTransport(server);
      const client = new Client(
        {
          name: 'mcp-inspector-desktop',
          version: '1.0.0',
        },
        {
          capabilities: {},
        }
      );

      client.onerror = (error) => {
        this.appendLog('warn', 'connection', `MCP 通道提示：${formatError(error)}`);
      };
      client.onclose = () => {
        if (this.client === client && this.snapshot.status === 'connected') {
          this.appendLog('warn', 'connection', `与「${server.name}」的连接已关闭`);
          this.client = null;
          this.activeTransport = null;
          this.emitSnapshot({
            serverId: server.id,
            status: 'disconnected',
            tools: [],
            resources: [],
            prompts: [],
          });
        }
      };

      await client.connect(transport);
      this.client = client;
      this.activeTransport = transport;

      const serverVersion = client.getServerVersion();
      const capabilities = client.getServerCapabilities() as Record<string, unknown> | undefined;
      const { tools, resources, prompts } = await this.fetchCapabilities(client, capabilities);

      const connectedSnapshot = this.emitSnapshot({
        serverId: server.id,
        status: 'connected',
        serverName: serverVersion?.name,
        serverVersion: serverVersion?.version,
        protocolCapabilities: capabilities,
        tools,
        resources,
        prompts,
        connectedAt: new Date().toISOString(),
      });

      this.appendLog(
        'info',
        'connection',
        `已连接「${server.name}」：发现 ${tools.length} 个工具、${resources.length} 个资源、${prompts.length} 个提示词`,
        { serverVersion, capabilities }
      );
      return connectedSnapshot;
    } catch (error) {
      await this.disconnectInternal(false);
      const message = formatError(error);
      this.appendLog('error', 'connection', `连接「${server.name}」失败：${message}`);
      return this.emitSnapshot({
        serverId: server.id,
        status: 'error',
        tools: [],
        resources: [],
        prompts: [],
        errorMessage: message,
      });
    }
  }

  async disconnect(): Promise<McpConnectionSnapshot> {
    return this.disconnectInternal(true);
  }

  private async disconnectInternal(emitDisconnected: boolean): Promise<McpConnectionSnapshot> {
    const oldClient = this.client;
    const oldTransport = this.activeTransport;
    this.client = null;
    this.activeTransport = null;

    try {
      if (oldClient) {
        await oldClient.close();
      } else if (oldTransport) {
        await oldTransport.close();
      }
    } catch {
      // 断开时的清理异常忽略
    }

    if (emitDisconnected) {
      this.appendLog('info', 'connection', '已主动断开 MCP 连接');
      return this.emitSnapshot({
        serverId: this.snapshot.serverId,
        status: 'disconnected',
        tools: [],
        resources: [],
        prompts: [],
      });
    }
    return this.getSnapshot();
  }

  async refreshCapabilities(): Promise<McpConnectionSnapshot> {
    if (!this.client || this.snapshot.status !== 'connected') {
      throw new Error('当前未连接到任何 MCP 服务器');
    }
    const capabilities = this.client.getServerCapabilities() as Record<string, unknown> | undefined;
    const { tools, resources, prompts } = await this.fetchCapabilities(this.client, capabilities);
    const updated = this.emitSnapshot({
      ...this.snapshot,
      protocolCapabilities: capabilities,
      tools,
      resources,
      prompts,
    });
    this.appendLog(
      'info',
      'connection',
      `已刷新能力列表：${tools.length} 个工具、${resources.length} 个资源、${prompts.length} 个提示词`
    );
    return updated;
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<ToolCallExecutionResult> {
    if (!this.client || this.snapshot.status !== 'connected') {
      return {
        ok: false,
        toolName: name,
        arguments: args,
        durationMs: 0,
        isError: true,
        errorMessage: '请先连接 MCP 服务器后再调用工具',
      };
    }

    const started = Date.now();
    this.appendLog('info', 'tool', `调用工具 ${name}`, { arguments: args });
    try {
      const rawResult = await this.client.callTool({
        name,
        arguments: args,
      });
      const durationMs = Date.now() - started;
      const isError = Boolean((rawResult as { isError?: unknown })?.isError);
      const parsedContent = extractParsedContent(rawResult);
      this.appendLog(
        isError ? 'warn' : 'info',
        'tool',
        `工具 ${name} 返回${isError ? '（isError=true）' : ''}，耗时 ${durationMs}ms`,
        { rawResult, parsedContent }
      );
      return {
        ok: true,
        toolName: name,
        arguments: args,
        durationMs,
        isError,
        rawResult,
        parsedContent,
      };
    } catch (error) {
      const durationMs = Date.now() - started;
      const errorMessage = formatError(error);
      this.appendLog('error', 'tool', `工具 ${name} 调用异常（${durationMs}ms）：${errorMessage}`, {
        arguments: args,
      });
      return {
        ok: false,
        toolName: name,
        arguments: args,
        durationMs,
        isError: true,
        errorMessage,
      };
    }
  }

  async readResource(uri: string): Promise<ResourceReadResult> {
    if (!this.client || this.snapshot.status !== 'connected') {
      return { ok: false, uri, durationMs: 0, errorMessage: '当前未连接到 MCP 服务器' };
    }
    const started = Date.now();
    try {
      const rawResult = await this.client.readResource({ uri });
      const durationMs = Date.now() - started;
      this.appendLog('info', 'resource', `读取资源 ${uri}（${durationMs}ms）`, rawResult);
      return { ok: true, uri, durationMs, rawResult };
    } catch (error) {
      const durationMs = Date.now() - started;
      const errorMessage = formatError(error);
      this.appendLog('error', 'resource', `读取资源 ${uri} 失败：${errorMessage}`);
      return { ok: false, uri, durationMs, errorMessage };
    }
  }

  async getPrompt(name: string, args: Record<string, string>): Promise<PromptGetResult> {
    if (!this.client || this.snapshot.status !== 'connected') {
      return { ok: false, name, durationMs: 0, errorMessage: '当前未连接到 MCP 服务器' };
    }
    const started = Date.now();
    try {
      const rawResult = await this.client.getPrompt({ name, arguments: args });
      const durationMs = Date.now() - started;
      this.appendLog('info', 'prompt', `获取提示词 ${name}（${durationMs}ms）`, rawResult);
      return { ok: true, name, durationMs, rawResult };
    } catch (error) {
      const durationMs = Date.now() - started;
      const errorMessage = formatError(error);
      this.appendLog('error', 'prompt', `获取提示词 ${name} 失败：${errorMessage}`);
      return { ok: false, name, durationMs, errorMessage };
    }
  }

  private createTransport(server: McpServerConfig): Transport {
    const traceCtx = createTraceSessionContext(
      {
        connectionId: crypto.randomUUID(),
        transport: server.transport,
        serverName: server.name,
        stdioCommand: server.command?.trim(),
        stdioArgs: server.args ?? [],
      },
      (entry) => this.appendTrace(entry),
      (id, updater) => this.updateTrace(id, updater)
    );

    if (server.transport === 'stdio') {
      const command = server.command?.trim();
      if (!command) {
        throw new Error('STDIO 模式必须填写启动命令');
      }
      const extraEnv = pairsToRecord(server.env);
      const mergedEnv: Record<string, string> = {};
      for (const [k, v] of Object.entries(process.env)) {
        if (typeof v === 'string') mergedEnv[k] = v;
      }
      Object.assign(mergedEnv, extraEnv);
      const inner = new StdioClientTransport({
        command,
        args: server.args ?? [],
        env: mergedEnv,
      });
      return new TracingTransport(inner, traceCtx);
    }

    const rawUrl = server.url?.trim();
    if (!rawUrl) {
      throw new Error('请填写服务端 URL 地址');
    }
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      throw new Error(`服务端地址格式无效：${rawUrl}`);
    }

    const headers = pairsToRecord(server.headers);
    const hasHeaders = Object.keys(headers).length > 0;
    const tracingFetch = createTracingFetch(traceCtx);

    if (server.transport === 'streamable-http') {
      const inner = new StreamableHTTPClientTransport(parsedUrl, {
        requestInit: hasHeaders ? { headers } : undefined,
        fetch: tracingFetch,
      });
      return new TracingTransport(inner, traceCtx);
    }

    // SSE 传输：同时追踪 GET 长连接、event: endpoint 首帧与 POST 消息请求
    const inner = new SSEClientTransport(parsedUrl, {
      requestInit: hasHeaders ? { headers } : undefined,
      fetch: tracingFetch,
    });
    return new TracingTransport(inner, traceCtx);
  }

  private async fetchCapabilities(
    client: Client,
    capabilities?: Record<string, unknown>
  ): Promise<{ tools: McpToolInfo[]; resources: McpResourceInfo[]; prompts: McpPromptInfo[] }> {
    let tools: McpToolInfo[] = [];
    let resources: McpResourceInfo[] = [];
    let prompts: McpPromptInfo[] = [];

    if (!capabilities || 'tools' in capabilities) {
      try {
        const res = await client.listTools();
        tools = (res.tools ?? []).map((t) => ({
          name: t.name,
          title: t.title,
          description: t.description,
          inputSchema: (t.inputSchema ?? { type: 'object', properties: {} }) as Record<string, unknown>,
          annotations: t.annotations as Record<string, unknown> | undefined,
        }));
      } catch (err) {
        this.appendLog('warn', 'connection', `拉取工具列表失败：${formatError(err)}`);
      }
    }

    if (capabilities && 'resources' in capabilities) {
      try {
        const res = await client.listResources();
        resources = (res.resources ?? []).map((r) => ({
          uri: r.uri,
          name: r.name,
          description: r.description,
          mimeType: r.mimeType,
        }));
      } catch (err) {
        this.appendLog('warn', 'connection', `拉取资源列表失败：${formatError(err)}`);
      }
    }

    if (capabilities && 'prompts' in capabilities) {
      try {
        const res = await client.listPrompts();
        prompts = (res.prompts ?? []).map((p) => ({
          name: p.name,
          description: p.description,
          arguments: p.arguments?.map((a) => ({
            name: a.name,
            description: a.description,
            required: a.required,
          })),
        }));
      } catch (err) {
        this.appendLog('warn', 'connection', `拉取提示词列表失败：${formatError(err)}`);
      }
    }

    return { tools, resources, prompts };
  }
}
