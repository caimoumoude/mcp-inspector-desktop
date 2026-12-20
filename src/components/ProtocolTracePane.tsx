import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Globe,
  Plug,
  Radio,
  Trash2,
} from 'lucide-react';
import type { ProtocolTraceEntry } from '../../shared/types';
import {
  buildTraceViewModel,
  filterTraceRows,
  resolveExchange,
  TRANSPORT_LABELS,
  type TraceFilterOptions,
  type TraceRow,
} from '../utils/protocol-trace';
import { describeExchangePath, formatTimeMs, LayerStack } from './TraceLayers';

interface ProtocolTracePaneProps {
  traces: ProtocolTraceEntry[];
  onClear: () => void;
}

type TraceFilter = TraceFilterOptions['filter'];
type ViewMode = 'paired' | 'single';

const FILTER_OPTIONS: ReadonlyArray<readonly [TraceFilter, string]> = [
  ['all', '全部'],
  ['client', '客户端发送'],
  ['server', '服务端推送'],
  ['carrier', '连接 / HTTP'],
  ['error', '仅异常'],
];

function renderRowIcon(row: TraceRow): React.ReactNode {
  if (row.isError) return <AlertTriangle size={13} />;
  if (row.role === 'carrier') {
    return row.carrier.type === 'http-stream' ? <Radio size={13} /> : <Globe size={13} />;
  }
  if (row.role === 'transport') return <Plug size={13} />;
  if (row.role === 'client') return <ArrowUpRight size={13} />;
  return <ArrowDownLeft size={13} />;
}

function rowRightMetric(row: TraceRow): { text: string; toneClass: string; showDot?: boolean } {
  if (row.isError) return { text: '异常', toneClass: 'is-error' };
  if (row.role === 'carrier' && row.carrier.type === 'http-stream') {
    if (row.tone === 'live') return { text: '保持中', toneClass: 'is-live', showDot: true };
    if (row.tone === 'closed') return { text: '已关闭', toneClass: 'is-closed', showDot: true };
    return { text: '连接中', toneClass: 'is-pending' };
  }
  if (row.tone === 'pending') return { text: '发送中', toneClass: 'is-pending' };
  if (row.exchangeRole === 'response' && row.durationMs !== undefined) {
    return { text: `${row.durationMs} ms`, toneClass: '' };
  }
  if (row.carrier.http?.status !== undefined && row.role === 'client') {
    return { text: String(row.carrier.http.status), toneClass: '' };
  }
  if (row.entry.kind === 'http' && row.durationMs !== undefined) {
    return { text: `${row.durationMs} ms`, toneClass: '' };
  }
  return { text: '', toneClass: '' };
}

function rowSubtitle(row: TraceRow): string {
  if (row.role === 'carrier' && row.carrier.type === 'http-stream') {
    return `${row.kindLabel} · ${row.carriedCount > 0 ? `已推 ${row.carriedCount} 帧` : row.carrier.note}`;
  }
  // 客户端 POST：状态码已在首行右侧，第二行只保留语义与 HTTP 耗时，避免重复
  if (row.role === 'client' && row.carrier.type === 'http-request' && row.carrier.http?.status !== undefined) {
    const dur = row.carrier.http.durationMs;
    return dur !== undefined ? `${row.kindLabel} · ${row.carrier.tag} ${dur} ms` : row.kindLabel;
  }
  return `${row.kindLabel} · ${row.carrier.note}`;
}

