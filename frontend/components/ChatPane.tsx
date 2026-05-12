"use client";

import { useEffect, useRef } from "react";
import { useStore } from "@/lib/store";
import type { Turn } from "@/lib/types";
import { FigureImg } from "./FigureImg";
import { Markdown } from "./Markdown";

export function ChatPane() {
  const turns = useStore((s) => s.turns);
  const fileId = useStore((s) => s.fileId);
  const filename = useStore((s) => s.filename);
  const error = useStore((s) => s.error);

  const scrollRef = useRef<HTMLDivElement>(null);
  const lastSnapshot = useRef<string>("");
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    // Auto-scroll to bottom on new content.
    const snap = turns
      .map((t) => `${t.turnId}:${t.assistantText.length}:${t.figureIds.length}`)
      .join("|");
    if (snap !== lastSnapshot.current) {
      lastSnapshot.current = snap;
      el.scrollTop = el.scrollHeight;
    }
  }, [turns]);

  return (
    <div className="flex flex-1 min-h-0 flex-col">
      <div className="flex items-center justify-between border-b border-ink-800 bg-ink-900/40 px-4 py-2.5 text-[13px] font-semibold uppercase tracking-[0.18em] text-ink-100">
        <span>CHAT</span>
      </div>
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto px-4 py-4">
        {!fileId && (
          <div className="grid h-full place-items-center">
            <EmptyChat />
          </div>
        )}
        {fileId && turns.length === 0 && (
          <div className="grid h-full place-items-center">
            <FirstQuestionHint filename={filename ?? ""} />
          </div>
        )}
        <div className="mx-auto flex max-w-3xl flex-col gap-5">
          {turns.map((t) => (
            <TurnView key={t.turnId} turn={t} />
          ))}
          {error && (
            <div className="rounded-md border border-err/40 bg-err/10 px-3 py-2 text-xs text-err">
              {error}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function TurnView({ turn }: { turn: Turn }) {
  return (
    <div className="flex flex-col gap-3">
      <UserBubble text={turn.userMessage} />
      <AssistantBubble turn={turn} />
    </div>
  );
}

function UserBubble({ text }: { text: string }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-accent/15 px-4 py-2.5 text-sm text-ink-100">
        {text}
      </div>
    </div>
  );
}

function AssistantBubble({ turn }: { turn: Turn }) {
  const hasContent = turn.assistantText.length > 0 || turn.figureIds.length > 0;
  return (
    <div className="flex justify-start">
      <div className="relative max-w-[92%] rounded-2xl rounded-bl-md border border-ink-800 bg-ink-850/80 px-4 py-3 text-sm text-ink-100">
        {!hasContent && turn.inProgress && <TypingDots />}
        {turn.assistantText && <Markdown source={turn.assistantText} />}
        {turn.figureIds.length > 0 && (
          <div className="mt-3 flex flex-col gap-3">
            {turn.figureIds.map((fid) => (
              <FigureImg key={fid} figureId={fid} />
            ))}
          </div>
        )}
        {turn.hadError && (
          <div className="mt-2 rounded-md border border-err/40 bg-err/10 px-2 py-1 text-xs text-err">
            このターンでエラーが発生しました。詳細は右ペインを確認してください。
          </div>
        )}
        {turn.inProgress && hasContent && (
          <div className="absolute bottom-2 right-3">
            <BlinkingCursor />
          </div>
        )}
      </div>
    </div>
  );
}

function TypingDots() {
  return (
    <div className="flex items-center gap-1.5 py-1">
      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-ink-400" />
      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-ink-400 [animation-delay:120ms]" />
      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-ink-400 [animation-delay:240ms]" />
    </div>
  );
}

function BlinkingCursor() {
  return (
    <span className="ml-1 inline-block h-3.5 w-[2px] -translate-y-[1px] animate-pulse bg-accent align-middle" />
  );
}

function EmptyChat() {
  return (
    <div className="max-w-md text-center">
      <div className="mb-3 text-base font-semibold text-ink-100">
        CSV / Excel をアップロードして開始
      </div>
      <p className="text-sm text-ink-300">
        画面上部の「ファイルをアップロード」から CSV / Excel を選択してください。
        アップロードが完了すると、自然言語でデータ分析を依頼できます。
      </p>
    </div>
  );
}

function FirstQuestionHint({ filename }: { filename: string }) {
  return (
    <div className="max-w-md text-center">
      <div className="mb-2 text-sm text-ink-300">
        <span className="text-ok">●</span> {filename || "ファイル"} を読み込みました
      </div>
      <div className="text-base font-semibold text-ink-100">最初の質問を送ってみましょう</div>
      <div className="mt-3 grid gap-2 text-left">
        <Suggestion text="データの概要を教えて" />
        <Suggestion text="2024年の月次売上推移を可視化して" />
        <Suggestion text="数値項目の相関を分析して" />
      </div>
    </div>
  );
}

function Suggestion({ text }: { text: string }) {
  return (
    <div className="rounded-md border border-ink-800 bg-ink-850 px-3 py-2 text-sm text-ink-200">
      <span className="text-ink-400">› </span>
      {text}
    </div>
  );
}
