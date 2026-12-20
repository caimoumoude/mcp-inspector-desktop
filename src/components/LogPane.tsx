import React, { useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { LogEntry } from '../../shared/types';
import { JsonViewer } from './JsonViewer';

interface LogPaneProps {
  logs: LogEntry[];
  onClear: () => void;
}

const CATEGORY_LABELS: Record<LogEntry['category'], string> = {
  connection: '连接',
  tool: '工具',
  resource: '资源',
  prompt: '提示词',
  ai: 'AI 试调',
};

export const LogPane: React.FC<LogPaneProps> = ({ logs, onClear }) => {
  const [filterCategory, setFilterCategory] = useState<'all' | LogEntry['category']>('all');

  const visibleLogs = useMemo(() => {
    if (filterCategory === 'all') return logs;
    return logs.filter((item) => item.category === filterCategory);
  }, [logs, filterCategory]);

  const formatTime = (iso: string) => {
    const d = new Date(iso);
    return d.toLocaleTimeString('zh-CN', { hour12: false });
  };

  return (
    <div className="log-pane">
      <div className="log-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {(['all', 'connection', 'tool', 'ai', 'resource', 'prompt'] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              className={`btn btn-sm ${filterCategory === cat ? 'btn-primary' : ''}`}
              onClick={() => setFilterCategory(cat)}
            >
              {cat === 'all' ? '全部' : CATEGORY_LABELS[cat]}
            </button>
          ))}
        </div>

        <button type="button" className="btn btn-sm" onClick={onClear} disabled={logs.length === 0}>
          <Trash2 size={13} />
          <span>清空日志</span>
        </button>
      </div>

      {visibleLogs.length === 0 ? (
        <div className="empty-state">
          <h3>暂无通信日志</h3>
          <p>连接服务器、调用工具或进行 AI 试调后，所有请求、响应与耗时都会记录在此处。</p>
        </div>
      ) : (
        <div className="log-list">
          {visibleLogs.map((entry) => (
            <div className="log-entry" key={entry.id}>
              <div className="log-entry-head">
                <span className="log-time">{formatTime(entry.timestamp)}</span>
                <span
                  className={`badge ${
                    entry.level === 'error' ? 'danger' : entry.level === 'warn' ? 'warn' : 'accent'
                  }`}
                >
                  {CATEGORY_LABELS[entry.category]}
                </span>
                <span className="log-summary">{entry.summary}</span>
              </div>

              {entry.detail !== undefined && (
                <details className="log-detail">
                  <summary style={{ cursor: 'pointer', fontSize: 12, color: 'var(--text-secondary)' }}>
                    查看载荷详情
                  </summary>
                  <div style={{ marginTop: 6 }}>
                    <JsonViewer title="详情 JSON" data={entry.detail} maxHeight={260} />
                  </div>
                </details>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
