"use client";

import { useState } from "react";
import { useStore } from "@/lib/store";

export function Composer() {
  const [value, setValue] = useState("");
  const send = useStore((s) => s.sendMessage);
  const cancel = useStore((s) => s.cancelStream);
  const status = useStore((s) => s.status);
  const fileId = useStore((s) => s.fileId);

  const streaming = status === "streaming";
  const disabled = !fileId || streaming || status === "loading";

  const submit = async () => {
    const v = value.trim();
    if (!v || disabled) return;
    setValue("");
    await send(v);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter (no shift) sends; Shift+Enter inserts newline.
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
  };

  const placeholder = fileId
    ? "データに関する質問を入力 (Enter で送信、Shift+Enter で改行)"
    : "先にファイルをアップロードしてください";

  return (
    <div className="shrink-0 border-t border-ink-800 bg-ink-900/80 p-3 backdrop-blur">
      <div className="flex items-end gap-2 rounded-lg border border-ink-700 bg-ink-850 p-2 focus-within:border-accent">
        <textarea
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={onKeyDown}
          rows={2}
          placeholder={placeholder}
          disabled={disabled}
          className="min-h-[44px] max-h-[200px] flex-1 resize-y bg-transparent px-2 py-1.5 text-sm text-ink-100 placeholder:text-ink-400 focus:outline-none disabled:opacity-50"
        />
        {streaming ? (
          <button
            type="button"
            onClick={cancel}
            aria-label="停止"
            title="停止"
            className="grid h-10 w-10 self-end place-items-center rounded-md border border-err/40 bg-err/10 text-err hover:bg-err/20"
          >
            <StopIcon />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void submit()}
            disabled={disabled || !value.trim()}
            aria-label="送信"
            title="送信"
            className="grid h-10 w-10 self-end place-items-center rounded-md bg-accent text-ink-950 hover:bg-accent/90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <SendIcon />
          </button>
        )}
      </div>
    </div>
  );
}

function SendIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      aria-hidden="true"
      fill="currentColor"
    >
      <path d="M6 4.5v15l13-7.5L6 4.5z" />
    </svg>
  );
}

function StopIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="14"
      height="14"
      aria-hidden="true"
      fill="currentColor"
    >
      <rect x="6" y="6" width="12" height="12" rx="1.5" />
    </svg>
  );
}
