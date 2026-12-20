import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Bot,
  FileText,
  FolderOpen,
  RefreshCw,
  ScrollText,
  Unplug,
  Wrench,
} from 'lucide-react';
import type {
  AppConfig,
  LogEntry,
  McpConnectionSnapshot,
  McpServerConfig,
  ModelConfig,
  ProtocolTraceEntry,
} from '../shared/types';
import { Sidebar } from './components/Sidebar';
import { ToolTester } from './components/ToolTester';
import { ResourcePromptPane } from './components/ResourcePromptPane';
import { LogPane } from './components/LogPane';
import { ProtocolTracePane } from './components/ProtocolTracePane';
import { AiPlayground } from './components/AiPlayground';
import { ServerModal } from './components/ServerModal';
import { ModelModal } from './components/ModelModal';

type ActiveTab = 'tools' | 'ai' | 'resources' | 'prompts' | 'traces' | 'logs';

export const App: React.FC = () => {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [connection, setConnection] = useState<McpConnectionSnapshot>({
    serverId: null,
    status: 'disconnected',
    tools: [],
    resources: [],
    prompts: [],
  });
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [traces, setTraces] = useState<ProtocolTraceEntry[]>([]);
  const [activeTab, setActiveTab] = useState<ActiveTab>('tools');
  const [editingServer, setEditingServer] = useState<McpServerConfig | null | undefined>(undefined);
  const [showModelModal, setShowModelModal] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    let mounted = true;
    void (async () => {
      const [loadedConfig, snapshot, initialLogs, initialTraces] = await Promise.all([
        window.mcpDesktop.getConfig(),
        window.mcpDesktop.getConnectionSnapshot(),
        window.mcpDesktop.getLogs(),
        window.mcpDesktop.getTraces(),
      ]);
      if (!mounted) return;
      setConfig(loadedConfig);
      setConnection(snapshot);
      setLogs(initialLogs);
      setTraces(initialTraces);
    })();

    const offConn = window.mcpDesktop.onConnectionChanged((next) => setConnection(next));
    const offLog = window.mcpDesktop.onLogAppended((entry) =>
      setLogs((prev) => [entry, ...prev].slice(0, 300))
    );
    const offTrace = window.mcpDesktop.onTraceAppended((entry) =>
      setTraces((prev) => [...prev, entry].slice(-500))
    );
    const offTraceUpdated = window.mcpDesktop.onTraceUpdated((updated) =>
      setTraces((prev) => prev.map((item) => (item.id === updated.id ? updated : item)))
    );
    return () => {
      mounted = false;
      offConn();
      offLog();
      offTrace();
      offTraceUpdated();
    };
  }, []);

  if (!config) {
    return (
      <div className="empty-state">
        <p>正在加载本地配置...</p>
      </div>
    );
  }

  const persistConfig = async (next: AppConfig) => {
    setConfig(next);
    await window.mcpDesktop.saveConfig(next);
  };

  const selectedServer =
    config.servers.find((s) => s.id === config.selectedServerId) ?? config.servers[0] ?? null;

  const handleSelectServer = (id: string) => {
    void persistConfig({ ...config, selectedServerId: id });
  };

  const handleSaveServer = (server: McpServerConfig) => {
    const exists = config.servers.some((s) => s.id === server.id);
    const nextServers = exists
      ? config.servers.map((s) => (s.id === server.id ? server : s))
      : [...config.servers, server];
    void persistConfig({
      ...config,
      servers: nextServers,
      selectedServerId: server.id,
    });
    setEditingServer(undefined);
  };

  const handleDeleteServer = (id: string) => {
    if (connection.serverId === id && connection.status === 'connected') {
      void window.mcpDesktop.disconnectServer();
    }
    const nextServers = config.servers.filter((s) => s.id !== id);
    void persistConfig({
      ...config,
      servers: nextServers,
      selectedServerId:
        config.selectedServerId === id ? (nextServers[0]?.id ?? null) : config.selectedServerId,
    });
  };

  const handleConnect = async (server: McpServerConfig) => {
    await window.mcpDesktop.connectServer(server);
  };

  const handleDisconnect = async () => {
    await window.mcpDesktop.disconnectServer();
  };

  const handleRefresh = async () => {
    if (connection.status !== 'connected' || refreshing) return;
    setRefreshing(true);
    try {
      await window.mcpDesktop.refreshCapabilities();
    } finally {
      setRefreshing(false);
    }
  };

  const handleSaveModels = (models: ModelConfig[], selectedModelId: string | null) => {
    void persistConfig({ ...config, models, selectedModelId });
  };

  const handleClearLogs = async () => {
    await window.mcpDesktop.clearLogs();
    setLogs([]);
  };

  const handleClearTraces = async () => {
    await window.mcpDesktop.clearTraces();
    setTraces([]);
  };

  const activeServerConfig = config.servers.find((s) => s.id === connection.serverId) ?? null;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-left">
          <div className="app-brand">
            <span className="brand-mark" aria-hidden="true">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
                <path d="M5 7L12 12M5 17L12 12" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
                <path d="M12 12H19" stroke="#f5b857" strokeWidth="2.4" strokeLinecap="round" />
                <circle cx="5" cy="7" r="2.2" fill="currentColor" />
                <circle cx="5" cy="17" r="2.2" fill="currentColor" />
                <circle cx="12" cy="12" r="2.6" fill="#ffffff" />
                <circle cx="19" cy="12" r="2.4" fill="#f5b857" />
              </svg>
            </span>
            <span>MCP 调试器</span>
          </div>
        </div>

        <nav className="topbar-center">
          <div className="segmented-tabs">
            <button
              type="button"
              className={`tab-btn ${activeTab === 'tools' ? 'active' : ''}`}
              onClick={() => setActiveTab('tools')}
            >
              <Wrench size={13} />
              <span>工具调试</span>
              <span className="tab-count">{connection.tools.length}</span>
            </button>
            <button
              type="button"
              className={`tab-btn ${activeTab === 'ai' ? 'active' : ''}`}
              onClick={() => setActiveTab('ai')}
            >
              <Bot size={13} />
              <span>AI 试调</span>
            </button>
            <button
              type="button"
              className={`tab-btn ${activeTab === 'resources' ? 'active' : ''}`}
              onClick={() => setActiveTab('resources')}
            >
              <FolderOpen size={13} />
              <span>资源</span>
              <span className="tab-count">{connection.resources.length}</span>
            </button>
            <button
              type="button"
              className={`tab-btn ${activeTab === 'prompts' ? 'active' : ''}`}
              onClick={() => setActiveTab('prompts')}
            >
              <FileText size={13} />
              <span>提示词</span>
              <span className="tab-count">{connection.prompts.length}</span>
            </button>
            <button
              type="button"
              className={`tab-btn ${activeTab === 'traces' ? 'active' : ''}`}
              onClick={() => setActiveTab('traces')}
            >
              <ArrowLeftRight size={13} />
              <span>底层报文</span>
              <span className="tab-count">{traces.length}</span>
            </button>
            <button
              type="button"
              className={`tab-btn ${activeTab === 'logs' ? 'active' : ''}`}
              onClick={() => setActiveTab('logs')}
            >
              <ScrollText size={13} />
              <span>日志</span>
              <span className="tab-count">{logs.length}</span>
            </button>
          </div>
        </nav>

        <div className="topbar-right">
          {connection.status === 'connected' && (
            <>
              <button type="button" className="btn btn-sm" onClick={() => void handleRefresh()} disabled={refreshing}>
                <RefreshCw size={12} />
                <span>{refreshing ? '刷新中' : '刷新列表'}</span>
              </button>
              <button type="button" className="btn btn-sm btn-danger" onClick={() => void handleDisconnect()}>
                <Unplug size={12} />
                <span>断开</span>
              </button>
            </>
          )}
        </div>
      </header>

      <div className="app-body">
        <Sidebar
          servers={config.servers}
          selectedServerId={selectedServer?.id ?? null}
          connection={connection}
          onSelect={handleSelectServer}
          onAdd={() => setEditingServer(null)}
          onEdit={(server) => setEditingServer(server)}
          onDelete={handleDeleteServer}
          onConnect={(server) => void handleConnect(server)}
          onDisconnect={() => void handleDisconnect()}
        />

        <main className="workspace">
          {connection.status === 'error' && connection.errorMessage && (
            <div className="connection-banner error">
              <span>连接失败：{connection.errorMessage}</span>
            </div>
          )}

          {connection.status === 'connected' && (
            <div className="connection-banner connected">
              <div className="banner-meta">
                <span className="status-dot connected" />
                <strong>{activeServerConfig?.name ?? '已连接服务'}</strong>
                {connection.serverName && (
                  <span className="badge">
                    {connection.serverName}
                    {connection.serverVersion ? ` v${connection.serverVersion}` : ''}
                  </span>
                )}
              </div>
              <span className="tabular" style={{ fontSize: 12 }}>
                {connection.tools.length} 工具 · {connection.resources.length} 资源 · {connection.prompts.length} 提示词
              </span>
            </div>
          )}

          {activeTab === 'tools' && (
            <ToolTester
              connection={connection}
              hasSelectedServer={Boolean(selectedServer)}
              onQuickConnect={() => {
                if (selectedServer) void handleConnect(selectedServer);
              }}
            />
          )}

          {activeTab === 'ai' && (
            <AiPlayground
              models={config.models}
              selectedModelId={config.selectedModelId}
              connection={connection}
              hasSelectedServer={Boolean(selectedServer)}
              onSelectModel={(id) => void persistConfig({ ...config, selectedModelId: id })}
              onOpenModelModal={() => setShowModelModal(true)}
              onQuickConnect={() => {
                if (selectedServer) void handleConnect(selectedServer);
              }}
            />
          )}

          {activeTab === 'resources' && <ResourcePromptPane mode="resources" connection={connection} />}
          {activeTab === 'prompts' && <ResourcePromptPane mode="prompts" connection={connection} />}
          {activeTab === 'traces' && (
            <ProtocolTracePane traces={traces} onClear={() => void handleClearTraces()} />
          )}
          {activeTab === 'logs' && <LogPane logs={logs} onClear={() => void handleClearLogs()} />}
        </main>
      </div>

      {editingServer !== undefined && (
        <ServerModal
          initial={editingServer}
          onClose={() => setEditingServer(undefined)}
          onSave={handleSaveServer}
        />
      )}

      {showModelModal && (
        <ModelModal
          models={config.models}
          selectedModelId={config.selectedModelId}
          onClose={() => setShowModelModal(false)}
          onSaveModels={handleSaveModels}
        />
      )}
    </div>
  );
};
