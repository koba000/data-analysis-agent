"use client";

import { useEffect, useRef, useState } from "react";
import { highlightPython } from "@/lib/highlight";

type Props = {
  code: string;
  status: "running" | "ok" | "error";
};

export function CodeBlock({ code, status }: Props) {
  const [html, setHtml] = useState<string>("");
  const tokenRef = useRef(0);

  useEffect(() => {
    if (!code) {
      setHtml("");
      return;
    }
    const my = ++tokenRef.current;
    let cancelled = false;
    highlightPython(code)
      .then((h) => {
        if (cancelled || tokenRef.current !== my) return;
        setHtml(h);
      })
      .catch(() => {
        // ignore — keep plain fallback
      });
    return () => {
      cancelled = true;
    };
  }, [code]);

  const borderClr =
    status === "error"
      ? "border-err/60"
      : status === "running"
      ? "border-accent-muted/60"
      : "border-ink-600";

  return (
    <div
      className={`shiki-block rounded-md border ${borderClr} bg-ink-900/70 overflow-hidden`}
    >
      <div className="flex items-center justify-between border-b border-ink-700 px-3 py-1 text-[10.5px] uppercase tracking-wide text-ink-300">
        <span className="font-medium text-ink-200">code interpreter · python</span>
        <StatusBadge status={status} />
      </div>
      {html ? (
        <div dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <pre className="m-0 px-3.5 py-3 text-[12.5px] leading-[1.55] text-ink-100">
          <code>{code || " "}</code>
        </pre>
      )}
    </div>
  );
}

function StatusBadge({ status }: { status: "running" | "ok" | "error" }) {
  if (status === "running") {
    return (
      <span className="inline-flex items-center gap-1.5 text-accent">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
        running
      </span>
    );
  }
  if (status === "error") {
    return (
      <span className="inline-flex items-center gap-1.5 text-err">
        <span className="h-1.5 w-1.5 rounded-full bg-err" />
        error
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-ok">
      <span className="h-1.5 w-1.5 rounded-full bg-ok" />
      done
    </span>
  );
}
