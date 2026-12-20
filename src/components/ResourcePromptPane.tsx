import React, { useState } from 'react';
import { Play } from 'lucide-react';
import type {
  McpConnectionSnapshot,
  PromptGetResult,
  ResourceReadResult,
} from '../../shared/types';
import { JsonViewer } from './JsonViewer';

interface ResourcePromptPaneProps {
  mode: 'resources' | 'prompts';
  connection: McpConnectionSnapshot;
}

export const ResourcePromptPane: React.FC<ResourcePromptPaneProps> = ({ mode, connection }) => {
  const [selectedUri, setSelectedUri] = useState<string | null>(null);
  const [resourceResult, setResourceResult] = useState<ResourceReadResult | null>(null);
  const [selectedPromptName, setSelectedPromptName] = useState<string | null>(null);
  const [promptArgs, setPromptArgs] = useState<Record<string, string>>({});
  const [promptResult, setPromptResult] = useState<PromptGetResult | null>(null);
  const [loading, setLoading] = useState(false);

  if (connection.status !== 'connected') {
    return (
      <div className="empty-state">
        <h3>尚未连接 MCP 服务器</h3>
        <p>连接 MCP 服务器后可查看其提供的{mode === 'resources' ? '资源（Resources）' : '提示词（Prompts）'}。</p>
      </div>
    );
  }

  if (mode === 'resources') {
    if (connection.resources.length === 0) {
      return (
        <div className="empty-state">
          <h3>当前 MCP 服务未暴露资源（Resources）</h3>
          <p>部分 MCP 服务仅提供工具（Tools），不暴露静态资源。</p>
        </div>
      );
    }

    const active = connection.resources.find((r) => r.uri === selectedUri) ?? connection.resources[0];

    const handleRead = async () => {
      if (!active) return;
      setLoading(true);
      try {
        setResourceResult(await window.mcpDesktop.readResource(active.uri));
      } finally {
        setLoading(false);
      }
    };

    return (
      <div className="split-pane">
        <div className="list-column">
          <div className="list-items">
            {connection.resources.map((res) => (
              <button
                key={res.uri}
                type="button"
                className={`list-item ${active.uri === res.uri ? 'active' : ''}`}
                onClick={() => {
                  setSelectedUri(res.uri);
                  setResourceResult(null);
                }}
              >
                <div className="list-item-title">{res.name}</div>
                <div className="list-item-desc">{res.uri}</div>
              </button>
            ))}
          </div>
        </div>

        <div className="detail-column">
          <div className="detail-header">
            <div>
              <h2 className="detail-title">{active.name}</h2>
              <p className="detail-subtitle">
                {active.uri}
                {active.mimeType ? ` · ${active.mimeType}` : ''}
              </p>
              {active.description && <p className="detail-subtitle">{active.description}</p>}
            </div>
            <button type="button" className="btn btn-primary" disabled={loading} onClick={() => void handleRead()}>
              <Play size={13} />
              <span>{loading ? '读取中...' : '读取资源'}</span>
            </button>
          </div>

          {resourceResult &&
            (resourceResult.errorMessage ? (
              <div className="form-error">{resourceResult.errorMessage}</div>
            ) : (
              <JsonViewer
                title={`资源返回（${resourceResult.durationMs} ms）`}
                data={resourceResult.rawResult}
              />
            ))}
        </div>
      </div>
    );
  }

  if (connection.prompts.length === 0) {
    return (
      <div className="empty-state">
        <h3>当前 MCP 服务未暴露提示词（Prompts）</h3>
        <p>该服务端未声明 Prompt 模板能力，可直接切换到「工具调试」或「AI 试调」。</p>
      </div>
    );
  }

  const activePrompt = connection.prompts.find((p) => p.name === selectedPromptName) ?? connection.prompts[0];

  const handleGetPrompt = async () => {
    setLoading(true);
    try {
      setPromptResult(await window.mcpDesktop.getPrompt(activePrompt.name, promptArgs));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="split-pane">
      <div className="list-column">
        <div className="list-items">
          {connection.prompts.map((prompt) => (
            <button
              key={prompt.name}
              type="button"
              className={`list-item ${activePrompt.name === prompt.name ? 'active' : ''}`}
              onClick={() => {
                setSelectedPromptName(prompt.name);
                setPromptArgs({});
                setPromptResult(null);
              }}
            >
              <div className="list-item-title">{prompt.name}</div>
              {prompt.description && <div className="list-item-desc">{prompt.description}</div>}
            </button>
          ))}
        </div>
      </div>

      <div className="detail-column">
        <div className="detail-header">
          <div>
            <h2 className="detail-title">{activePrompt.name}</h2>
            {activePrompt.description && <p className="detail-subtitle">{activePrompt.description}</p>}
          </div>
          <button type="button" className="btn btn-primary" disabled={loading} onClick={() => void handleGetPrompt()}>
            <Play size={13} />
            <span>{loading ? '获取中...' : '获取提示词'}</span>
          </button>
        </div>

        {(activePrompt.arguments ?? []).length > 0 && (
          <div className="form-grid">
            {(activePrompt.arguments ?? []).map((arg) => (
              <div className="field-group" key={arg.name}>
                <label className="field-label">
                  <span className="mono">{arg.name}</span>
                  {arg.required && <span className="field-required">*</span>}
                </label>
                <input
                  className="input"
                  value={promptArgs[arg.name] ?? ''}
                  onChange={(e) => setPromptArgs((prev) => ({ ...prev, [arg.name]: e.target.value }))}
                  placeholder={arg.description ?? `输入 ${arg.name}`}
                />
              </div>
            ))}
          </div>
        )}

        {promptResult &&
          (promptResult.errorMessage ? (
            <div className="form-error">{promptResult.errorMessage}</div>
          ) : (
            <JsonViewer
              title={`提示词返回（${promptResult.durationMs} ms）`}
              data={promptResult.rawResult}
            />
          ))}
      </div>
    </div>
  );
};
