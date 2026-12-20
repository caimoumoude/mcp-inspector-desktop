import React from 'react';
import { Pencil, Plug, Plus, Trash2, Unplug } from 'lucide-react';
import type { McpConnectionSnapshot, McpServerConfig } from '../../shared/types';

interface SidebarProps {
  servers: McpServerConfig[];
  selectedServerId: string | null;
  connection: McpConnectionSnapshot;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onEdit: (server: McpServerConfig) => void;
  onDelete: (id: string) => void;
  onConnect: (server: McpServerConfig) => void;
  onDisconnect: () => void;
}

const TRANSPORT_LABELS: Record<McpServerConfig['transport'], string> = {
  sse: 'SSE',
  'streamable-http': 'HTTP',
  stdio: 'STDIO',
};

export const Sidebar: React.FC<SidebarProps> = ({
  servers,
  selectedServerId,
  connection,
  onSelect,
  onAdd,
  onEdit,
  onDelete,
  onConnect,
  onDisconnect,
}) => {
  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <span className="sidebar-title">MCP 服务列表</span>
        <button type="button" className="btn btn-sm" onClick={onAdd}>
          <Plus size={13} />
          <span>新增</span>
        </button>
      </div>

      <div className="server-list">
        {servers.length === 0 ? (
          <div className="empty-state" style={{ padding: '24px 12px' }}>
            <p>暂无已保存的 MCP 服务器，点击右上角「新增」添加。</p>
          </div>
        ) : (
          servers.map((server) => {
            const isSelected = server.id === selectedServerId;
            const isActiveTarget = connection.serverId === server.id;
            const dotStatus = isActiveTarget ? connection.status : 'disconnected';
            const isConnected = isActiveTarget && connection.status === 'connected';
            const isConnecting = isActiveTarget && connection.status === 'connecting';

            return (
              <div
                key={server.id}
                className={`server-item ${isSelected ? 'selected' : ''}`}
                onClick={() => onSelect(server.id)}
              >
                <div className="server-row-top">
                  <div className="server-name-wrap">
                    <span className={`status-dot ${dotStatus}`} />
                    <span className="server-name" title={server.name}>
                      {server.name}
                    </span>
                  </div>
                  <span className="transport-pill">{TRANSPORT_LABELS[server.transport]}</span>
                </div>

                <div className="server-endpoint" title={server.url || server.command}>
                  {server.transport === 'stdio'
                    ? `${server.command ?? ''} ${(server.args ?? []).join(' ')}`.trim()
                    : server.url}
                </div>

                <div className="server-actions" onClick={(e) => e.stopPropagation()}>
                  {isConnected ? (
                    <button type="button" className="btn btn-sm btn-danger" onClick={onDisconnect}>
                      <Unplug size={12} />
                      <span>断开</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={isConnecting}
                      onClick={() => {
                        onSelect(server.id);
                        onConnect(server);
                      }}
                    >
                      <Plug size={12} />
                      <span>{isConnecting ? '连接中...' : '连接'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    title="编辑配置"
                    onClick={() => onEdit(server)}
                  >
                    <Pencil size={13} />
                  </button>

                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    title="删除配置"
                    onClick={() => onDelete(server.id)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="sidebar-footer">
        <span>本地离线模式 · 免登录</span>
        <span className="tabular">{servers.length} 项</span>
      </div>
    </aside>
  );
};
