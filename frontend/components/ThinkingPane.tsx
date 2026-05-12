"use client";

import { useEffect, useMemo, useRef } from "react";
import { useStore } from "@/lib/store";
import type {
  ExecBlock,
  ImageBlock,
  ThinkingBlock,
  Turn,
} from "@/lib/types";
import { CodeBlock } from "./CodeBlock";
import { FigureImg } from "./FigureImg";
import { Markdown } from "./Markdown";

export function ThinkingPane() {
  const turns = useStore((s) => s.turns);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [turns]);

  return (
    <div className="flex h-full min-h-0 flex-col border-l border-ink-800 bg-ink-900/30">
      <div className="flex items-center justify-between border-b border-ink-800 bg-ink-900/40 px-4 py-2.5 text-[13px] font-semibold uppercase tracking-[0.18em] text-ink-100">
        <span>PROCESS</span>
        <span className="text-[11px] font-normal tracking-normal normal-case text-ink-400">
          reasoning summary · code · output · figures
        </span>
      </div>
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4">
        {turns.length === 0 && (
          <div className="grid h-full place-items-center text-center text-sm text-ink-400">
            ここにモデルの推論要約と Code Interpreter のコード/実行結果が時系列で表示されます。
          </div>
        )}
        <div className="flex flex-col gap-6">
          {turns.map((t, i) => (
            <TurnSection key={t.turnId} turn={t} index={i + 1} />
          ))}
        </div>
      </div>
    </div>
  );
}

type Group =
  | { kind: "thought"; text: string }
  | { kind: "exec"; block: ExecBlock }
  | { kind: "image"; block: ImageBlock }
  | { kind: "error"; message: string };

function groupBlocks(blocks: ThinkingBlock[]): Group[] {
  const groups: Group[] = [];
  let thoughtBuffer: string[] = [];
  const flushThought = () => {
    const text = thoughtBuffer.join("\n\n").trim();
    thoughtBuffer = [];
    if (text) groups.push({ kind: "thought", text });
  };
  for (const b of blocks) {
    if (b.kind === "reasoning") {
      if (b.text.trim()) thoughtBuffer.push(b.text);
      continue;
    }
    // Any non-reasoning block flushes the current thought group.
    flushThought();
    if (b.kind === "exec") {
      groups.push({ kind: "exec", block: b });
    } else if (b.kind === "image") {
      groups.push({ kind: "image", block: b });
    } else if (b.kind === "error") {
      groups.push({ kind: "error", message: b.message });
    }
  }
  flushThought();
  return groups;
}

function TurnSection({ turn, index }: { turn: Turn; index: number }) {
  const groups = useMemo(() => groupBlocks(turn.thinking), [turn.thinking]);

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center gap-2 text-xs text-ink-400">
        <span className="rounded-md bg-ink-800 px-1.5 py-0.5 font-medium text-ink-200">
          turn #{index}
        </span>
        <span className="truncate text-ink-300">{turn.userMessage}</span>
        {turn.inProgress && (
          <span className="ml-auto flex items-center gap-1.5 text-accent">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
            <span>processing</span>
          </span>
        )}
      </div>

      <div className="flex flex-col gap-3">
        {groups.length === 0 && !turn.inProgress && (
          <div className="text-xs italic text-ink-400">
            (このターンでは思考/コード実行はありませんでした)
          </div>
        )}
        {groups.map((g, i) => {
          if (g.kind === "thought") {
            return <ThoughtGroup key={`th-${i}`} text={g.text} />;
          }
          if (g.kind === "exec") {
            return <ExecGroup key={`ex-${i}`} block={g.block} />;
          }
          if (g.kind === "image") {
            return <FigureImg key={`im-${i}`} figureId={g.block.figureId} />;
          }
          return (
            <div
              key={`er-${i}`}
              className="rounded-md border border-err/40 bg-err/10 px-3 py-2 text-xs text-err"
            >
              {g.message}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function ThoughtGroup({ text }: { text: string }) {
  return (
    <details
      open
      className="rounded-md border border-ink-800 bg-ink-900/60 [&[open]>summary>.chev]:rotate-90"
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-1.5 text-[11px] uppercase tracking-wide text-ink-300 hover:text-ink-100">
        <span className="chev inline-block transition-transform text-ink-500">
          ▶
        </span>
        <span className="font-medium text-ink-200">思考</span>
      </summary>
      <div className="border-t border-ink-800 px-3 py-2 text-ink-200">
        <Markdown source={text} />
      </div>
    </details>
  );
}

function ExecGroup({ block }: { block: ExecBlock }) {
  const isError = block.status === "error";
  const isRunning = block.status === "running";
  return (
    <details
      open={isError}
      className="rounded-md border border-ink-800 bg-ink-900/40 [&[open]>summary>.chev]:rotate-90"
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-1.5 text-xs text-ink-200 hover:text-ink-100">
        <span className="flex items-center gap-2">
          <span className="chev inline-block transition-transform text-ink-500">
            ▶
          </span>
          <span className="font-medium">コード</span>
        </span>
        <ExecStatusBadge status={block.status} />
      </summary>
      <div className="border-t border-ink-800 px-3 py-2 flex flex-col gap-2">
        <CodeBlock code={block.code} status={block.status} />
        {block.outputs.length > 0 && (
          <div className="rounded-md border border-ink-800 bg-ink-900/60">
            <div className="border-b border-ink-800 px-3 py-1 text-[10.5px] uppercase tracking-wide text-ink-300">
              {block.outputs.some((o) => o.stream === "stderr")
                ? "stdout / stderr"
                : "stdout"}
            </div>
            <pre className="m-0 max-h-[280px] overflow-auto px-3 py-2 text-[12px] leading-[1.5] text-ink-100 whitespace-pre-wrap">
              {block.outputs
                .map((o) =>
                  o.stream === "stderr" ? `[stderr] ${o.text}` : o.text,
                )
                .join("\n")}
            </pre>
          </div>
        )}
        {isRunning && block.outputs.length === 0 && (
          <div className="text-[11px] italic text-ink-400 px-1">実行中…</div>
        )}
      </div>
    </details>
  );
}

function ExecStatusBadge({ status }: { status: "running" | "ok" | "error" }) {
  if (status === "running") {
    return (
      <span className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-accent">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
        running
      </span>
    );
  }
  if (status === "error") {
    return (
      <span className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-err">
        <span className="h-1.5 w-1.5 rounded-full bg-err" />
        error
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-ok">
      <span className="h-1.5 w-1.5 rounded-full bg-ok" />
      done
    </span>
  );
}
