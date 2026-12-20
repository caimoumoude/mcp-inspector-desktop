export type McpTransportType = 'sse' | 'streamable-http' | 'stdio';

export interface KeyValuePair {
  key: string;
  value: string;
}

export interface McpServerConfig {
  id: string;
  name: string;
  transport: McpTransportType;
  /** SSE 或 Streamable HTTP 的服务端 URL */
  url?: string;
  /** 自定义请求头（仅 HTTP/SSE 生效） */
  headers?: KeyValuePair[];
  /** STDIO 模式的命令与参数 */
  command?: string;
  args?: string[];
  /** STDIO 模式的额外环境变量 */
  env?: KeyValuePair[];
  /** 可选备注说明 */
  note?: string;
}

export type ModelProviderKind = 'ollama' | 'openai-compatible';

export interface ModelConfig {
  id: string;
  name: string;
  kind: ModelProviderKind;
  /** 模型服务基础 URL，如 http://127.0.0.1:11434/v1 或 http://127.0.0.1:1234/v1 */
  baseUrl: string;
  /** 精确模型名称，如 qwen2.5:7b */
  model: string;
  /** 可选 API Key（本地模型可留空） */
  apiKey?: string;
  /** 可选系统提示词 */
  systemPrompt?: string;
  /** 单次对话最大工具调用轮次 */
  maxSteps?: number;
}

export interface AppConfig {
  servers: McpServerConfig[];
  models: ModelConfig[];
  selectedServerId: string | null;
  selectedModelId: string | null;
}

export interface McpToolInfo {
  name: string;
  title?: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, unknown>;
}

export interface McpResourceInfo {
  uri: string;
  name: string;
  description?: string;
  mimeType?: string;
}

export interface McpPromptArgumentInfo {
  name: string;
  description?: string;
  required?: boolean;
}

export interface McpPromptInfo {
  name: string;
  description?: string;
  arguments?: McpPromptArgumentInfo[];
}

export interface McpConnectionSnapshot {
  serverId: string | null;
  status: 'disconnected' | 'connecting' | 'connected' | 'error';
  serverName?: string;
  serverVersion?: string;
  protocolCapabilities?: Record<string, unknown>;
  tools: McpToolInfo[];
  resources: McpResourceInfo[];
  prompts: McpPromptInfo[];
  errorMessage?: string;
  connectedAt?: string;
}

export interface ToolCallExecutionResult {
  ok: boolean;
  toolName: string;
  arguments: Record<string, unknown>;
  durationMs: number;
  isError: boolean;
  rawResult?: unknown;
  /** 如果 MCP text content 中是 JSON 字符串，自动解析供高亮展示 */
  parsedContent?: unknown[];
  errorMessage?: string;
}

export interface ResourceReadResult {
  ok: boolean;
  uri: string;
  durationMs: number;
  rawResult?: unknown;
  errorMessage?: string;
}

export interface PromptGetResult {
  ok: boolean;
  name: string;
  durationMs: number;
  rawResult?: unknown;
  errorMessage?: string;
}

export interface LogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  category: 'connection' | 'tool' | 'resource' | 'prompt' | 'ai';
  summary: string;
  detail?: unknown;
}

export interface ProtocolTraceHttpInfo {
  method: string;
  url: string;
  status?: number;
  statusText?: string;
  contentType?: string;
  state?: 'pending' | 'open' | 'completed' | 'closed' | 'error';
  durationMs?: number;
  requestHeaders?: Record<string, string>;
  responseHeaders?: Record<string, string>;
  requestBody?: unknown;
  /** 非 JSON-RPC 的短响应体原文（如 SSE 模式 POST 返回的 `Accepted`、错误页文本），超长截断 */
  responseBody?: string;
  errorMessage?: string;
}

export interface ProtocolTraceSseInfo {
  event: string;
  eventId?: string;
  rawData?: string;
  /** 该 SSE 事件块在线路上的原始文本（`event:` / `id:` / `data:` 行），用于原样展示 */
  rawFrame?: string;
}

