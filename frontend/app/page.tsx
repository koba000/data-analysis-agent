"use client";

import { useEffect } from "react";
import { ChatPane } from "@/components/ChatPane";
import { Composer } from "@/components/Composer";
import { Header } from "@/components/Header";
import { ThinkingPane } from "@/components/ThinkingPane";
import { useStore } from "@/lib/store";

export default function Page() {
  const init = useStore((s) => s.init);
  const sessionId = useStore((s) => s.sessionId);
  const status = useStore((s) => s.status);
  const error = useStore((s) => s.error);

  useEffect(() => {
    void init();
  }, [init]);

  return (
    <main className="flex h-screen flex-col bg-ink-950">
      <Header />
      {!sessionId && status === "loading" && (
        <div className="grid flex-1 place-items-center text-sm text-ink-300">
          セッションを準備中…
        </div>
      )}
      {!sessionId && status === "error" && (
        <div className="grid flex-1 place-items-center px-4">
          <div className="max-w-md rounded-md border border-err/40 bg-err/10 p-4 text-sm text-err">
            <div className="mb-1 font-semibold">起動に失敗しました</div>
            <div className="text-ink-200 whitespace-pre-wrap">{error}</div>
            <div className="mt-2 text-xs text-ink-300">
              backend (http://localhost:8000) が起動しているか確認してください。
            </div>
          </div>
        </div>
      )}
      {sessionId && (
        <div className="grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="flex min-h-0 min-w-0 flex-col">
            <ChatPane />
            <Composer />
          </div>
          <div className="hidden min-h-0 min-w-0 flex-col lg:flex">
            <ThinkingPane />
          </div>
        </div>
      )}
    </main>
  );
}
