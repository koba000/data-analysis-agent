"use client";

import { useRef } from "react";
import { useStore } from "@/lib/store";
import type { ReasoningEffort } from "@/lib/types";

export function Header() {
  const config = useStore((s) => s.config);
  const filename = useStore((s) => s.filename);
  const model = useStore((s) => s.model);
  const reasoningEffort = useStore((s) => s.reasoningEffort);
  const status = useStore((s) => s.status);
  const setModel = useStore((s) => s.setModel);
  const setReasoning = useStore((s) => s.setReasoningEffort);
  const upload = useStore((s) => s.uploadFile);
  const reset = useStore((s) => s.resetSession);

  const inputRef = useRef<HTMLInputElement>(null);

  const onPickFile = () => inputRef.current?.click();
  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (f) await upload(f);
  };

  const disabledForStream = status === "streaming";

  return (
    <header className="flex items-center justify-between gap-4 border-b border-ink-800 bg-ink-900/70 px-5 py-3.5 backdrop-blur">
      <div className="flex items-center gap-4 min-w-0">
        <div className="text-[17px] font-semibold leading-none tracking-[-0.01em] text-ink-50">
          AI Data Workspace
        </div>
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onPickFile}
            disabled={disabledForStream}
            className="rounded-md border border-ink-700 bg-ink-850 px-3 py-1.5 text-xs text-ink-100 hover:border-accent-muted hover:bg-ink-800 disabled:opacity-50"
          >
            {filename ? "ファイルを差し替え" : "ファイルをアップロード"}
          </button>
          <input
            ref={inputRef}
            type="file"
            accept=".csv,.xlsx,.xls"
            className="hidden"
            onChange={onFile}
          />
          {filename && (
            <span
              className="ml-1 inline-flex items-center gap-1.5 truncate rounded-md bg-ink-800 px-2.5 py-1 text-xs text-ink-200"
              title={filename}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-ok" />
              <span className="truncate max-w-[280px]">{filename}</span>
            </span>
          )}
        </div>
      </div>

      <div className="flex items-center gap-3">
        <ModelSelect
          deployments={config?.deployments}
          value={model}
          onChange={setModel}
          disabled={disabledForStream}
        />
        <EffortSelect
          value={reasoningEffort}
          onChange={setReasoning}
          disabled={disabledForStream}
        />
        <button
          type="button"
          onClick={() => {
            if (
              window.confirm(
                "セッションをリセットしますか? アップロード済みファイルと会話履歴は破棄されます。",
              )
            ) {
              void reset();
            }
          }}
          disabled={disabledForStream}
          className="rounded-md border border-ink-700 bg-ink-850 px-3 py-1.5 text-xs text-ink-200 hover:border-err/60 hover:text-err disabled:opacity-50"
        >
          新しいセッション
        </button>
      </div>
    </header>
  );
}

function ModelSelect({
  deployments,
  value,
  onChange,
  disabled,
}: {
  deployments: { gpt5_4: string; gpt5_4_mini: string } | undefined;
  value: string | null;
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  return (
    <label className="flex items-center gap-2 text-xs text-ink-300">
      <span className="uppercase tracking-wide">Model</span>
      <select
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled || !deployments}
        className="rounded-md border border-ink-700 bg-ink-850 px-2 py-1.5 text-xs text-ink-100 focus:border-accent focus:outline-none disabled:opacity-50"
      >
        {deployments ? (
          <>
            <option value={deployments.gpt5_4_mini}>
              {deployments.gpt5_4_mini}
            </option>
            <option value={deployments.gpt5_4}>{deployments.gpt5_4}</option>
          </>
        ) : (
          <option value="">…</option>
        )}
      </select>
    </label>
  );
}

function EffortSelect({
  value,
  onChange,
  disabled,
}: {
  value: ReasoningEffort;
  onChange: (v: ReasoningEffort) => void;
  disabled?: boolean;
}) {
  const opts: ReasoningEffort[] = ["low", "medium", "high"];
  return (
    <label className="flex items-center gap-2 text-xs text-ink-300">
      <span className="uppercase tracking-wide">Effort</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as ReasoningEffort)}
        disabled={disabled}
        className="rounded-md border border-ink-700 bg-ink-850 px-2 py-1.5 text-xs text-ink-100 focus:border-accent focus:outline-none disabled:opacity-50"
      >
        {opts.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    </label>
  );
}
