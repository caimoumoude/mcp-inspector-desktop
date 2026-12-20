import path from 'node:path';
import { app, BrowserWindow, ipcMain } from 'electron';
import { JsonConfigStore } from './store';
import { McpManager } from './mcp-manager';
import { LocalAiAgent } from './ai-agent';
import type { AiHistoryTurn, AppConfig, McpServerConfig, ModelConfig } from '../shared/types';

let mainWindow: BrowserWindow | null = null;
let configStore: JsonConfigStore;
let mcpManager: McpManager;
let aiAgent: LocalAiAgent;

function sendToWindow(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function createWindow(): void {
  const isMac = process.platform === 'darwin';
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    title: 'MCP 调试器',
    backgroundColor: '#F5F4F0',
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: isMac ? { x: 16, y: 16 } : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../../dist/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpcHandlers(): void {
  ipcMain.handle('config:get', () => configStore.load());
  ipcMain.handle('config:save', (_event, config: AppConfig) => configStore.save(config));

  ipcMain.handle('mcp:snapshot', () => mcpManager.getSnapshot());
  ipcMain.handle('mcp:connect', (_event, server: McpServerConfig) => mcpManager.connect(server));
  ipcMain.handle('mcp:disconnect', () => mcpManager.disconnect());
  ipcMain.handle('mcp:refresh', () => mcpManager.refreshCapabilities());
  ipcMain.handle('mcp:call-tool', (_event, name: string, args: Record<string, unknown>) =>
    mcpManager.callTool(name, args)
  );
  ipcMain.handle('mcp:read-resource', (_event, uri: string) => mcpManager.readResource(uri));
  ipcMain.handle('mcp:get-prompt', (_event, name: string, args: Record<string, string>) =>
    mcpManager.getPrompt(name, args)
  );

  ipcMain.handle('logs:get', () => mcpManager.getLogs());
  ipcMain.handle('logs:clear', () => {
    mcpManager.clearLogs();
  });
  ipcMain.handle('traces:get', () => mcpManager.getTraces());
  ipcMain.handle('traces:clear', () => {
    mcpManager.clearTraces();
  });

  ipcMain.handle('ai:probe-models', (_event, modelConfig: Pick<ModelConfig, 'kind' | 'baseUrl' | 'apiKey'>) =>
    aiAgent.probeModels(modelConfig)
  );
  ipcMain.handle(
    'ai:run-chat',
    (
      _event,
      payload: {
        runId: string;
        model: ModelConfig;
        history: AiHistoryTurn[];
        userMessage: string;
      }
    ) => aiAgent.runChat(payload, (aiEvent) => sendToWindow('ai:event', aiEvent))
  );
  ipcMain.handle('ai:cancel-chat', (_event, runId: string) => {
    aiAgent.cancel(runId);
  });
}

app.setName('MCP 调试器');

app.whenReady().then(() => {
  configStore = new JsonConfigStore(app.getPath('userData'));
  mcpManager = new McpManager({
    onSnapshotChanged: (snapshot) => sendToWindow('mcp:connection-changed', snapshot),
    onLogAdded: (entry) => sendToWindow('logs:appended', entry),
    onTraceAdded: (entry) => sendToWindow('traces:appended', entry),
    onTraceUpdated: (entry) => sendToWindow('traces:updated', entry),
  });
  aiAgent = new LocalAiAgent(mcpManager);

  registerIpcHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', () => {
  if (mcpManager) {
    void mcpManager.disconnect();
  }
});

app.on('window-all-closed', () => {
  if (mcpManager) {
    void mcpManager.disconnect();
  }
  app.quit();
});
