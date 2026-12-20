import React, { useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import type { KeyValuePair, McpServerConfig, McpTransportType } from '../../shared/types';

interface ServerModalProps {
  initial?: McpServerConfig | null;
  onClose: () => void;
  onSave: (server: McpServerConfig) => void;
}

export const ServerModal: React.FC<ServerModalProps> = ({ initial, onClose, onSave }) => {
  const [name, setName] = useState(initial?.name ?? '');
  const [transport, setTransport] = useState<McpTransportType>(initial?.transport ?? 'sse');
  const [url, setUrl] = useState(initial?.url ?? '');
  const [headers, setHeaders] = useState<KeyValuePair[]>(initial?.headers ?? []);
  const [command, setCommand] = useState(initial?.command ?? '');
  const [argsText, setArgsText] = useState((initial?.args ?? []).join('\n'));
  const [envPairs, setEnvPairs] = useState<KeyValuePair[]>(initial?.env ?? []);
  const [note, setNote] = useState(initial?.note ?? '');
  const [error, setError] = useState('');

  const updatePair = (
    list: KeyValuePair[],
    setter: React.Dispatch<React.SetStateAction<KeyValuePair[]>>,
    index: number,
    field: 'key' | 'value',
    value: string
  ) => {
    setter(list.map((item, idx) => (idx === index ? { ...item, [field]: value } : item)));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setError('请填写服务器名称');
      return;
    }

    if (transport === 'stdio') {
      if (!command.trim()) {
        setError('STDIO 模式请填写启动命令（例如 npx 或 python3）');
        return;
      }
    } else {
      const cleanUrl = url.trim();
      if (!cleanUrl) {
        setError('请填写服务端 URL 地址');
        return;
      }
      try {
        new URL(cleanUrl);
      } catch {
        setError('URL 格式无效，需包含 http:// 或 https://');
        return;
      }
    }

    const args = argsText
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    onSave({
      id: initial?.id ?? `srv-${Date.now()}`,
      name: cleanName,
      transport,
      url: transport === 'stdio' ? undefined : url.trim(),
      headers: transport === 'stdio' ? undefined : headers.filter((h) => h.key.trim().length > 0),
      command: transport === 'stdio' ? command.trim() : undefined,
      args: transport === 'stdio' ? args : undefined,
      env: transport === 'stdio' ? envPairs.filter((p) => p.key.trim().length > 0) : undefined,
      note: note.trim() || undefined,
    });
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal-panel" onClick={(e) => e.stopPropagation()} onSubmit={handleSubmit}>
        <div className="modal-header">
          <h3 className="modal-title">{initial ? '编辑 MCP 服务器' : '新增 MCP 服务器'}</h3>
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div className="field-group">
            <label className="field-label">
              服务器名称 <span className="field-required">*</span>
            </label>
            <input
              className="input"
              placeholder="例如：本地测试 MCP 服务"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
          </div>

          <div className="field-group">
            <label className="field-label">传输协议</label>
            <select
              className="select"
              value={transport}
              onChange={(e) => setTransport(e.target.value as McpTransportType)}
            >
              <option value="sse">SSE（HTTP + Server-Sent Events）</option>
              <option value="streamable-http">Streamable HTTP（新版 MCP 单端点协议）</option>
              <option value="stdio">STDIO（启动本地命令行子进程）</option>
            </select>
          </div>

          {transport !== 'stdio' ? (
            <>
              <div className="field-group">
                <label className="field-label">
                  服务端 URL <span className="field-required">*</span>
                </label>
                <input
                  className="input mono"
                  placeholder={
                    transport === 'sse' ? 'http://127.0.0.1:3000/sse' : 'http://127.0.0.1:3000/mcp'
                  }
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                />
                <span className="field-help">所有连接在桌面端主进程发起，不受浏览器跨域限制。</span>
              </div>

              <div className="field-group">
                <div className="section-header">
                  <label className="field-label">自定义请求头（可选）</label>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setHeaders([...headers, { key: '', value: '' }])}
                  >
                    <Plus size={13} /> 添加请求头
                  </button>
                </div>
                {headers.length > 0 && (
                  <div className="kv-list">
                    {headers.map((pair, idx) => (
                      <div className="kv-row" key={idx}>
                        <input
                          className="input mono"
                          placeholder="Header 名称"
                          value={pair.key}
                          onChange={(e) => updatePair(headers, setHeaders, idx, 'key', e.target.value)}
                        />
                        <input
                          className="input mono"
                          placeholder="Header 值"
                          value={pair.value}
                          onChange={(e) => updatePair(headers, setHeaders, idx, 'value', e.target.value)}
                        />
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon"
                          onClick={() => setHeaders(headers.filter((_, i) => i !== idx))}
                          aria-label="删除请求头"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="field-group">
                <label className="field-label">
                  启动命令 <span className="field-required">*</span>
                </label>
                <input
                  className="input mono"
                  placeholder="例如：node 或 python3 或 uvx"
                  value={command}
                  onChange={(e) => setCommand(e.target.value)}
                />
              </div>

              <div className="field-group">
                <label className="field-label">命令参数（每行一个参数）</label>
                <textarea
                  className="textarea mono"
                  placeholder={'/path/to/server.js\n--port\n3000'}
                  value={argsText}
                  onChange={(e) => setArgsText(e.target.value)}
                />
              </div>

              <div className="field-group">
                <div className="section-header">
                  <label className="field-label">环境变量（可选）</label>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setEnvPairs([...envPairs, { key: '', value: '' }])}
                  >
                    <Plus size={13} /> 添加变量
                  </button>
                </div>
                {envPairs.length > 0 && (
                  <div className="kv-list">
                    {envPairs.map((pair, idx) => (
                      <div className="kv-row" key={idx}>
                        <input
                          className="input mono"
                          placeholder="变量名"
                          value={pair.key}
                          onChange={(e) => updatePair(envPairs, setEnvPairs, idx, 'key', e.target.value)}
                        />
                        <input
                          className="input mono"
                          placeholder="变量值"
                          value={pair.value}
                          onChange={(e) => updatePair(envPairs, setEnvPairs, idx, 'value', e.target.value)}
                        />
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon"
                          onClick={() => setEnvPairs(envPairs.filter((_, i) => i !== idx))}
                          aria-label="删除环境变量"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          <div className="field-group">
            <label className="field-label">备注说明（可选）</label>
            <input
              className="input"
              placeholder="例如：测试服 / 生产只读镜像"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>

          {error && <div className="form-error">{error}</div>}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="submit" className="btn btn-primary">
            保存配置
          </button>
        </div>
      </form>
    </div>
  );
};
