import crypto from 'node:crypto';
import type {
  AiHistoryTurn,
  AiRunEvent,
  AiToolStep,
  McpToolInfo,
  ModelConfig,
  ModelProbeResult,
} from '../shared/types';
import { formatError, McpManager } from './mcp-manager';

interface OpenAiToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

interface OpenAiMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  reasoning_content?: string;
  tool_calls?: OpenAiToolCall[];
  tool_call_id?: string;
  name?: string;
}

interface OpenAiChatResponse {
  choices?: Array<{
    message?: {
      role?: string;
      content?: string | null;
      reasoning_content?: string;
      reasoning?: string;
      tool_calls?: OpenAiToolCall[];
    };
    finish_reason?: string;
  }>;
  error?: {
    message?: string;
  };
}

export function resolveChatCompletionsUrl(baseUrl: string, kind: ModelConfig['kind']): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (!clean) {
    throw new Error('请填写模型服务的 Base URL');
  }
  if (/\/chat\/completions$/i.test(clean)) {
    return clean;
  }
  if (kind === 'ollama' && !/\/v1$/i.test(clean)) {
    return `${clean}/v1/chat/completions`;
  }
  return `${clean}/chat/completions`;
}

export function resolveModelsListUrls(baseUrl: string, kind: ModelConfig['kind']): string[] {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (!clean) return [];
  const stripped = clean.replace(/\/chat\/completions$/i, '');
  const urls: string[] = [];
  if (kind === 'ollama') {
    const root = stripped.replace(/\/v1$/i, '');
    urls.push(`${root}/v1/models`, `${root}/api/tags`);
  } else {
    urls.push(`${stripped}/models`);
  }
  return Array.from(new Set(urls));
}

export function mcpToolsToOpenAiTools(tools: McpToolInfo[]) {
  return tools.map((tool) => ({
    type: 'function' as const,
    function: {
      name: tool.name,
      description: tool.description || tool.title || tool.name,
      parameters:
        tool.inputSchema && typeof tool.inputSchema === 'object'
          ? tool.inputSchema
          : { type: 'object', properties: {} },
    },
  }));
}

function serializeToolResultForModel(rawResult: unknown, errorMessage?: string): string {
  if (errorMessage) {
    return JSON.stringify({ ok: false, error: errorMessage });
  }
  if (rawResult && typeof rawResult === 'object') {
    const content = (rawResult as { content?: unknown }).content;
    if (Array.isArray(content)) {
      const texts = content
        .filter((item): item is { type: string; text: string } =>
          Boolean(item && typeof item === 'object' && (item as { type?: unknown }).type === 'text' && typeof (item as { text?: unknown }).text === 'string')
        )
        .map((item) => item.text);
      if (texts.length === 1) {
        return texts[0];
      }
      if (texts.length > 1) {
        return texts.join('\n');
      }
    }
  }
  return JSON.stringify(rawResult ?? {});
}

export class LocalAiAgent {
  private readonly activeControllers = new Map<string, AbortController>();

  constructor(private readonly mcpManager: McpManager) {}

  async probeModels(config: Pick<ModelConfig, 'kind' | 'baseUrl' | 'apiKey'>): Promise<ModelProbeResult> {
    const urls = resolveModelsListUrls(config.baseUrl, config.kind);
    if (urls.length === 0) {
      return { ok: false, models: [], errorMessage: '请先填写 Base URL' };
    }
    const headers: Record<string, string> = {};
    if (config.apiKey?.trim()) {
      headers.Authorization = `Bearer ${config.apiKey.trim()}`;
    }

    let lastError = '无法连接模型服务';
    for (const url of urls) {
      try {
        const res = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
        if (!res.ok) {
          lastError = `HTTP ${res.status} (${url})`;
          continue;
        }
        const json = (await res.json()) as {
          data?: Array<{ id?: string }>;
          models?: Array<{ name?: string; model?: string }>;
        };
        if (Array.isArray(json.data)) {
          const models = json.data
            .map((item) => item.id)
            .filter((id): id is string => typeof id === 'string' && id.length > 0);
          return { ok: true, models };
        }
        if (Array.isArray(json.models)) {
          const models = json.models
            .map((item) => item.name || item.model)
            .filter((name): name is string => typeof name === 'string' && name.length > 0);
          return { ok: true, models };
        }
      } catch (err) {
        lastError = `${formatError(err)} (${url})`;
      }
    }
    return { ok: false, models: [], errorMessage: lastError };
  }

