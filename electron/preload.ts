import { contextBridge, ipcRenderer } from 'electron';
import type {
  AiHistoryTurn,
  AiRunEvent,
  AppConfig,
  DesktopApi,
  LogEntry,
  McpConnectionSnapshot,
  McpServerConfig,
  ModelConfig,
  ProtocolTraceEntry,
} from '../shared/types';

const api: DesktopApi = {
  getConfig: () => ipcRenderer.invoke('config:get'),
  saveConfig: (config: AppConfig) => ipcRenderer.invoke('config:save', config),
  getConnectionSnapshot: () => ipcRenderer.invoke('mcp:snapshot'),
  connectServer: (server: McpServerConfig) => ipcRenderer.invoke('mcp:connect', server),
  disconnectServer: () => ipcRenderer.invoke('mcp:disconnect'),
  refreshCapabilities: () => ipcRenderer.invoke('mcp:refresh'),
  callTool: (name: string, args: Record<string, unknown>) => ipcRenderer.invoke('mcp:call-tool', name, args),
  readResource: (uri: string) => ipcRenderer.invoke('mcp:read-resource', uri),
  getPrompt: (name: string, args: Record<string, string>) => ipcRenderer.invoke('mcp:get-prompt', name, args),
  getLogs: () => ipcRenderer.invoke('logs:get'),
  clearLogs: () => ipcRenderer.invoke('logs:clear'),
  getTraces: () => ipcRenderer.invoke('traces:get'),
  clearTraces: () => ipcRenderer.invoke('traces:clear'),
  probeModels: (modelConfig: Pick<ModelConfig, 'kind' | 'baseUrl' | 'apiKey'>) =>
    ipcRenderer.invoke('ai:probe-models', modelConfig),
  runAiChat: (payload: {
    runId: string;
    model: ModelConfig;
    history: AiHistoryTurn[];
    userMessage: string;
  }) => ipcRenderer.invoke('ai:run-chat', payload),
  cancelAiChat: (runId: string) => ipcRenderer.invoke('ai:cancel-chat', runId),
  onConnectionChanged: (listener: (snapshot: McpConnectionSnapshot) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, snapshot: McpConnectionSnapshot) => listener(snapshot);
    ipcRenderer.on('mcp:connection-changed', wrapped);
    return () => ipcRenderer.removeListener('mcp:connection-changed', wrapped);
  },
  onLogAppended: (listener: (entry: LogEntry) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, entry: LogEntry) => listener(entry);
    ipcRenderer.on('logs:appended', wrapped);
    return () => ipcRenderer.removeListener('logs:appended', wrapped);
  },
  onTraceAppended: (listener: (entry: ProtocolTraceEntry) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, entry: ProtocolTraceEntry) => listener(entry);
    ipcRenderer.on('traces:appended', wrapped);
    return () => ipcRenderer.removeListener('traces:appended', wrapped);
  },
  onTraceUpdated: (listener: (entry: ProtocolTraceEntry) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, entry: ProtocolTraceEntry) => listener(entry);
    ipcRenderer.on('traces:updated', wrapped);
    return () => ipcRenderer.removeListener('traces:updated', wrapped);
  },
  onAiEvent: (listener: (event: AiRunEvent) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, aiEvent: AiRunEvent) => listener(aiEvent);
    ipcRenderer.on('ai:event', wrapped);
    return () => ipcRenderer.removeListener('ai:event', wrapped);
  },
};

contextBridge.exposeInMainWorld('mcpDesktop', api);
