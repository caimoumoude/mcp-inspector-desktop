import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LocalAiAgent,
  resolveChatCompletionsUrl,
  resolveModelsListUrls,
} from '../electron/ai-agent';
import { extractParsedContent, McpManager } from '../electron/mcp-manager';
import type { AiRunEvent, ModelConfig } from '../shared/types';

describe('LocalAiAgent & McpManager helpers', () => {
  const servers: http.Server[] = [];

  afterEach(async () => {
    for (const srv of servers.splice(0)) {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });

  it('normalizes Ollama and OpenAI-compatible URLs', () => {
    expect(resolveChatCompletionsUrl('http://127.0.0.1:11434', 'ollama')).toBe(
      'http://127.0.0.1:11434/v1/chat/completions'
    );
    expect(resolveChatCompletionsUrl('http://127.0.0.1:11434/v1/', 'ollama')).toBe(
      'http://127.0.0.1:11434/v1/chat/completions'
    );
    expect(resolveChatCompletionsUrl('http://10.0.0.1:8000/v1/chat/completions', 'openai-compatible')).toBe(
      'http://10.0.0.1:8000/v1/chat/completions'
    );
    expect(resolveModelsListUrls('http://127.0.0.1:11434/v1', 'ollama')).toEqual([
      'http://127.0.0.1:11434/v1/models',
      'http://127.0.0.1:11434/api/tags',
    ]);
  });

  it('extracts nested JSON strings from MCP CallToolResult text content', () => {
    const parsed = extractParsedContent({
      content: [{ type: 'text', text: '{"ok":true,"apiId":"0047"}' }],
      isError: false,
    });
    expect(parsed).toEqual([{ ok: true, apiId: '0047' }]);
  });

  it('runs a multi-step tool calling loop against a local mock OpenAI server', async () => {
    let callCount = 0;
    const server = http.createServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'qwen2.5:7b' }] }));
        return;
      }
      if (req.url === '/v1/chat/completions' && req.method === 'POST') {
        let body = '';
        req.on('data', (chunk) => (body += chunk));
        req.on('end', () => {
          callCount++;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          if (callCount === 1) {
            res.end(
              JSON.stringify({
                choices: [
                  {
                    message: {
                      role: 'assistant',
                      content: null,
                      reasoning_content: '先搜索相关企业接口',
                      tool_calls: [
                        {
                          id: 'tc-1',
                          type: 'function',
                          function: {
                            name: 'enterprise_api_search',
                            arguments: JSON.stringify({ query: '渗透测试', limit: 3 }),
                          },
                        },
                      ],
                    },
                  },
                ],
              })
            );
          } else {
            const payload = JSON.parse(body);
            expect(payload.messages.some((m: { role: string }) => m.role === 'tool')).toBe(true);
            res.end(
              JSON.stringify({
                choices: [
                  {
                    message: {
                      role: 'assistant',
                      content: '已找到接口 0047（渗透测试扫描）。',
                    },
                  },
                ],
              })
            );
          }
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;

    const mcpManager = new McpManager();
    vi.spyOn(mcpManager, 'getSnapshot').mockReturnValue({
      serverId: 'rag-local',
      status: 'connected',
      tools: [
        {
          name: 'enterprise_api_search',
          description: 'Search APIs',
          inputSchema: {
            type: 'object',
            properties: { query: { type: 'string' }, limit: { type: 'integer' } },
            required: ['query'],
          },
        },
      ],
      resources: [],
      prompts: [],
    });
    const toolSpy = vi.spyOn(mcpManager, 'callTool').mockResolvedValue({
      ok: true,
      toolName: 'enterprise_api_search',
      arguments: { query: '渗透测试', limit: 3 },
      durationMs: 12,
      isError: false,
      rawResult: {
        content: [{ type: 'text', text: '{"ok":true,"items":[{"apiId":"0047","apiName":"渗透测试扫描"}]}' }],
        isError: false,
      },
      parsedContent: [{ ok: true, items: [{ apiId: '0047', apiName: '渗透测试扫描' }] }],
    });

    const agent = new LocalAiAgent(mcpManager);
    const probe = await agent.probeModels({
      kind: 'ollama',
      baseUrl: `http://127.0.0.1:${port}/v1`,
    });
    expect(probe).toEqual({ ok: true, models: ['qwen2.5:7b'] });

    const events: AiRunEvent[] = [];
    const model: ModelConfig = {
      id: 'local-1',
      name: 'Mock Ollama',
      kind: 'ollama',
      baseUrl: `http://127.0.0.1:${port}/v1`,
      model: 'qwen2.5:7b',
    };
    const result = await agent.runChat(
      {
        runId: 'run-test-1',
        model,
        history: [],
        userMessage: '帮我查渗透测试接口',
      },
      (e) => events.push(e)
    );

    expect(result.ok).toBe(true);
    expect(result.content).toContain('0047');
    expect(result.reasoning).toContain('先搜索相关企业接口');
    expect(result.toolSteps).toHaveLength(1);
    expect(result.toolSteps[0].status).toBe('success');
    expect(toolSpy).toHaveBeenCalledWith('enterprise_api_search', { query: '渗透测试', limit: 3 });
    expect(events.map((e) => e.type)).toEqual(['assistant-reasoning', 'step-start', 'step-end', 'done']);
  });
});
