# MCP 调试器（mcp-inspector-desktop）

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)

原生简体中文、完全免费免登录、纯本地离线运行的跨平台 **Model Context Protocol (MCP)** 桌面调试软件（支持 **macOS** 与 **Windows**），基于 Electron + React + TypeScript + 官方 `@modelcontextprotocol/sdk` 构建。

将「手动点测 MCP 接口」、「底层四层协议报文抓包」与「本地/内网大模型 AI 试调」整合在同一个独立桌面窗口里——无需安装 Node.js、无需敲命令行、无任何外网云服务依赖，非常适合**本地开发与无公网的内网环境**直接开箱使用。

## 界面预览

### 1. 工具手动调试（自动生成中文表单 & 展开内层 JSON）

![工具手动调试界面](docs/screenshots/01-tool-tester.png)

### 2. 底层报文抓包（SSE 长连接时间线 & 四层协议嵌套详情）

![底层报文四层协议抓包](docs/screenshots/02-protocol-trace.png)

### 3. 免登录 AI 试调（直连本地 Ollama / 内网大模型透明调参）

![免登录本地模型 AI 试调](docs/screenshots/03-ai-playground.png)

## 核心功能

1. **MCP 服务器管理（本地持久化）**
   - 原生支持 **SSE**、**Streamable HTTP** 与 **STDIO** 三种 MCP 传输协议；
   - 支持自定义 HTTP 请求头与 STDIO 启动参数、环境变量；
   - 所有连接均在 Electron 主进程发起，彻底规避浏览器 CORS 跨域限制；
   - 配置自动保存在系统标准应用数据目录，支持随时编辑、切换与复用。

2. **手动调试（工具 / 资源 / 提示词 / 底层报文 / 通信日志）**
   - 自动发现并展示 `tools/list`、`resources/list`、`prompts/list`；
   - 按工具 `inputSchema` 自动生成中文表单，支持一键切换「原始 JSON」参数模式；
   - 返回区自动识别并展开 MCP `content[].text` 内嵌的 JSON 字符串，同时保留「原始 MCP 响应」视图与一键复制；
   - **独立「底层报文」四层协议抓包视图**：
     - 左侧按时间线逐条记录全部原始 trace（HTTP GET SSE 长连接、`event: endpoint` 握手帧、客户端 HTTP POST、服务端经长连接推送的 JSON-RPC、STDIO stdin/stdout、传输层事件），不合并、不隐藏，长连接实时显示「保持中 / 已关闭」；
     - 右侧以四层嵌套卡片直观呈现协议包裹关系：**传输层**（HTTP 方法、完整 URL、状态码、耗时、请求/响应头、非 JSON-RPC 响应原文如 `Accepted`）→ **帧层**（SSE 原始 `event:` / `id:` / `data:` 帧）→ **消息层**（JSON-RPC 2.0 原文）→ **业务层**（自动解析内嵌 JSON）；
     - 请求与响应按「连接 + 发起方向 + id」自动配对（避免服务端 `ping` 与客户端请求 id 串号），支持筛选、隐藏心跳、关键字搜索、一键复制与清空；
   - 「日志」视图保留精简的连接、工具调用与耗时事件流。

3. **免登录 AI 试调（直连本地/内网大模型）**
   - 直接对接本机 **Ollama** 或任意 **OpenAI 兼容接口**（LM Studio / vLLM / SGLang / 内网大模型网关），无需任何账号登录；
   - 内置「拉取可用模型」一键探测按钮；
   - 多轮自主工具调用过程全透明展示：每步均可展开查看 **AI 传入参数 JSON → MCP 实际返回 JSON → 耗时与状态**，支持折叠查看模型的 `reasoning_content` 思考过程。

## 下载与安装（macOS & Windows）

前往本仓库的 [Releases 页面](https://github.com/caimoumoude/mcp-inspector-desktop/releases) 下载对应系统的预构建安装包（附带 `SHA256SUMS.txt` 校验文件）：

| 平台 | 文件名 | 说明 |
| --- | --- | --- |
| **Windows (x64)** | `mcp-inspector-desktop-<version>-win-x64-setup.exe` | 标准安装程序，可自定义安装目录 |
| **Windows (x64 便携版)** | `mcp-inspector-desktop-<version>-win-x64-portable.exe` | 免安装单文件版，直接双击运行（适合内网/U 盘随身携带） |
| **macOS (Apple Silicon M1/M2/M3/M4)** | `mcp-inspector-desktop-<version>-mac-arm64.dmg` | 打开 DMG 后拖入「应用程序」文件夹 |
| **macOS (Intel x64)** | `mcp-inspector-desktop-<version>-mac-x64.dmg` | 打开 DMG 后拖入「应用程序」文件夹 |

> **macOS 首次打开提示**：开源免费版本未配置付费 Apple Developer ID 商业公证，首次打开若系统提示“已损坏”或“无法验证开发者”，请在终端执行以下命令清除隔离属性后即可正常打开：
>
> ```bash
> xattr -cr "/Applications/MCP 调试器.app"
> ```

## 本地配置文件路径

- **macOS**：`~/Library/Application Support/MCP 调试器/config.json`
- **Windows**：`%APPDATA%\MCP 调试器\config.json`

## 本地开发、测试与打包

环境要求：Node.js 20+（推荐 22 LTS）。

```bash
# 1. 安装依赖（如某些 npm 版本跳过二进制 postinstall，可补跑下方两行）
npm install
# node node_modules/esbuild/install.js
# node node_modules/electron/install.js

# 2. 运行单元测试
npm test

# 3. 启动开发模式
npm run dev

# 4. 仅构建前端与 Electron 主进程
npm run build

# 5. 打包 macOS
npm run package:mac         # 生成 release/mac-arm64/MCP 调试器.app
npm run package:mac:dmg     # 生成当前架构 DMG 安装镜像
npm run package:mac:release # 同时生成 arm64 与 x64 双架构 DMG

# 6. 打包 Windows（在 Windows 环境执行）
npm run package:win         # 生成 NSIS 安装包与 Portable 便携版 .exe
```

## 许可证

本项目采用 [MIT + NO CLAUDE License (`MITNC-1.0`)](LICENSE)（SPDX: `LicenseRef-MITNC-1.0`）发布。
