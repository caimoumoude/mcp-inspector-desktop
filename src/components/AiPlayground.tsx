import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Plug,
  Send,
  Settings2,
  Square,
  Trash2,
  Wrench,
  XCircle,
} from 'lucide-react';
import type {
  AiChatMessage,
  AiHistoryTurn,
  AiRunEvent,
  AiToolStep,
  McpConnectionSnapshot,
  ModelConfig,
} from '../../shared/types';
import { JsonViewer } from './JsonViewer';

interface AiPlaygroundProps {
  models: ModelConfig[];
  selectedModelId: string | null;
  connection: McpConnectionSnapshot;
  hasSelectedServer: boolean;
  onSelectModel: (id: string) => void;
  onOpenModelModal: () => void;
  onQuickConnect: () => void;
}

const ToolStepItem: React.FC<{ step: AiToolStep }> = ({ step }) => {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="tool-step-card">
      <button type="button" className="tool-step-head" onClick={() => setExpanded((v) => !v)}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <Wrench size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} />
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5, fontWeight: 600 }}>
            {step.toolName}
          </span>
          {step.status === 'running' ? (
            <span className="badge warn">
              <Loader2 size={11} /> 调用中...
            </span>
          ) : step.status === 'success' ? (
            <span className="badge success">
              <CheckCircle2 size={11} /> 成功
            </span>
          ) : (
            <span className="badge danger">
              <XCircle size={11} /> 异常
            </span>
          )}
        </div>
        {step.durationMs !== undefined && (
          <span className="badge tabular">{step.durationMs} ms</span>
        )}
      </button>

      {expanded && (
        <div className="tool-step-body">
          <JsonViewer title="① AI 传入的参数" data={step.arguments} maxHeight={200} />
          {step.errorMessage ? (
            <div className="form-error">{step.errorMessage}</div>
          ) : (
            <JsonViewer
              title={step.parsedContent ? '② MCP 返回内容（已展开内层 JSON）' : '② MCP 原始返回'}
              data={
                step.parsedContent
                  ? step.parsedContent.length === 1
                    ? step.parsedContent[0]
                    : step.parsedContent
                  : step.rawResult
              }
              maxHeight={300}
            />
          )}
        </div>
      )}
    </div>
  );
};

