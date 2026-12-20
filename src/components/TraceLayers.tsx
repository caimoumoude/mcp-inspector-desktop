import React, { useState } from 'react';
import { Check, ChevronDown, ChevronRight, Copy, Globe, Plug, Radio, SquareTerminal } from 'lucide-react';
import type { ProtocolTraceEntry, ProtocolTraceHttpInfo } from '../../shared/types';
import {
  describeHttpState,
  extractEmbeddedJson,
  formatHttpStatus,
  type TraceCarrier,
  type TraceRow,
} from '../utils/protocol-trace';
import { renderHighlightedJson } from './JsonViewer';

/**
 * 「底层报文」详情区的层级卡片。
 *
 * 由外到内四层：传输层（HTTP 请求 / SSE 长连接 / STDIO 管道）→ 帧层（SSE 帧）→ 消息层（JSON-RPC 2.0）
 * → 业务层（result.content[].text 内嵌 JSON）。每层是一张独立表面，内层嵌在外层的「承载区」里，
 * 通过表面明度递进（暖灰 → 浅米 → 纯白）、细边框与轻阴影区分层次。
 */

export function formatTimeMs(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

export function formatBytes(bytes?: number): string | null {
  if (bytes === undefined || bytes <= 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function toPrettyText(data: unknown): string {
  if (typeof data === 'string') return data;
  try {
    return JSON.stringify(data, null, 2) ?? '';
  } catch {
    return String(data);
  }
}

export const CopyButton: React.FC<{ text: string; label?: string }> = ({ text, label = '复制' }) => {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="tl-copy"
      onClick={async (event) => {
        event.stopPropagation();
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1400);
        } catch {
          // 忽略剪贴板权限异常
        }
      }}
    >
      {copied ? <Check size={12} /> : <Copy size={12} />}
      <span>{copied ? '已复制' : label}</span>
    </button>
  );
};

const CodeBlock: React.FC<{ data: unknown; maxHeight?: number; plain?: boolean }> = ({
  data,
  maxHeight = 380,
  plain,
}) => {
  const text = toPrettyText(data);
  return (
    <pre className="tl-code" style={{ maxHeight }}>
      {plain || typeof data === 'string' ? text : renderHighlightedJson(text)}
    </pre>
  );
};

/** 层卡片公共头：左侧层名标签 + 协议名 + 关键属性，右侧状态与操作 */
const LayerHead: React.FC<{
  layer: string;
  icon?: React.ReactNode;
  title: string;
  chips?: React.ReactNode;
  aside?: React.ReactNode;
}> = ({ layer, icon, title, chips, aside }) => (
  <div className="tl-layer-head">
    <div className="tl-layer-head-main">
      <span className="tl-layer-tag">{layer}</span>
      {icon && <span className="tl-layer-icon">{icon}</span>}
      <span className="tl-layer-title">{title}</span>
      {chips}
    </div>
    {aside && <div className="tl-layer-head-aside">{aside}</div>}
  </div>
);

/** 承载区：内层卡片所在的凹槽，带一句说明「这里装的是什么」 */
const Slot: React.FC<{ caption: string; children: React.ReactNode }> = ({ caption, children }) => (
  <div className="tl-slot">
    <div className="tl-slot-caption">{caption}</div>
    {children}
  </div>
);

const Fact: React.FC<{ label: string; children: React.ReactNode; mono?: boolean }> = ({
  label,
  children,
  mono,
}) => (
  <div className="tl-fact">
    <span className="tl-fact-label">{label}</span>
    <span className={`tl-fact-value ${mono ? 'mono' : ''}`}>{children}</span>
  </div>
);

const HeaderTable: React.FC<{ title: string; headers: Record<string, string> }> = ({ title, headers }) => {
  const entries = Object.entries(headers);
  return (
    <div className="tl-headers">
      <div className="tl-headers-title">
        <span>{title}</span>
        <CopyButton text={entries.map(([k, v]) => `${k}: ${v}`).join('\n')} />
      </div>
      <div className="tl-kv mono">
        {entries.map(([key, value]) => (
          <React.Fragment key={key}>
            <span className="tl-kv-key">{key}</span>
            <span className="tl-kv-value">{value}</span>
          </React.Fragment>
        ))}
      </div>
    </div>
  );
};

function statusTone(http: ProtocolTraceHttpInfo): string {
  if (http.state === 'error' || (http.status !== undefined && http.status >= 400)) return 'is-error';
  if (http.state === 'open') return 'is-live';
  if (http.state === 'pending') return 'is-pending';
  if (http.state === 'closed') return 'is-closed';
  return 'is-ok';
}