  cancel(runId: string): void {
    const controller = this.activeControllers.get(runId);
    if (controller) {
      controller.abort();
      this.activeControllers.delete(runId);
    }
  }

  async runChat(
    payload: {
      runId: string;
      model: ModelConfig;
      history: AiHistoryTurn[];
      userMessage: string;
    },
    onEvent?: (event: AiRunEvent) => void
  ): Promise<{
    ok: boolean;
    content?: string;
    reasoning?: string;
    toolSteps: AiToolStep[];
    durationMs: number;
    error?: string;
  }> {
    const startedAt = Date.now();
    const controller = new AbortController();
    this.activeControllers.set(payload.runId, controller);
    const toolSteps: AiToolStep[] = [];
    const reasoningParts: string[] = [];

    try {
      const endpoint = resolveChatCompletionsUrl(payload.model.baseUrl, payload.model.kind);
      const modelName = payload.model.model.trim();
      if (!modelName) {
        throw new Error('请填写模型名称（Model ID）');
      }

      const snapshot = this.mcpManager.getSnapshot();
      const availableTools = snapshot.status === 'connected' ? snapshot.tools : [];
      const openAiTools = mcpToolsToOpenAiTools(availableTools);

      const messages: OpenAiMessage[] = [];
      if (payload.model.systemPrompt?.trim()) {
        messages.push({ role: 'system', content: payload.model.systemPrompt.trim() });
      }
      for (const turn of payload.history) {
        messages.push({ role: turn.role, content: turn.content });
      }
      messages.push({ role: 'user', content: payload.userMessage });

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (payload.model.apiKey?.trim()) {
        headers.Authorization = `Bearer ${payload.model.apiKey.trim()}`;
      }

      const maxSteps = Math.max(1, Math.min(payload.model.maxSteps ?? 8, 20));

      this.mcpManager.appendLog(
        'info',
        'ai',
        `AI 试调开始：模型 ${modelName}，已挂载 ${openAiTools.length} 个 MCP 工具`,
        { endpoint, userMessage: payload.userMessage }
      );

      for (let round = 0; round < maxSteps; round++) {
        const requestBody: Record<string, unknown> = {
          model: modelName,
          messages,
          stream: false,
        };
        if (openAiTools.length > 0) {
          requestBody.tools = openAiTools;
          requestBody.tool_choice = 'auto';
        }

        const response = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify(requestBody),
          signal: controller.signal,
        });

        const rawBodyText = await response.text();
        if (!response.ok) {
          throw new Error(`模型服务返回 HTTP ${response.status}：${rawBodyText.slice(0, 400)}`);
        }

        let parsed: OpenAiChatResponse;
        try {
          parsed = JSON.parse(rawBodyText) as OpenAiChatResponse;
        } catch {
          throw new Error(`模型服务返回的不是合法 JSON：${rawBodyText.slice(0, 300)}`);
        }

        if (parsed.error?.message) {
          throw new Error(`模型服务报错：${parsed.error.message}`);
        }

        const assistantMsg = parsed.choices?.[0]?.message;
        if (!assistantMsg) {
          throw new Error('模型未返回有效回复（choices 为空）');
        }

        const stepReasoning = assistantMsg.reasoning_content || assistantMsg.reasoning;
        if (stepReasoning && stepReasoning.trim()) {
          reasoningParts.push(stepReasoning.trim());
          onEvent?.({
            runId: payload.runId,
            type: 'assistant-reasoning',
            reasoning: reasoningParts.join('\n\n'),
          });
        }

        const toolCalls = assistantMsg.tool_calls;
        if (!Array.isArray(toolCalls) || toolCalls.length === 0) {
          const finalContent = (assistantMsg.content ?? '').trim();
          const durationMs = Date.now() - startedAt;
          const combinedReasoning = reasoningParts.length > 0 ? reasoningParts.join('\n\n') : undefined;
          this.mcpManager.appendLog('info', 'ai', `AI 试调完成（${durationMs}ms，共调用 ${toolSteps.length} 次工具）`);
          onEvent?.({
            runId: payload.runId,
            type: 'done',
            content: finalContent,
            reasoning: combinedReasoning,
            durationMs,
          });
          return {
            ok: true,
            content: finalContent,
            reasoning: combinedReasoning,
            toolSteps,
            durationMs,
          };
        }

        messages.push({
          role: 'assistant',
          content: assistantMsg.content ?? null,
          tool_calls: toolCalls,
        });

        for (const call of toolCalls) {
          const toolName = call.function?.name || '';
          const rawArgsText = call.function?.arguments ?? '{}';
          let parsedArgs: Record<string, unknown> = {};
          let parseError: string | undefined;

          try {
            const candidate = rawArgsText.trim() ? JSON.parse(rawArgsText) : {};
            if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
              parsedArgs = candidate as Record<string, unknown>;
            } else {
              parseError = '模型生成的工具参数不是 JSON 对象';
            }
          } catch (err) {
            parseError = `模型生成的参数无法解析为 JSON：${formatError(err)}`;
          }

          const step: AiToolStep = {
            id: call.id || crypto.randomUUID(),
            toolName,
            arguments: parsedArgs,
            rawArgumentsText: rawArgsText,
            status: 'running',
          };
          toolSteps.push(step);
          onEvent?.({ runId: payload.runId, type: 'step-start', step: { ...step } });

          let toolOutputForModel: string;
          if (parseError) {
            step.status = 'error';
            step.errorMessage = parseError;
            step.durationMs = 0;
            toolOutputForModel = serializeToolResultForModel(undefined, parseError);
          } else {
            const execResult = await this.mcpManager.callTool(toolName, parsedArgs);
            step.durationMs = execResult.durationMs;
            step.rawResult = execResult.rawResult;
            step.parsedContent = execResult.parsedContent;
            step.errorMessage = execResult.errorMessage;
            step.status = execResult.ok && !execResult.isError ? 'success' : 'error';
            toolOutputForModel = serializeToolResultForModel(execResult.rawResult, execResult.errorMessage);
          }

          onEvent?.({ runId: payload.runId, type: 'step-end', step: { ...step } });
          messages.push({
            role: 'tool',
            tool_call_id: call.id || step.id,
            name: toolName,
            content: toolOutputForModel,
          });
        }
      }

      const durationMs = Date.now() - startedAt;
      const limitMessage = `已达到最大工具调用轮次（${maxSteps} 轮），自动停止以避免死循环。`;
      onEvent?.({ runId: payload.runId, type: 'error', error: limitMessage, durationMs });
      return {
        ok: false,
        reasoning: reasoningParts.length > 0 ? reasoningParts.join('\n\n') : undefined,
        toolSteps,
        durationMs,
        error: limitMessage,
      };
    } catch (error) {
      const durationMs = Date.now() - startedAt;
      const message =
        error instanceof Error && error.name === 'AbortError'
          ? '已取消本次 AI 试调'
          : formatError(error);
      this.mcpManager.appendLog('error', 'ai', `AI 试调失败：${message}`);
      onEvent?.({ runId: payload.runId, type: 'error', error: message, durationMs });
      return {
        ok: false,
        reasoning: reasoningParts.length > 0 ? reasoningParts.join('\n\n') : undefined,
        toolSteps,
        durationMs,
        error: message,
      };
    } finally {
      this.activeControllers.delete(payload.runId);
    }
  }
}
