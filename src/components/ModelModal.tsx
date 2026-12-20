import React, { useState } from 'react';
import { RefreshCw, Trash2, X } from 'lucide-react';
import type { ModelConfig, ModelProviderKind } from '../../shared/types';

interface ModelModalProps {
  models: ModelConfig[];
  selectedModelId: string | null;
  onClose: () => void;
  onSaveModels: (models: ModelConfig[], selectedModelId: string | null) => void;
}

const DEFAULT_SYSTEM_PROMPT =
  '你是一个严谨的 MCP 调试助手。当用户提出需求时，优先调用当前已连接的 MCP 工具获取真实数据，基于工具返回结果如实回答，绝不编造参数、地址或调用结果。';

export const ModelModal: React.FC<ModelModalProps> = ({
  models,
  selectedModelId,
  onClose,
  onSaveModels,
}) => {
  const [list, setList] = useState<ModelConfig[]>(models);
  const [editingId, setEditingId] = useState<string | null>(selectedModelId ?? models[0]?.id ?? null);

  const current = list.find((m) => m.id === editingId) ?? null;

  const [name, setName] = useState(current?.name ?? '');
  const [kind, setKind] = useState<ModelProviderKind>(current?.kind ?? 'ollama');
  const [baseUrl, setBaseUrl] = useState(current?.baseUrl ?? 'http://127.0.0.1:11434/v1');
  const [model, setModel] = useState(current?.model ?? '');
  const [apiKey, setApiKey] = useState(current?.apiKey ?? '');
  const [systemPrompt, setSystemPrompt] = useState(current?.systemPrompt ?? DEFAULT_SYSTEM_PROMPT);
  const [maxSteps, setMaxSteps] = useState(String(current?.maxSteps ?? 8));

  const [probing, setProbing] = useState(false);
  const [probedModels, setProbedModels] = useState<string[]>([]);
  const [probeMessage, setProbeMessage] = useState('');
  const [error, setError] = useState('');

  const loadIntoForm = (item: ModelConfig | null) => {
    setEditingId(item?.id ?? null);
    setName(item?.name ?? '');
    setKind(item?.kind ?? 'ollama');
    setBaseUrl(item?.baseUrl ?? 'http://127.0.0.1:11434/v1');
    setModel(item?.model ?? '');
    setApiKey(item?.apiKey ?? '');
    setSystemPrompt(item?.systemPrompt ?? DEFAULT_SYSTEM_PROMPT);
    setMaxSteps(String(item?.maxSteps ?? 8));
    setProbedModels([]);
    setProbeMessage('');
    setError('');
  };

  const handleProbe = async () => {
    setProbing(true);
    setProbeMessage('');
    setProbedModels([]);
    try {
      const res = await window.mcpDesktop.probeModels({ kind, baseUrl, apiKey });
      if (res.ok) {
        setProbedModels(res.models);
        setProbeMessage(
          res.models.length > 0
            ? `已发现 ${res.models.length} 个可用模型，点击下方标签即可填入`
            : '连接成功，但模型列表为空，请手动输入模型名'
        );
      } else {
        setProbeMessage(`拉取失败：${res.errorMessage ?? '无法连接'}`);
      }
    } catch (err) {
      setProbeMessage(`拉取异常：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setProbing(false);
    }
  };

  const handleSaveCurrent = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('请填写配置名称');
      return;
    }
    if (!baseUrl.trim()) {
      setError('请填写 Base URL');
      return;
    }
    if (!model.trim()) {
      setError('请填写模型名称（Model ID）');
      return;
    }
    const parsedSteps = Number.parseInt(maxSteps, 10);
    const saved: ModelConfig = {
      id: editingId ?? `model-${Date.now()}`,
      name: name.trim(),
      kind,
      baseUrl: baseUrl.trim(),
      model: model.trim(),
      apiKey: apiKey.trim(),
      systemPrompt: systemPrompt.trim(),
      maxSteps: Number.isNaN(parsedSteps) ? 8 : Math.max(1, Math.min(parsedSteps, 20)),
    };

    const nextList = editingId ? list.map((item) => (item.id === editingId ? saved : item)) : [...list, saved];
    setList(nextList);
    onSaveModels(nextList, saved.id);
    onClose();
  };

  const handleDelete = (id: string) => {
    const nextList = list.filter((item) => item.id !== id);
    setList(nextList);
    const nextSelected = nextList[0]?.id ?? null;
    onSaveModels(nextList, nextSelected);
    loadIntoForm(nextList[0] ?? null);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal-panel" style={{ maxWidth: 680 }} onClick={(e) => e.stopPropagation()} onSubmit={handleSaveCurrent}>
        <div className="modal-header">
          <h3 className="modal-title">本地 / 内网模型配置（免登录）</h3>
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {list.map((item) => (
              <div key={item.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <button
                  type="button"
                  className={`btn btn-sm ${editingId === item.id ? 'btn-primary' : ''}`}
                  onClick={() => loadIntoForm(item)}
                >
                  {item.name}
                </button>
                {list.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    onClick={() => handleDelete(item.id)}
                    title="删除此模型配置"
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            ))}
            <button type="button" className="btn btn-sm" onClick={() => loadIntoForm(null)}>
              + 新增模型
            </button>
          </div>

          <div className="field-group">
            <label className="field-label">
              配置名称 <span className="field-required">*</span>
            </label>
            <input
              className="input"
              placeholder="例如：本机 Ollama Qwen2.5 或 内网 vLLM 网关"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.6fr', gap: 10 }}>
            <div className="field-group">
              <label className="field-label">接口类型</label>
              <select
                className="select"
                value={kind}
                onChange={(e) => {
                  const nextKind = e.target.value as ModelProviderKind;
                  setKind(nextKind);
                  if (nextKind === 'ollama' && !baseUrl.trim()) {
                    setBaseUrl('http://127.0.0.1:11434/v1');
                  }
                }}
              >
                <option value="ollama">Ollama（本地）</option>
                <option value="openai-compatible">OpenAI 兼容接口（LM Studio / vLLM / 内网网关）</option>
              </select>
            </div>

            <div className="field-group">
              <label className="field-label">
                Base URL <span className="field-required">*</span>
              </label>
              <input
                className="input mono"
                placeholder="http://127.0.0.1:11434/v1"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
              />
            </div>
          </div>

          <div className="field-group">
            <div className="section-header">
              <label className="field-label">
                模型名称（Model ID） <span className="field-required">*</span>
              </label>
              <button type="button" className="btn btn-sm" onClick={handleProbe} disabled={probing}>
                <RefreshCw size={13} />
                <span>{probing ? '正在探测...' : '拉取可用模型'}</span>
              </button>
            </div>
            <input
              className="input mono"
              placeholder="例如：qwen2.5:7b、qwen3:8b、deepseek-chat"
              value={model}
              onChange={(e) => setModel(e.target.value)}
            />
            {probeMessage && <span className="field-help">{probeMessage}</span>}
            {probedModels.length > 0 && (
              <div className="model-pill-list">
                {probedModels.map((id) => (
                  <button
                    key={id}
                    type="button"
                    className="chip-btn"
                    onClick={() => setModel(id)}
                  >
                    {id}
                  </button>
                ))}
              </div>
            )}
            <span className="field-help">请选用支持工具调用（Tool Calling）的模型，如 Qwen2.5 / Qwen3 / Llama3.1+ / DeepSeek。</span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1.6fr 0.7fr', gap: 10 }}>
            <div className="field-group">
              <label className="field-label">API Key（本地无鉴权可留空）</label>
              <input
                className="input mono"
                type="password"
                placeholder="留空即可，内网网关需要时填写"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label className="field-label">最大工具调用轮次</label>
              <input
                className="input mono"
                type="number"
                min={1}
                max={20}
                value={maxSteps}
                onChange={(e) => setMaxSteps(e.target.value)}
              />
            </div>
          </div>

          <div className="field-group">
            <label className="field-label">系统提示词（System Prompt）</label>
            <textarea
              className="textarea"
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
            />
          </div>

          {error && <div className="form-error">{error}</div>}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="submit" className="btn btn-primary">
            保存并选用此模型
          </button>
        </div>
      </form>
    </div>
  );
};
