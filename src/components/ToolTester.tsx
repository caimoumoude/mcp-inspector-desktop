import React, { useEffect, useMemo, useState } from 'react';
import { Code2, FormInput, Play, Plug } from 'lucide-react';
import type { McpConnectionSnapshot, McpToolInfo, ToolCallExecutionResult } from '../../shared/types';
import {
  buildArgumentsFromForm,
  createInitialFormValues,
  extractSchemaFields,
} from '../utils/schema-form';
import { JsonViewer } from './JsonViewer';

interface ToolTesterProps {
  connection: McpConnectionSnapshot;
  onQuickConnect: () => void;
  hasSelectedServer: boolean;
}

export const ToolTester: React.FC<ToolTesterProps> = ({
  connection,
  onQuickConnect,
  hasSelectedServer,
}) => {
  const [keyword, setKeyword] = useState('');
  const [selectedToolName, setSelectedToolName] = useState<string | null>(null);
  const [inputMode, setInputMode] = useState<'form' | 'json'>('form');
  const [formValues, setFormValues] = useState<Record<string, string | boolean>>({});
  const [rawJsonInput, setRawJsonInput] = useState('{}');
  const [validationError, setValidationError] = useState('');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<ToolCallExecutionResult | null>(null);
  const [resultView, setResultView] = useState<'parsed' | 'raw'>('parsed');

  const filteredTools = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    if (!q) return connection.tools;
    return connection.tools.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        (t.description ?? '').toLowerCase().includes(q) ||
        (t.title ?? '').toLowerCase().includes(q)
    );
  }, [connection.tools, keyword]);

  const selectedTool: McpToolInfo | null = useMemo(() => {
    if (connection.tools.length === 0) return null;
    return connection.tools.find((t) => t.name === selectedToolName) ?? connection.tools[0];
  }, [connection.tools, selectedToolName]);

  const schemaFields = useMemo(
    () => extractSchemaFields(selectedTool?.inputSchema),
    [selectedTool]
  );

  useEffect(() => {
    if (!selectedTool) return;
    setSelectedToolName(selectedTool.name);
    const defaults = createInitialFormValues(extractSchemaFields(selectedTool.inputSchema));
    setFormValues(defaults);
    setRawJsonInput(JSON.stringify({}, null, 2));
    setValidationError('');
    setResult(null);
  }, [selectedTool?.name, connection.connectedAt]);

  const handleModeSwitch = (nextMode: 'form' | 'json') => {
    if (nextMode === inputMode) return;
    setValidationError('');
    if (nextMode === 'json') {
      const built = buildArgumentsFromForm(schemaFields, formValues);
      if (built.ok) {
        setRawJsonInput(JSON.stringify(built.args, null, 2));
      }
    }
    setInputMode(nextMode);
  };

  const handleExecute = async () => {
    if (!selectedTool || running) return;
    setValidationError('');

    let argsToSend: Record<string, unknown>;
    if (inputMode === 'json') {
      try {
        const parsed = rawJsonInput.trim() ? JSON.parse(rawJsonInput) : {};
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          setValidationError('原始 JSON 参数必须是一个对象（例如 {"key": "value"}）');
          return;
        }
        argsToSend = parsed as Record<string, unknown>;
      } catch (err) {
        setValidationError(`JSON 解析失败：${err instanceof Error ? err.message : String(err)}`);
        return;
      }
    } else {
      const built = buildArgumentsFromForm(schemaFields, formValues);
      if (!built.ok) {
        setValidationError(built.error);
        return;
      }
      argsToSend = built.args;
    }

    setRunning(true);
    try {
      const res = await window.mcpDesktop.callTool(selectedTool.name, argsToSend);
      setResult(res);
      setResultView(res.parsedContent ? 'parsed' : 'raw');
    } finally {
      setRunning(false);
    }
  };

  if (connection.status !== 'connected') {
    return (
      <div className="empty-state">
        <h3>尚未连接 MCP 服务器</h3>
        <p>请先在左侧选择一个 MCP 服务并点击「连接」，连接后会自动列出所有可调用工具并生成参数表单。</p>
        {hasSelectedServer && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={connection.status === 'connecting'}
            onClick={onQuickConnect}
          >
            <Plug size={14} />
            <span>{connection.status === 'connecting' ? '正在连接...' : '连接当前选中的 MCP 服务'}</span>
          </button>
        )}
      </div>
    );
  }

  if (connection.tools.length === 0) {
    return (
      <div className="empty-state">
        <h3>当前 MCP 服务未发布任何工具</h3>
        <p>已成功连接服务端，但 `tools/list` 返回为空。您可以点击顶部「刷新」重试，或切换查看「资源」「提示词」。</p>
      </div>
    );
  }

  return (
    <div className="split-pane">
      <div className="list-column">
        <div className="list-search">
          <input
            className="input"
            placeholder={`筛选工具（共 ${connection.tools.length} 个）...`}
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
        </div>
        <div className="list-items">
          {filteredTools.map((tool) => {
            const isReadOnly = Boolean(tool.annotations?.readOnlyHint);
            return (
              <button
                key={tool.name}
                type="button"
                className={`list-item ${selectedTool?.name === tool.name ? 'active' : ''}`}
                onClick={() => setSelectedToolName(tool.name)}
              >
                <div className="list-item-title">
                  <span>{tool.name}</span>
                  {isReadOnly && <span className="badge accent">只读</span>}
                </div>
                {tool.description && <div className="list-item-desc">{tool.description}</div>}
              </button>
            );
          })}
        </div>
      </div>

      {selectedTool && (
        <div
          className="detail-column"
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              void handleExecute();
            }
          }}
        >
          <div className="detail-header">
            <div>
              <h2 className="detail-title">{selectedTool.name}</h2>
              {selectedTool.description && <p className="detail-subtitle">{selectedTool.description}</p>}
            </div>
            <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
              {Boolean(selectedTool.annotations?.readOnlyHint) && <span className="badge accent">只读工具</span>}
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleExecute()}
                disabled={running}
              >
                <Play size={13} />
                <span>{running ? '执行中...' : '执行工具 (⌘↵)'}</span>
              </button>
            </div>
          </div>

          <div className="section-block">
            <div className="section-header">
              <h3 className="section-heading">调用参数</h3>
              <div className="segmented-tabs">
                <button
                  type="button"
                  className={`tab-btn ${inputMode === 'form' ? 'active' : ''}`}
                  onClick={() => handleModeSwitch('form')}
                >
                  <FormInput size={13} />
                  <span>表单模式</span>
                </button>
                <button
                  type="button"
                  className={`tab-btn ${inputMode === 'json' ? 'active' : ''}`}
                  onClick={() => handleModeSwitch('json')}
                >
                  <Code2 size={13} />
                  <span>原始 JSON</span>
                </button>
              </div>
            </div>

            {inputMode === 'form' ? (
              schemaFields.length === 0 ? (
                <div className="field-help">此工具无需填写参数，直接点击「执行工具」即可调用。</div>
              ) : (
                <div className="form-grid">
                  {schemaFields.map((field) => (
                    <div className="field-group" key={field.name}>
                      <label className="field-label">
                        <span className="mono">{field.name}</span>
                        {field.required && <span className="field-required">*</span>}
                        <span className="field-type">{field.type}</span>
                        {field.minimum !== undefined || field.maximum !== undefined ? (
                          <span className="field-type">
                            ({field.minimum ?? '-∞'} ~ {field.maximum ?? '+∞'})
                          </span>
                        ) : null}
                      </label>

                      {field.type === 'boolean' ? (
                        <label className="checkbox-row">
                          <input
                            type="checkbox"
                            checked={Boolean(formValues[field.name])}
                            onChange={(e) =>
                              setFormValues((prev) => ({ ...prev, [field.name]: e.target.checked }))
                            }
                          />
                          <span>启用（true）</span>
                        </label>
                      ) : field.enumValues ? (
                        <select
                          className="select"
                          value={String(formValues[field.name] ?? '')}
                          onChange={(e) =>
                            setFormValues((prev) => ({ ...prev, [field.name]: e.target.value }))
                          }
                        >
                          {!field.required && <option value="">（不传此参数）</option>}
                          {field.enumValues.map((val) => (
                            <option key={String(val)} value={String(val)}>
                              {String(val)}
                            </option>
                          ))}
                        </select>
                      ) : field.type === 'object' || field.type === 'array' ? (
                        <textarea
                          className="textarea mono"
                          placeholder={field.type === 'array' ? '["item1", "item2"]' : '{"key": "value"}'}
                          value={String(formValues[field.name] ?? '')}
                          onChange={(e) =>
                            setFormValues((prev) => ({ ...prev, [field.name]: e.target.value }))
                          }
                        />
                      ) : (
                        <input
                          className={`input ${field.type === 'integer' || field.type === 'number' ? 'mono' : ''}`}
                          type={field.type === 'integer' || field.type === 'number' ? 'number' : 'text'}
                          placeholder={
                            field.defaultValue !== undefined
                              ? `默认值：${String(field.defaultValue)}`
                              : field.required
                              ? `请输入 ${field.name}`
                              : `可选参数 ${field.name}`
                          }
                          value={String(formValues[field.name] ?? '')}
                          onChange={(e) =>
                            setFormValues((prev) => ({ ...prev, [field.name]: e.target.value }))
                          }
                        />
                      )}

                      {field.description && <span className="field-help">{field.description}</span>}
                    </div>
                  ))}
                </div>
              )
            ) : (
              <textarea
                className="textarea mono"
                style={{ minHeight: 150 }}
                value={rawJsonInput}
                onChange={(e) => setRawJsonInput(e.target.value)}
                placeholder='{"query": "示例", "limit": 5}'
              />
            )}

            {validationError && <div className="form-error">{validationError}</div>}
          </div>

          <div className="section-block">
            <div className="section-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <h3 className="section-heading">返回结果</h3>
                {result && (
                  <>
                    <span className={`badge ${result.ok && !result.isError ? 'success' : 'danger'}`}>
                      {result.ok && !result.isError
                        ? '调用成功'
                        : result.ok
                        ? '工具返回错误 (isError=true)'
                        : '调用失败'}
                    </span>
                    <span className="badge tabular">{result.durationMs} ms</span>
                  </>
                )}
              </div>

              {result && result.parsedContent && (
                <div className="segmented-tabs">
                  <button
                    type="button"
                    className={`tab-btn ${resultView === 'parsed' ? 'active' : ''}`}
                    onClick={() => setResultView('parsed')}
                  >
                    解析后的 JSON
                  </button>
                  <button
                    type="button"
                    className={`tab-btn ${resultView === 'raw' ? 'active' : ''}`}
                    onClick={() => setResultView('raw')}
                  >
                    原始 MCP 响应
                  </button>
                </div>
              )}
            </div>

            {!result ? (
              <div className="field-help">点击「执行工具」后，这里会展示 MCP 服务端返回的原始及解析后 JSON。</div>
            ) : result.errorMessage ? (
              <div className="form-error">{result.errorMessage}</div>
            ) : (
              <JsonViewer
                title={
                  resultView === 'parsed' && result.parsedContent
                    ? '业务返回内容（已自动展开 content[].text 内的 JSON 字符串）'
                    : '原始 MCP CallToolResult'
                }
                data={
                  resultView === 'parsed' && result.parsedContent
                    ? result.parsedContent.length === 1
                      ? result.parsedContent[0]
                      : result.parsedContent
                    : result.rawResult
                }
              />
            )}
          </div>

          <details>
            <summary style={{ cursor: 'pointer', fontSize: 12.5, color: 'var(--text-secondary)' }}>
              查看工具完整 inputSchema 定义
            </summary>
            <div style={{ marginTop: 8 }}>
              <JsonViewer title="inputSchema" data={selectedTool.inputSchema} maxHeight={260} />
            </div>
          </details>
        </div>
      )}
    </div>
  );
};