const HttpStatusPill: React.FC<{ http: ProtocolTraceHttpInfo; isStream: boolean }> = ({ http, isStream }) => {
  const stateText = describeHttpState(http, isStream);
  const showState = http.state === 'open' || http.state === 'closed' || http.state === 'pending';
  return (
    <span className={`tl-status ${statusTone(http)}`}>
      <span className="tl-status-dot" />
      <span className="mono">{formatHttpStatus(http)}</span>
      {showState && http.status !== undefined && <span>· {stateText}</span>}
    </span>
  );
};

function carrierIcon(carrier: TraceCarrier): React.ReactNode {
  switch (carrier.type) {
    case 'http-stream':
      return <Radio size={13} />;
    case 'stdio':
      return <SquareTerminal size={13} />;
    case 'connection':
      return <Plug size={13} />;
    default:
      return <Globe size={13} />;
  }
}

function slotCaption(row: TraceRow): string {
  const { carrier, entry } = row;
  switch (carrier.type) {
    case 'http-stream':
      return entry.kind === 'http' ? '这条长连接上推送的事件' : '这条长连接上推送的一帧';
    case 'http-response':
      return carrier.sseFrame ? '响应流中的一帧' : '响应体';
    case 'stdio':
      return carrier.stdio?.pipe === 'stdin' ? '写入 stdin 的一行' : '从 stdout 读出的一行';
    case 'connection':
      return '事件内容';
    default:
      return entry.kind === 'http' ? '请求 / 响应体' : '请求体';
  }
}

/* ---------------- 传输层 ---------------- */

