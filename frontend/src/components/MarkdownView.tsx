import { message } from 'antd';
import bash from 'highlight.js/lib/languages/bash';
import css from 'highlight.js/lib/languages/css';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import markdown from 'highlight.js/lib/languages/markdown';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import { type ComponentProps, type ReactNode, useMemo, useState } from 'react';
/**
 * 前台 Markdown 渲染组件（成熟开源方案）：
 * react-markdown + remark-gfm + rehype-highlight + rehype-slug。
 *
 * 代码块用自定义 React 组件渲染：语言标签 + 复制按钮 + 语法高亮。
 * 不再用 marked + 手写 DOM 操作，避免 Copy 按钮错位/重复的问题。
 */
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import rehypeSlug from 'rehype-slug';
import remarkGfm from 'remark-gfm';
import { MermaidBlock } from './MermaidBlock';

/** 只注册博客实际会用到的语言，避免把 37 种 common 语言（~950KB）打进 bundle */
const LANGUAGES = {
  bash,
  javascript,
  js: javascript,
  typescript,
  ts: typescript,
  json,
  markdown,
  md: markdown,
  sql,
  css,
  xml,
  html: xml,
};

/** 从 className="hljs language-xxx" 里取语言名 */
function languageOf(className?: string): string | undefined {
  return className
    ?.split(/\s+/)
    .find((c) => c.startsWith('language-'))
    ?.replace('language-', '');
}

/** 代码块：自带语言标签和复制按钮（React 组件，定位稳定） */
function CodeBlock({
  children,
  className,
  compact = false,
}: {
  children: ReactNode;
  className?: string;
  compact?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);
  // 取 pure text：react-markdown 传入的 children 可能是多行 <code> 节点
  const text = extractText(children);
  const lang = languageOf(className);
  const lineCount = text.split('\n').length;
  const foldable = lineCount > 20;

  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      message.success('已复制');
      setTimeout(() => setCopied(false), 1500);
    } catch {
      message.error('复制失败');
    }
  };

  return (
    <div
      className={`code-block group relative overflow-hidden rounded-lg bg-[#1f2937] ${compact ? 'my-2.5' : 'my-5'}`}
    >
      <div
        className={`flex items-center justify-between border-b border-white/10 ${compact ? 'px-3 py-1' : 'px-4 py-1.5'}`}
      >
        <span className="text-xs text-gray-400">{lang ?? 'text'}</span>
        <span className="flex items-center gap-1">
          {foldable && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="rounded px-2 py-0.5 text-xs text-gray-300 transition-colors hover:bg-white/10 hover:text-white"
            >
              {expanded ? '收起' : `展开 (${lineCount} 行)`}
            </button>
          )}
          <button
            type="button"
            onClick={() => void onCopy()}
            className="rounded px-2 py-0.5 text-xs text-gray-300 transition-colors hover:bg-white/10 hover:text-white"
          >
            {copied ? '✓ 已复制' : '复制'}
          </button>
        </span>
      </div>
      <pre
        className={`!m-0 !overflow-x-auto !bg-transparent ${compact ? '!p-3 !text-xs' : '!p-4 !text-sm'} ${foldable && !expanded ? 'max-h-[420px] overflow-y-hidden' : ''}`}
      >
        <code className={className}>{children}</code>
      </pre>
      {foldable && !expanded && (
        <div className="h-8 bg-gradient-to-b from-transparent to-[#1f2937]" />
      )}
    </div>
  );
}

/** 递归提取 React children 的纯文本 */
function extractText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (node && typeof node === 'object' && 'props' in node) {
    return extractText((node as { props: { children?: ReactNode } }).props.children);
  }
  return '';
}

export function MarkdownView({ content, compact = false }: { content: string; compact?: boolean }) {
  // rehype-highlight 插件带配置，需要稳定引用避免每次渲染重建
  const rehypePlugins = useMemo<ComponentProps<typeof ReactMarkdown>['rehypePlugins']>(
    () => [[rehypeHighlight, { languages: LANGUAGES, subset: Object.keys(LANGUAGES) }], rehypeSlug],
    [],
  );
  return (
    <div
      className={
        compact
          ? 'agent-chat-markdown prose prose-sm max-w-none !text-[13px] !leading-[1.65] text-[color:var(--text)]'
          : 'prose max-w-none !leading-[1.9] text-[color:var(--text)]'
      }
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={rehypePlugins}
        components={{
          // 代码块走自定义组件
          pre: ({ children }) => {
            // react-markdown 的 pre 里包裹的是 code 元素
            const child = Array.isArray(children) ? children[0] : children;
            if (child && typeof child === 'object' && 'props' in child) {
              const props = (child as { props: { className?: string; children?: ReactNode } })
                .props;
              if (languageOf(props.className) === 'mermaid') {
                return <MermaidBlock chart={extractText(props.children)} />;
              }
              return (
                <CodeBlock className={props.className} compact={compact}>
                  {props.children}
                </CodeBlock>
              );
            }
            return <CodeBlock compact={compact}>{children}</CodeBlock>;
          },
          // 行内代码不加 pre 背景
          code: ({ className, children }) => <code className={className}>{children}</code>,
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