export interface ProtocolTraceStdioInfo {
  command: string;
  args?: string[];
  pipe: 'stdin' | 'stdout';
}

export interface ProtocolTraceEntry {
  id: string;
  seq: number;
  connectionId: string;
  timestamp: string;
  transport: McpTransportType;
  serverName: string;
  kind: 'jsonrpc' | 'http' | 'sse-event' | 'transport';
  direction: 'outgoing' | 'incoming' | 'transport';
  rpcKind?: 'request' | 'response' | 'notification' | 'error';
  rpcId?: string | number;
  method?: string;
  toolName?: string;
  summary: string;
  durationMs?: number;
  sizeBytes?: number;
  isError?: boolean;
  payload?: unknown;
  http?: ProtocolTraceHttpInfo;
  sse?: ProtocolTraceSseInfo;
  stdio?: ProtocolTraceStdioInfo;
  /** 若该条消息承载于某条长连接（如 SSE GET 流），指向该长连接的 trace id / seq */
  parentTraceId?: string;
  parentTraceSeq?: number;
  parentTraceLabel?: string;
}

export interface AiToolStep {
  id: string;
  toolName: string;
  arguments: Record<string, unknown>;
  rawArgumentsText?: string;
  status: 'running' | 'success' | 'error';
  durationMs?: number;
  rawResult?: unknown;
  parsedContent?: unknown[];
  errorMessage?: string;
}

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  reasoning?: string;
  toolSteps?: AiToolStep[];
  error?: string;
  createdAt: string;
  durationMs?: number;
}

export interface AiRunEvent {
  runId: string;
  type: 'step-start' | 'step-end' | 'assistant-reasoning' | 'done' | 'error';
  step?: AiToolStep;
  content?: string;
  reasoning?: string;
  durationMs?: number;
  error?: string;
}

export interface AiHistoryTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface ModelProbeResult {
  ok: boolean;
  models: string[];
  errorMessage?: string;
}

export interface DesktopApi {
  getConfig: () => Promise<AppConfig>;
  saveConfig: (config: AppConfig) => Promise<AppConfig>;
  getConnectionSnapshot: () => Promise<McpConnectionSnapshot>;
  connectServer: (server: McpServerConfig) => Promise<McpConnectionSnapshot>;
  disconnectServer: () => Promise<McpConnectionSnapshot>;
  refreshCapabilities: () => Promise<McpConnectionSnapshot>;
  callTool: (name: string, args: Record<string, unknown>) => Promise<ToolCallExecutionResult>;
  readResource: (uri: string) => Promise<ResourceReadResult>;
  getPrompt: (name: string, args: Record<string, string>) => Promise<PromptGetResult>;
  getLogs: () => Promise<LogEntry[]>;
  clearLogs: () => Promise<void>;
  getTraces: () => Promise<ProtocolTraceEntry[]>;
  clearTraces: () => Promise<void>;
  probeModels: (modelConfig: Pick<ModelConfig, 'kind' | 'baseUrl' | 'apiKey'>) => Promise<ModelProbeResult>;
  runAiChat: (payload: {
    runId: string;
    model: ModelConfig;
    history: AiHistoryTurn[];
    userMessage: string;
  }) => Promise<{ ok: boolean; content?: string; reasoning?: string; toolSteps: AiToolStep[]; durationMs: number; error?: string }>;
  cancelAiChat: (runId: string) => Promise<void>;
  onConnectionChanged: (listener: (snapshot: McpConnectionSnapshot) => void) => () => void;
  onLogAppended: (listener: (entry: LogEntry) => void) => () => void;
  onTraceAppended: (listener: (entry: ProtocolTraceEntry) => void) => () => void;
  onTraceUpdated: (listener: (entry: ProtocolTraceEntry) => void) => () => void;
  onAiEvent: (listener: (event: AiRunEvent) => void) => () => void;
}
