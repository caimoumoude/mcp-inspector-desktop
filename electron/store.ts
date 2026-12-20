import fs from 'node:fs';
import path from 'node:path';
import type { AppConfig } from '../shared/types';

export function createDefaultConfig(): AppConfig {
  return {
    servers: [
      {
        id: 'local-sse-demo',
        name: '本地 MCP 服务（示例）',
        transport: 'sse',
        url: 'http://127.0.0.1:8080/mcp/sse',
        headers: [],
        note: '默认示例 SSE 入口，可直接编辑为你的实际 MCP 服务地址，或新增 Streamable HTTP / STDIO 服务。',
      },
    ],
    models: [
      {
        id: 'ollama-default',
        name: '本地 Ollama（示例）',
        kind: 'ollama',
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'qwen2.5:7b',
        apiKey: '',
        systemPrompt:
          '你是一个严谨的 MCP 调试助手。当用户提出需求时，优先调用当前已连接的 MCP 工具获取真实数据，基于工具返回结果如实回答，绝不编造参数、地址或调用结果。',
        maxSteps: 8,
      },
    ],
    selectedServerId: 'local-sse-demo',
    selectedModelId: 'ollama-default',
  };
}

export class JsonConfigStore {
  private readonly filePath: string;

  constructor(directory: string) {
    this.filePath = path.join(directory, 'config.json');
  }

  load(): AppConfig {
    try {
      if (!fs.existsSync(this.filePath)) {
        const defaults = createDefaultConfig();
        this.save(defaults);
        return defaults;
      }
      const raw = fs.readFileSync(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<AppConfig>;
      const defaults = createDefaultConfig();
      const servers = Array.isArray(parsed.servers) ? parsed.servers : defaults.servers;
      const models = Array.isArray(parsed.models) ? parsed.models : defaults.models;
      return {
        servers,
        models,
        selectedServerId:
          typeof parsed.selectedServerId === 'string' && servers.some((s) => s.id === parsed.selectedServerId)
            ? parsed.selectedServerId
            : (servers[0]?.id ?? null),
        selectedModelId:
          typeof parsed.selectedModelId === 'string' && models.some((m) => m.id === parsed.selectedModelId)
            ? parsed.selectedModelId
            : (models[0]?.id ?? null),
      };
    } catch {
      return createDefaultConfig();
    }
  }

  save(config: AppConfig): AppConfig {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tempPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(config, null, 2), 'utf-8');
    fs.renameSync(tempPath, this.filePath);
    return config;
  }

  getPath(): string {
    return this.filePath;
  }
}
