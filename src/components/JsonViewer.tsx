import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface JsonViewerProps {
  data: unknown;
  title?: string;
  maxHeight?: number;
}

export function renderHighlightedJson(text: string): React.ReactNode[] {
  const tokenRegex =
    /("(?:\\u[a-zA-Z0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g;
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    let cls = 'json-number';
    if (token.startsWith('"')) {
      cls = token.endsWith(':') ? 'json-key' : 'json-string';
    } else if (token === 'true' || token === 'false') {
      cls = 'json-boolean';
    } else if (token === 'null') {
      cls = 'json-null';
    }
    nodes.push(
      <span key={idx++} className={cls}>
        {token}
      </span>
    );
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

export const JsonViewer: React.FC<JsonViewerProps> = ({ data, title = 'JSON 数据', maxHeight }) => {
  const [copied, setCopied] = useState(false);

  const formatted =
    typeof data === 'string'
      ? data
      : (() => {
          try {
            return JSON.stringify(data, null, 2);
          } catch {
            return String(data);
          }
        })();

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(formatted);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // 忽略剪贴板权限异常
    }
  };

  return (
    <div className="json-viewer">
      <div className="json-viewer-bar">
        <span>{title}</span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={handleCopy}>
          {copied ? <Check size={13} /> : <Copy size={13} />}
          <span>{copied ? '已复制' : '复制'}</span>
        </button>
      </div>
      <pre className="json-pre" style={maxHeight ? { maxHeight } : undefined}>
        {typeof data === 'string' ? formatted : renderHighlightedJson(formatted)}
      </pre>
    </div>
  );
};