export const AiPlayground: React.FC<AiPlaygroundProps> = ({
  models,
  selectedModelId,
  connection,
  hasSelectedServer,
  onSelectModel,
  onOpenModelModal,
  onQuickConnect,
}) => {
  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const selectedModel = models.find((m) => m.id === selectedModelId) ?? models[0] ?? null;

  useEffect(() => {
    const unsubscribe = window.mcpDesktop.onAiEvent((event: AiRunEvent) => {
      setMessages((prev) =>
        prev.map((msg) => {
          if (msg.id !== event.runId) return msg;
          if (event.type === 'step-start' && event.step) {
            return {
              ...msg,
              toolSteps: [...(msg.toolSteps ?? []), event.step],
            };
          }
          if (event.type === 'step-end' && event.step) {
            const exists = (msg.toolSteps ?? []).some((s) => s.id === event.step!.id);
            return {
              ...msg,
              toolSteps: exists
                ? (msg.toolSteps ?? []).map((s) => (s.id === event.step!.id ? event.step! : s))
                : [...(msg.toolSteps ?? []), event.step],
            };
          }
          if (event.type === 'assistant-reasoning' && event.reasoning) {
            return { ...msg, reasoning: event.reasoning };
          }
          if (event.type === 'done') {
            return {
              ...msg,
              content: event.content ?? '',
              reasoning: event.reasoning ?? msg.reasoning,
              durationMs: event.durationMs,
            };
          }
          if (event.type === 'error') {
            return {
              ...msg,
              error: event.error,
              durationMs: event.durationMs,
            };
          }
          return msg;
        })
      );
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? draft).trim();
    if (!text || activeRunId || !selectedModel) return;

    const history: AiHistoryTurn[] = messages
      .filter((m) => !m.error && m.content.trim().length > 0)
      .map((m) => ({ role: m.role, content: m.content }));

    const userMsg: AiChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: text,
      createdAt: new Date().toISOString(),
    };
    const runId = `run-${Date.now()}`;
    const assistantPlaceholder: AiChatMessage = {
      id: runId,
      role: 'assistant',
      content: '',
      toolSteps: [],
      createdAt: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, userMsg, assistantPlaceholder]);
    setDraft('');
    setActiveRunId(runId);

    try {
      const result = await window.mcpDesktop.runAiChat({
        runId,
        model: selectedModel,
        history,
        userMessage: text,
      });

      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === runId
            ? {
                ...msg,
                content: result.content ?? msg.content,
                reasoning: result.reasoning ?? msg.reasoning,
                toolSteps: result.toolSteps.length > 0 ? result.toolSteps : msg.toolSteps,
                durationMs: result.durationMs,
                error: result.ok ? undefined : result.error,
              }
            : msg
        )
      );
    } catch (err) {
      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === runId
            ? { ...msg, error: err instanceof Error ? err.message : String(err) }
            : msg
        )
      );
    } finally {
      setActiveRunId(null);
    }
  };

  const handleStop = async () => {
    if (!activeRunId) return;
    await window.mcpDesktop.cancelAiChat(activeRunId);
  };

  return (
    <div className="ai-pane">
      <div className="ai-topbar">
        <div className="ai-model-selector">
          <span style={{ fontSize: 12.5, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>本地模型</span>
          <select
            className="select"
            value={selectedModel?.id ?? ''}
            onChange={(e) => onSelectModel(e.target.value)}
            style={{ minWidth: 210 }}
          >
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}（{m.model}）
              </option>
            ))}
          </select>
          <button type="button" className="btn btn-sm" onClick={onOpenModelModal}>
            <Settings2 size={13} />
            <span>管理模型</span>
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {connection.status === 'connected' ? (
            <span className="badge success">已挂载 {connection.tools.length} 个 MCP 工具</span>
          ) : (
            <>
              <span className="badge warn">未连接 MCP（当前仅纯模型对话）</span>
              {hasSelectedServer && (
                <button type="button" className="btn btn-sm btn-primary" onClick={onQuickConnect}>
                  <Plug size={12} />
                  <span>连接 MCP</span>
                </button>
              )}
            </>
          )}
          <button
            type="button"
            className="btn btn-sm"
            disabled={messages.length === 0 || Boolean(activeRunId)}
            onClick={() => setMessages([])}
          >
            <Trash2 size={13} />
            <span>清空对话</span>
          </button>
        </div>
      </div>

      <div className="ai-messages">
        {messages.length === 0 ? (
          <div className="empty-state">
            <h3>免登录本地模型 · MCP AI 试调</h3>
            <p>
              直连您本机的 Ollama 或内网 OpenAI 兼容模型。发送自然语言后，您可以逐条展开查看 AI 决定调用了哪个 MCP
              工具、传入了什么参数、MCP 返回了什么原始 JSON，以及 AI 最终是如何理解的。
            </p>
            <div className="ai-quick-prompts" style={{ justifyContent: 'center', marginTop: 6 }}>
              <button
                type="button"
                className="chip-btn"
                onClick={() => void handleSend('告诉我你现在能调用哪些 MCP 工具，以及分别适合什么场景？')}
              >
                示例：查看当前可用的 MCP 工具清单
              </button>
              <button
                type="button"
                className="chip-btn"
                onClick={() =>
                  void handleSend('请从当前已挂载的 MCP 工具中选一个安全的只读工具试调一次，并总结返回结果。')
                }
              >
                示例：自动选择一个只读工具试调一次
              </button>
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div className={`chat-row ${msg.role}`} key={msg.id}>
              {msg.role === 'user' ? (
                <div className="chat-bubble-user">{msg.content}</div>
              ) : (
                <div className="chat-assistant-wrap">
                  <div className="chat-assistant-meta">
                    <span>{selectedModel?.model ?? '模型'}</span>
                    {msg.id === activeRunId && <span className="badge warn">正在思考与调用工具...</span>}
                    {msg.durationMs !== undefined && <span className="tabular">{msg.durationMs} ms</span>}
                  </div>

                  {msg.reasoning && (
                    <details className="tool-step-card">
                      <summary className="tool-step-head" style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                        查看模型思考过程（reasoning）
                      </summary>
                      <div className="tool-step-body" style={{ whiteSpace: 'pre-wrap', fontSize: 12.5, color: 'var(--text-secondary)' }}>
                        {msg.reasoning}
                      </div>
                    </details>
                  )}

                  {(msg.toolSteps ?? []).map((step) => (
                    <ToolStepItem key={step.id} step={step} />
                  ))}

                  {msg.content && <div className="chat-assistant-body">{msg.content}</div>}

                  {msg.error && <div className="form-error">{msg.error}</div>}
                </div>
              )}
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>

      <div className="ai-composer">
        <div className="ai-composer-inner">
          <div className="ai-composer-row">
            <textarea
              className="textarea"
              style={{ minHeight: 54, maxHeight: 160 }}
              placeholder="输入自然语言测试 AI 如何自主调用当前已连接的 MCP 工具（⌘+Enter 发送）..."
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void handleSend();
                }
              }}
            />
            {activeRunId ? (
              <button type="button" className="btn btn-danger" style={{ height: 38 }} onClick={() => void handleStop()}>
                <Square size={13} />
                <span>停止</span>
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                style={{ height: 38 }}
                disabled={!draft.trim() || !selectedModel}
                onClick={() => void handleSend()}
              >
                <Send size={13} />
                <span>发送</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
