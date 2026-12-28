import { Spin, Typography } from 'antd';
/**
 * Mermaid 图表渲染：把 ```mermaid 代码块渲染成 SVG 图。
 * 用 React effect 调用 mermaid.render，避免直接操作 DOM 的 hydration 问题。
 */
import { useEffect, useId, useRef, useState } from 'react';

const { Text } = Typography;

let initialized = false;
async function ensureInit() {
  // 动态导入：mermaid 体积很大，只在文章真的包含图表时才加载
  const { default: mermaid } = await import('mermaid');
  if (!initialized) {
    mermaid.initialize({
      startOnLoad: false,
      theme: document.documentElement.classList.contains('dark') ? 'dark' : 'default',
      securityLevel: 'strict',
      fontFamily: 'inherit',
    });
    initialized = true;
  }
  return mermaid;
}

export function MermaidBlock({ chart }: { chart: string }) {
  const id = useId().replace(/:/g, '');
  const ref = useRef<HTMLDivElement>(null);
  const [svg, setSvg] = useState<string>('');
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    ensureInit()
      .then((mermaid) => mermaid.render(`mermaid-${id}`, chart))
      .then(({ svg }) => {
        if (active) setSvg(svg);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [chart, id]);

  if (error) {
    return (
      <div className="my-5 rounded-lg border border-red-200 bg-red-50 p-4 dark:border-red-900 dark:bg-red-950/30">
        <Text type="danger">Mermaid 图表渲染失败，请检查语法。</Text>
        <pre className="mt-2 overflow-x-auto text-xs">{chart}</pre>
      </div>
    );
  }
  if (!svg)
    return (
      <div className="my-5 text-center">
        <Spin />
      </div>
    );
  // mermaid 生成的 SVG 用 dangerouslySetInnerHTML 注入：内容来自作者自己的文章，
  // 且 securityLevel=strict 已关闭脚本与交互，安全边界可接受。
  const html = { __html: svg };
  return (
    <div
      ref={ref}
      className="my-5 overflow-x-auto rounded-lg border border-[color:var(--border)] bg-white p-4 dark:bg-slate-900"
      {...{ dangerouslySetInnerHTML: html }}
    />
  );
}