export const ProtocolTracePane: React.FC<ProtocolTracePaneProps> = ({ traces, onClear }) => {
  const [filter, setFilter] = useState<TraceFilter>('all');
  const [hidePing, setHidePing] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>('paired');
  const listRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLDivElement>(null);

  const model = useMemo(() => buildTraceViewModel(traces), [traces]);

  const filteredRows = useMemo(
    () => filterTraceRows(model.rows, { filter, hidePing, keyword }),
    [model.rows, filter, hidePing, keyword]
  );

  const activeRow: TraceRow | null = useMemo(() => {
    if (filteredRows.length === 0) return null;
    if (selectedId) {
      const exact = filteredRows.find((r) => r.id === selectedId);
      if (exact) return exact;
    }
    return filteredRows[filteredRows.length - 1];
  }, [filteredRows, selectedId]);

  const exchange = useMemo(() => {
    if (!activeRow) return null;
    return resolveExchange(activeRow, model.rowById);
  }, [activeRow, model.rowById]);

  // 查找当前最新连接的 SSE 长连接（用于顶部快速定位按钮，不隐藏任何行）
  const latestStreamRow = useMemo(() => {
    for (let i = model.rows.length - 1; i >= 0; i -= 1) {
      const r = model.rows[i];
      if (r.role === 'carrier' && r.carrier.type === 'http-stream') {
        return r;
      }
    }
    return null;
  }, [model.rows]);

  const hasMultipleConnections = model.connections.size > 1;

  // 选中行变化时：列表滚动到可见范围，详情回到顶部
  const activeId = activeRow?.id ?? null;
  useEffect(() => {
    if (!activeId) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-row-id="${activeId}"]`);
    el?.scrollIntoView({ block: 'nearest' });
    detailRef.current?.scrollTo({ top: 0 });
  }, [activeId]);

  const handleListKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    if (filteredRows.length === 0) return;
    event.preventDefault();
    const currentIdx = activeRow ? filteredRows.findIndex((r) => r.id === activeRow.id) : -1;
    const nextIdx =
      event.key === 'ArrowDown'
        ? Math.min(filteredRows.length - 1, currentIdx + 1)
        : Math.max(0, currentIdx - 1);
    setSelectedId(filteredRows[nextIdx].id);
  };

  const locateRow = (id: string) => {
    // 若目标行当前被筛选条件隐藏，则自动放开筛选以确保定位成功
    const isVisible = filteredRows.some((r) => r.id === id);
    if (!isVisible) {
      const target = model.rowById.get(id);
      if (target) {
        if (filter !== 'all') setFilter('all');
        if (hidePing && target.isPing) setHidePing(false);
        if (keyword.trim()) setKeyword('');
      }
    }
    setSelectedId(id);
  };

  const renderExchangeDetail = () => {
    if (!activeRow || !exchange) return null;

    const hasPartner = Boolean(exchange.response);
    const showPair = hasPartner && viewMode === 'paired';
    const headerRow = showPair ? exchange.request : activeRow;
    const roundTripMs = hasPartner ? exchange.response?.durationMs ?? exchange.request.durationMs : activeRow.durationMs;

    const requestSectionTitle =
      exchange.request.role === 'server' ? '服务端发起' : '客户端发送';
    const responseSectionTitle =
      exchange.response?.role === 'client' ? '客户端回复' : '服务端返回';

    return (
      <div className="trace-detail-column" ref={detailRef}>
        <div className="trace-detail-header">
          <div className="trace-detail-title-block">
            <div className="trace-detail-title-row">
              <h2 className="trace-detail-title mono">{headerRow.title}</h2>
              <span className={`badge ${headerRow.isError ? 'danger' : ''}`}>
                {headerRow.kindLabel}
              </span>
              <span className="badge">{TRANSPORT_LABELS[headerRow.transport]}</span>
            </div>
            <div className="trace-detail-meta">
              <span>{headerRow.serverName}</span>
              <span>·</span>
              <span className="mono tabular">#{activeRow.seq}</span>
              <span>·</span>
              <span className="mono tabular">{formatTimeMs(activeRow.timestamp)}</span>
              {activeRow.entry.rpcId !== undefined && (
                <>
                  <span>·</span>
                  <span className="mono tabular">id = {String(activeRow.entry.rpcId)}</span>
                </>
              )}
              {roundTripMs !== undefined && (
                <>
                  <span>·</span>
                  <span className="tabular">{hasPartner ? `往返 ${roundTripMs} ms` : `${roundTripMs} ms`}</span>
                </>
              )}
            </div>
          </div>

          {hasPartner && (
            <div className="trace-view-switch" role="group" aria-label="视图模式">
              <button
                type="button"
                className={`trace-switch-btn ${viewMode === 'paired' ? 'active' : ''}`}
                onClick={() => setViewMode('paired')}
              >
                配对对照
              </button>
              <button
                type="button"
                className={`trace-switch-btn ${viewMode === 'single' ? 'active' : ''}`}
                onClick={() => setViewMode('single')}
              >
                仅当前帧
              </button>
            </div>
          )}
        </div>

        {showPair && exchange.response ? (
          <div className="trace-stack-flow">
            <section className="trace-exchange-part">
              <div className="trace-part-head">
                <div className="trace-part-title">
                  <span className="trace-part-label">{requestSectionTitle}</span>
                  <span className="mono tabular trace-part-seq">#{exchange.request.seq}</span>
                  <span className="mono tabular trace-part-time">
                    {formatTimeMs(exchange.request.timestamp)}
                  </span>
                  {activeRow.id === exchange.request.id && (
                    <span className="trace-focus-tag">当前选中</span>
                  )}
                </div>
                {activeRow.id !== exchange.request.id && (
                  <button
                    type="button"
                    className="tl-locate"
                    onClick={() => locateRow(exchange.request.id)}
                  >
                    定位到列表 #{exchange.request.seq}
                  </button>
                )}
              </div>
              <LayerStack
                key={exchange.request.id}
                row={exchange.request}
                focused={activeRow.id === exchange.request.id}
                carried={model.childrenByParent.get(exchange.request.id) ?? []}
                onLocate={locateRow}
              />
            </section>

            <div className="trace-exchange-bridge">
              <span className="trace-bridge-line" />
              <span className="trace-bridge-pill">
                <ArrowLeftRight size={12} />
                <span>
                  {roundTripMs !== undefined ? `往返 ${roundTripMs} ms` : '请求 ↔ 响应'}
                  {describeExchangePath(exchange.request, exchange.response)
                    ? ` · ${describeExchangePath(exchange.request, exchange.response)}`
                    : ''}
                </span>
              </span>
              <span className="trace-bridge-line" />
            </div>

            <section className="trace-exchange-part">
              <div className="trace-part-head">
                <div className="trace-part-title">
                  <span className="trace-part-label">{responseSectionTitle}</span>
                  <span className="mono tabular trace-part-seq">#{exchange.response.seq}</span>
                  <span className="mono tabular trace-part-time">
                    {formatTimeMs(exchange.response.timestamp)}
                  </span>
                  {activeRow.id === exchange.response.id && (
                    <span className="trace-focus-tag">当前选中</span>
                  )}
                </div>
                {activeRow.id !== exchange.response.id && (
                  <button
                    type="button"
                    className="tl-locate"
                    onClick={() => locateRow(exchange.response!.id)}
                  >
                    定位到列表 #{exchange.response.seq}
                  </button>
                )}
              </div>
              <LayerStack
                key={exchange.response.id}
                row={exchange.response}
                focused={activeRow.id === exchange.response.id}
                carried={model.childrenByParent.get(exchange.response.id) ?? []}
                onLocate={locateRow}
              />
            </section>
          </div>
        ) : (
          <div className="trace-stack-flow">
            <LayerStack
              key={activeRow.id}
              row={activeRow}
              focused={false}
              carried={model.childrenByParent.get(activeRow.id) ?? []}
              onLocate={locateRow}
            />

            {activeRow.entry.kind === 'jsonrpc' && activeRow.entry.rpcKind === 'notification' && (
              <div className="trace-footnote">
                该报文为 JSON-RPC 2.0 单向通知（无 id），按协议对端不返回响应。
              </div>
            )}
            {activeRow.entry.kind === 'jsonrpc' &&
              activeRow.entry.rpcKind === 'request' &&
              !activeRow.partnerId && (
                <div className="trace-footnote">正在等待对端返回响应…</div>
              )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="trace-pane">
      <div className="log-toolbar trace-toolbar">
        <div className="trace-toolbar-group">
          {FILTER_OPTIONS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`btn btn-sm ${filter === key ? 'btn-primary' : ''}`}
              onClick={() => setFilter(key)}
            >
              {label}
            </button>
          ))}

          <label className="trace-toggle-label">
            <input
              type="checkbox"
              checked={hidePing}
              onChange={(e) => setHidePing(e.target.checked)}
            />
            <span>隐藏 ping 心跳</span>
          </label>
        </div>

        <div className="trace-toolbar-group">
          {latestStreamRow && (
            <button
              type="button"
              className={`trace-live-pill ${latestStreamRow.tone === 'live' ? 'is-live' : 'is-closed'}`}
              title={`点击查看长连接 #${latestStreamRow.seq}：${latestStreamRow.carrier.http?.url ?? ''}`}
              onClick={() => locateRow(latestStreamRow.id)}
            >
              <span className="tl-status-dot" />
              <span>
                {latestStreamRow.tone === 'live' ? 'SSE 长连接保持中' : 'SSE 长连接已关闭'}
              </span>
              <span className="mono tabular">#{latestStreamRow.seq}</span>
            </button>
          )}
          <input
            className="input trace-search-input"
            placeholder="搜索方法、工具名、ID、URL 或正文..."
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setSelectedId(null);
              onClear();
            }}
            disabled={traces.length === 0}
          >
            <Trash2 size={13} />
            <span>清空报文</span>
          </button>
        </div>
      </div>

      {traces.length === 0 ? (
        <div className="empty-state">
          <h3>暂无底层通信报文</h3>
          <p>
            连接 MCP 服务器或调用工具后，这里会按时间顺序完整记录每条底层传输载体（HTTP GET SSE 长连接、HTTP
            POST、STDIO 管道）以及其承载的 SSE 帧与 JSON-RPC 2.0 原始报文。
          </p>
        </div>
      ) : filteredRows.length === 0 ? (
        <div className="empty-state">
          <h3>没有匹配的报文记录</h3>
          <p>当前筛选条件或搜索词未命中任何记录，可切换为「全部」或清空关键词。</p>
        </div>
      ) : (
        <div className="split-pane">
          <div className="trace-list-column">
            <div className="trace-list-head">
              <span>底层报文流</span>
              <span className="mono tabular">
                {filteredRows.length === model.rows.length
                  ? `${filteredRows.length} 条`
                  : `${filteredRows.length} / ${model.rows.length} 条`}
              </span>
            </div>

            <div
              className="trace-list"
              ref={listRef}
              role="listbox"
              aria-label="底层报文流（↑ ↓ 切换）"
              tabIndex={0}
              onKeyDown={handleListKeyDown}
            >
              {filteredRows.map((row, idx) => {
                const prev = idx > 0 ? filteredRows[idx - 1] : null;
                const showSessionSep = hasMultipleConnections && (!prev || prev.connectionId !== row.connectionId);
                const isSelected = activeRow?.id === row.id;
                const isPartner = Boolean(activeRow?.partnerId && activeRow.partnerId === row.id);
                const metric = rowRightMetric(row);

                return (
                  <React.Fragment key={row.id}>
                    {showSessionSep && (
                      <div className="trace-session-sep">
                        <span>{row.serverName}</span>
                        <span className="mono">{TRANSPORT_LABELS[row.transport]}</span>
                      </div>
                    )}
                    <button
                      type="button"
                      data-row-id={row.id}
                      role="option"
                      aria-selected={isSelected}
                      tabIndex={-1}
                      className={`trace-row ${isSelected ? 'active' : ''} ${isPartner ? 'is-partner' : ''}`}
                      onClick={() => setSelectedId(row.id)}
                    >
                      <span className={`trace-row-icon is-${row.isError ? 'error' : row.role}`}>
                        {renderRowIcon(row)}
                      </span>
                      <span className="trace-row-title mono" title={row.title}>
                        {row.title}
                      </span>
                      <span className={`trace-row-metric mono tabular ${metric.toneClass}`}>
                        {metric.showDot && <span className="tl-status-dot" />}
                        {metric.text && <span>{metric.text}</span>}
                      </span>
                      <span className="trace-row-meta">
                        <span
                          className={`trace-carrier-tag mono is-${row.carrier.type} ${
                            row.role === 'carrier' ? 'is-foundation' : ''
                          }`}
                        >
                          {row.carrier.tag}
                        </span>
                        <span className="trace-row-sub" title={rowSubtitle(row)}>
                          {rowSubtitle(row)}
                        </span>
                      </span>
                      <span className="trace-row-right mono tabular">
                        {isPartner && <span className="trace-partner-pill">配对</span>}
                        <span className="trace-row-seq">#{row.seq}</span>
                        <span>{formatTimeMs(row.timestamp)}</span>
                      </span>
                    </button>
                  </React.Fragment>
                );
              })}
            </div>
          </div>

          {renderExchangeDetail()}
        </div>
      )}
    </div>
  );
};