const CarrierLayer: React.FC<{
  row: TraceRow;
  focused: boolean;
  onLocate: (id: string) => void;
  children?: React.ReactNode;
}> = ({ row, focused, onLocate, children }) => {
  const { carrier, entry } = row;
  const http = carrier.http;
  const isStream = carrier.type === 'http-stream';
  const isSelfCarrier = carrier.carrierEntry?.id === entry.id;
  const [headersOpen, setHeadersOpen] = useState(entry.kind === 'http');

  const headerCount =
    Object.keys(http?.requestHeaders ?? {}).length + Object.keys(http?.responseHeaders ?? {}).length;

  return (
    <div className={`tl-layer tl-layer-carrier ${focused ? 'is-focused' : ''}`}>
      <LayerHead
        layer="传输层"
        icon={carrierIcon(carrier)}
        title={carrier.label}
        aside={
          http ? (
            <HttpStatusPill http={http} isStream={isStream} />
          ) : carrier.type === 'stdio' ? (
            <span className="tl-status is-ok">
              <span className="tl-status-dot" />
              <span className="mono">{carrier.stdio?.pipe}</span>
            </span>
          ) : null
        }
      />

      <div className="tl-layer-body">
        {http && (
          <div className="tl-request-line">
            <span className="tl-method mono">{http.method}</span>
            <span className="tl-url mono">{http.url}</span>
            <CopyButton text={http.url} label="复制 URL" />
          </div>
        )}

        {carrier.type === 'stdio' && carrier.stdio && (
          <div className="tl-request-line">
            <span className="tl-method mono">$</span>
            <span className="tl-url mono">
              {[carrier.stdio.command, ...(carrier.stdio.args ?? [])].join(' ')}
            </span>
          </div>
        )}

        <div className="tl-facts">
          {http && (
            <>
              <Fact label="协议">{isStream ? 'HTTP · text/event-stream' : 'HTTP'}</Fact>
              {http.contentType && !isStream && (
                <Fact label="Content-Type" mono>
                  {http.contentType.split(';')[0]}
                </Fact>
              )}
              {describeHttpState(http, isStream) && (
                <Fact label={isStream ? '连接' : '状态'}>{describeHttpState(http, isStream)}</Fact>
              )}
              {http.durationMs !== undefined && (
                <Fact label={isStream ? '建连耗时' : '耗时'} mono>
                  {http.durationMs} ms
                </Fact>
              )}
              {carrier.type === 'http-request' && formatBytes(entry.sizeBytes) && (
                <Fact label="请求体" mono>
                  {formatBytes(entry.sizeBytes)}
                </Fact>
              )}
              {isStream && carrier.carrierEntry && (
                <Fact label="建立于" mono>
                  #{carrier.carrierEntry.seq} · {formatTimeMs(carrier.carrierEntry.timestamp)}
                </Fact>
              )}
            </>
          )}
          {carrier.type === 'stdio' && (
            <>
              <Fact label="方向">
                {carrier.stdio?.pipe === 'stdin' ? '客户端 → 子进程 stdin' : '子进程 stdout → 客户端'}
              </Fact>
              <Fact label="分帧">每条报文一行 JSON，以换行符结束</Fact>
            </>
          )}
          {carrier.type === 'connection' && (
            <Fact label="说明">{entry.summary}</Fact>
          )}
          {!isSelfCarrier && carrier.carrierEntry && (
            <button
              type="button"
              className="tl-locate"
              onClick={() => onLocate(carrier.carrierEntry!.id)}
            >
              查看{isStream ? '长连接' : '请求'} #{carrier.carrierEntry.seq}
            </button>
          )}
        </div>

        {http?.responseBody && (
          <div className="tl-inline-body">
            <span className="tl-fact-label">响应体原文</span>
            <span className="mono">{http.responseBody}</span>
          </div>
        )}

        {http?.errorMessage && <div className="form-error">{http.errorMessage}</div>}

        {headerCount > 0 && (
          <div className="tl-headers-wrap">
            <button type="button" className="tl-disclosure" onClick={() => setHeadersOpen((v) => !v)}>
              {headersOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <span>
                HTTP 头
                <span className="tl-disclosure-count mono">
                  请求 {Object.keys(http?.requestHeaders ?? {}).length} · 响应{' '}
                  {Object.keys(http?.responseHeaders ?? {}).length}
                </span>
              </span>
            </button>
            {headersOpen && (
              <div className="tl-headers-grid">
                {http?.requestHeaders && <HeaderTable title="请求头" headers={http.requestHeaders} />}
                {http?.responseHeaders && <HeaderTable title="响应头" headers={http.responseHeaders} />}
              </div>
            )}
          </div>
        )}

        {children && <Slot caption={slotCaption(row)}>{children}</Slot>}
      </div>
    </div>
  );
};

/* ---------------- 帧层 ---------------- */

const SseFrameLayer: React.FC<{ frame: NonNullable<ProtocolTraceEntry['sse']>; children?: React.ReactNode }> = ({
  frame,
  children,
}) => {
  const rawFrame = frame.rawFrame;
  return (
    <div className="tl-layer tl-layer-frame">
      <LayerHead
        layer="帧层"
        title="SSE 帧"
        chips={
          <>
            <span className="tl-chip-attr mono">event: {frame.event}</span>
            {frame.eventId && <span className="tl-chip-attr mono">id: {frame.eventId}</span>}
          </>
        }
        aside={rawFrame ? <CopyButton text={rawFrame} label="复制原始帧" /> : undefined}
      />
      <div className="tl-layer-body">
        <div className="tl-frame-lines mono">
          <div>
            <span className="tl-frame-field">event:</span> {frame.event}
          </div>
          {frame.eventId && (
            <div>
              <span className="tl-frame-field">id:</span> {frame.eventId}
            </div>
          )}
          {children ? (
            <div>
              <span className="tl-frame-field">data:</span>{' '}
              <span className="tl-frame-hint">一行 JSON，即下方 JSON-RPC 报文</span>
            </div>
          ) : (
            <div className="tl-frame-data">
              <span className="tl-frame-field">data:</span> {frame.rawData ?? ''}
            </div>
          )}
        </div>
        {children}
      </div>
    </div>
  );
};

/* ---------------- 消息层 ---------------- */

const RPC_KIND_LABEL: Record<NonNullable<ProtocolTraceEntry['rpcKind']>, string> = {
  request: 'Request',
  response: 'Response',
  notification: 'Notification',
  error: 'Error',
};

const RpcLayer: React.FC<{ entry: ProtocolTraceEntry }> = ({ entry }) => {
  const embedded = extractEmbeddedJson(entry.payload);
  const [embeddedOpen, setEmbeddedOpen] = useState(true);
  const embeddedData = embedded ? (embedded.length === 1 ? embedded[0] : embedded) : null;

  return (
    <div className={`tl-layer tl-layer-message ${entry.isError ? 'is-error' : ''}`}>
      <LayerHead
        layer="消息层"
        title="JSON-RPC 2.0"
        chips={
          <>
            {entry.rpcKind && (
              <span className={`tl-chip-attr ${entry.rpcKind === 'error' ? 'is-error' : ''}`}>
                {RPC_KIND_LABEL[entry.rpcKind]}
              </span>
            )}
            {entry.rpcId !== undefined && <span className="tl-chip-attr mono">id: {String(entry.rpcId)}</span>}
            {entry.method && <span className="tl-chip-attr mono">{entry.method}</span>}
          </>
        }
        aside={
          <>
            {formatBytes(entry.sizeBytes) && (
              <span className="tl-size mono">{formatBytes(entry.sizeBytes)}</span>
            )}
            <CopyButton text={toPrettyText(entry.payload)} />
          </>
        }
      />
      <div className="tl-layer-body">
        {entry.payload !== undefined ? (
          <CodeBlock data={entry.payload} />
        ) : (
          <div className="tl-empty-line">报文体为空</div>
        )}

        {embeddedData !== null && (
          <div className="tl-layer tl-layer-payload">
            <LayerHead
              layer="业务层"
              title="内嵌 JSON"
              chips={<span className="tl-chip-attr mono">result.content[].text</span>}
              aside={
                <>
                  <CopyButton text={toPrettyText(embeddedData)} />
                  <button type="button" className="tl-copy" onClick={() => setEmbeddedOpen((v) => !v)}>
                    {embeddedOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                    <span>{embeddedOpen ? '收起' : '展开'}</span>
                  </button>
                </>
              }
            />
            {embeddedOpen && (
              <div className="tl-layer-body">
                <CodeBlock data={embeddedData} maxHeight={320} />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

/* ---------------- 长连接承载的事件列表 ---------------- */

const StreamEventsLayer: React.FC<{
  events: ProtocolTraceEntry[];
  onLocate: (id: string) => void;
}> = ({ events, onLocate }) => {
  const visible = events.slice(-200);
  return (
    <div className="tl-layer tl-layer-frame">
      <LayerHead
        layer="帧层"
        title="SSE 事件流"
        chips={<span className="tl-chip-attr mono">共 {events.length} 帧</span>}
      />
      <div className="tl-layer-body">
        {visible.length === 0 ? (
          <div className="tl-empty-line">长连接已建立，尚未收到任何事件帧。</div>
        ) : (
          <div className="tl-stream-events">
            {visible.map((child) => (
              <button key={child.id} type="button" className="tl-stream-event" onClick={() => onLocate(child.id)}>
                <span className="mono tl-stream-seq">#{child.seq}</span>
                <span className="mono tl-stream-event-name">{child.sse?.event ?? 'message'}</span>
                <span className="tl-stream-summary">
                  {child.kind === 'jsonrpc'
                    ? `${child.method ?? 'JSON-RPC'} · ${child.rpcKind ? RPC_KIND_LABEL[child.rpcKind] : ''}`
                    : child.summary}
                </span>
                <span className="mono tl-stream-time">{formatTimeMs(child.timestamp)}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

/* ---------------- 整体层级栈 ---------------- */

export const LayerStack: React.FC<{
  row: TraceRow;
  focused: boolean;
  carried: ProtocolTraceEntry[];
  onLocate: (id: string) => void;
}> = ({ row, focused, carried, onLocate }) => {
  const { entry, carrier } = row;

  let inner: React.ReactNode = null;
  if (entry.kind === 'jsonrpc') {
    inner = <RpcLayer entry={entry} />;
  } else if (entry.kind === 'http') {
    if (carrier.type === 'http-stream') {
      inner = <StreamEventsLayer events={carried} onLocate={onLocate} />;
    } else if (entry.http?.requestBody !== undefined) {
      inner = <CodeBlock data={entry.http.requestBody} maxHeight={260} />;
    }
  } else if (entry.kind === 'transport' && entry.payload !== undefined) {
    inner = <CodeBlock data={entry.payload} maxHeight={220} />;
  }

  // SSE 帧层位于传输层与消息层之间；endpoint 等非 message 帧本身就是内容
  const frame = carrier.sseFrame ?? (entry.kind === 'sse-event' ? entry.sse : undefined);
  const content = frame ? <SseFrameLayer frame={frame}>{inner}</SseFrameLayer> : inner;

  return (
    <CarrierLayer row={row} focused={focused} onLocate={onLocate}>
      {content}
    </CarrierLayer>
  );
};

/** 配对两段报文之间的连接说明：往返耗时 + 回包走了哪条载体 */
export function describeExchangePath(request: TraceRow, response: TraceRow): string {
  const rc = request.carrier;
  const sc = response.carrier;
  if (rc.type === 'stdio') return '经 stdin 写入，从 stdout 读回';
  if (sc.type === 'http-response') {
    return sc.sseFrame ? '回包位于同一 POST 的 SSE 响应流中' : '回包位于同一 POST 的响应体中';
  }
  if (rc.type === 'http-request' && sc.type === 'http-stream') {
    const seq = sc.carrierEntry?.seq;
    return `回包不在 POST 响应里，而是经 SSE 长连接${seq ? ` #${seq}` : ''} 推送`;
  }
  if (rc.type === 'http-stream' && sc.type === 'http-request') {
    return `服务端经长连接推送请求，客户端另起 HTTP ${sc.http?.method ?? 'POST'} 回复`;
  }
  return '';
}
