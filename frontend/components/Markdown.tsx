"use client";

import { useEffect, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { highlightPython } from "@/lib/highlight";

type Props = {
  source: string;
};

export function Markdown({ source }: Props) {
  return (
    <div className="markdown text-sm leading-relaxed text-ink-100">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {source}
      </ReactMarkdown>
    </div>
  );
}

const components: Components = {
  h1: ({ children }) => (
    <h1 className="mt-4 mb-2 text-base font-semibold text-ink-100">{children}</h1>
  ),
  h2: ({ children }) => (
    <h2 className="mt-3.5 mb-2 text-[15px] font-semibold text-ink-100">{children}</h2>
  ),
  h3: ({ children }) => (
    <h3 className="mt-3 mb-1.5 text-sm font-semibold text-ink-100">{children}</h3>
  ),
  p: ({ children }) => <p className="my-2 first:mt-0 last:mb-0">{children}</p>,
  ul: ({ children }) => (
    <ul className="my-2 list-disc space-y-0.5 pl-5">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="my-2 list-decimal space-y-0.5 pl-5">{children}</ol>
  ),
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="text-accent underline-offset-2 hover:underline"
    >
      {children}
    </a>
  ),
  strong: ({ children }) => (
    <strong className="font-semibold text-ink-100">{children}</strong>
  ),
  em: ({ children }) => <em className="italic">{children}</em>,
  blockquote: ({ children }) => (
    <blockquote className="my-2 border-l-2 border-ink-700 pl-3 text-ink-300">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="my-3 border-ink-800" />,
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto">
      <table className="border-collapse text-xs">{children}</table>
    </div>
  ),
  thead: ({ children }) => (
    <thead className="bg-ink-800/60 text-ink-200">{children}</thead>
  ),
  th: ({ children }) => (
    <th className="border border-ink-700 px-2 py-1 text-left font-medium">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="border border-ink-800 px-2 py-1 align-top">{children}</td>
  ),
  code: ({ className, children, ...props }) => {
    // react-markdown v9: `inline` prop has been dropped; we detect block code
    // by the presence of a `language-*` className that remark sets on fenced
    // code. Inline code never carries that className.
    const text = String(children ?? "").replace(/\n$/, "");
    const isBlock = /(^|\s)language-/.test(className ?? "");
    if (!isBlock) {
      return (
        <code className="rounded bg-ink-800 px-1 text-[12.5px] text-ink-100">
          {text}
        </code>
      );
    }
    const lang = (className ?? "").match(/language-([\w+-]+)/)?.[1] ?? "";
    return <MarkdownCodeBlock code={text} lang={lang} />;
  },
  pre: ({ children }) => <>{children}</>,
};

function MarkdownCodeBlock({ code, lang }: { code: string; lang: string }) {
  const [html, setHtml] = useState<string>("");
  useEffect(() => {
    let cancelled = false;
    // Only python is currently bundled in the shiki highlighter.
    if (lang === "python" || lang === "py") {
      highlightPython(code)
        .then((h) => {
          if (!cancelled) setHtml(h);
        })
        .catch(() => {});
    } else {
      setHtml("");
    }
    return () => {
      cancelled = true;
    };
  }, [code, lang]);

  if (html) {
    return (
      <div
        className="shiki-block my-2 overflow-hidden rounded-md border border-ink-700 bg-ink-900/70"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }
  return (
    <pre className="my-2 overflow-x-auto rounded-md border border-ink-700 bg-ink-900/70 px-3 py-2 text-[12.5px] leading-[1.55] text-ink-100">
      <code>{code}</code>
    </pre>
  );
}
