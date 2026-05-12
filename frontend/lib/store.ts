import { create } from "zustand";
import {
  createSession as apiCreateSession,
  deleteSession as apiDeleteSession,
  fetchConfig,
  patchSettings,
  uploadFile,
} from "./api";
import { streamChat } from "./sse";
import type {
  ConfigResponse,
  ExecBlock,
  ReasoningBlock,
  ReasoningEffort,
  SseEvent,
  ThinkingBlock,
  Turn,
} from "./types";

type Status = "idle" | "loading" | "streaming" | "error";

type State = {
  config: ConfigResponse | null;
  sessionId: string | null;
  filename: string | null;
  fileId: string | null;
  model: string | null;
  reasoningEffort: ReasoningEffort;
  turns: Turn[];
  status: Status;
  error: string | null;

  init: () => Promise<void>;
  resetSession: () => Promise<void>;
  uploadFile: (file: File) => Promise<void>;
  sendMessage: (message: string) => Promise<void>;
  cancelStream: () => void;
  setModel: (model: string) => Promise<void>;
  setReasoningEffort: (effort: ReasoningEffort) => Promise<void>;
};

let activeCancel: (() => void) | null = null;

export const useStore = create<State>((set, get) => ({
  config: null,
  sessionId: null,
  filename: null,
  fileId: null,
  model: null,
  reasoningEffort: "low",
  turns: [],
  status: "idle",
  error: null,

  init: async () => {
    if (get().config) return;
    set({ status: "loading", error: null });
    try {
      const cfg = await fetchConfig();
      const { session_id } = await apiCreateSession();
      set({
        config: cfg,
        sessionId: session_id,
        model: cfg.default_model,
        reasoningEffort: cfg.default_reasoning_effort,
        status: "idle",
      });
    } catch (e) {
      set({ status: "error", error: (e as Error).message });
    }
  },

  resetSession: async () => {
    if (activeCancel) {
      activeCancel();
      activeCancel = null;
    }
    const { sessionId, config } = get();
    if (sessionId) {
      try {
        await apiDeleteSession(sessionId);
      } catch {
        // best-effort
      }
    }
    set({
      sessionId: null,
      filename: null,
      fileId: null,
      turns: [],
      status: "loading",
      error: null,
      model: config?.default_model ?? null,
      reasoningEffort: config?.default_reasoning_effort ?? "low",
    });
    try {
      const { session_id } = await apiCreateSession();
      set({ sessionId: session_id, status: "idle" });
    } catch (e) {
      set({ status: "error", error: (e as Error).message });
    }
  },

  uploadFile: async (file: File) => {
    const sid = get().sessionId;
    if (!sid) return;
    set({ status: "loading", error: null });
    try {
      const res = await uploadFile(sid, file);
      set({
        filename: res.filename,
        fileId: res.file_id,
        turns: [],
        status: "idle",
      });
    } catch (e) {
      set({ status: "error", error: (e as Error).message });
    }
  },

  sendMessage: async (message: string) => {
    const { sessionId, status } = get();
    if (!sessionId) return;
    if (status === "streaming") return;

    // Optimistic user message + placeholder assistant turn. The real turn_id
    // arrives in the first SSE event and we reconcile via tail-of-turns.
    const placeholderId = `pending-${Date.now()}`;
    const newTurn: Turn = {
      turnId: placeholderId,
      userMessage: message,
      assistantText: "",
      figureIds: [],
      thinking: [],
      inProgress: true,
      hadError: false,
    };
    set((s) => ({
      turns: [...s.turns, newTurn],
      status: "streaming",
      error: null,
    }));

    const handle = streamChat(
      sessionId,
      message,
      (e) => applyEvent(e, placeholderId, set, get),
      (err) => {
        set((s) => ({
          turns: s.turns.map((t) =>
            t.turnId === placeholderId
              ? { ...t, inProgress: false, hadError: true }
              : t,
          ),
          status: "error",
          error: err.message,
        }));
      },
    );
    activeCancel = handle.cancel;
    await handle.done;
    activeCancel = null;

    // Finalize any still-in-progress turn (e.g. abort with no `done`).
    set((s) => {
      const last = s.turns[s.turns.length - 1];
      if (last && last.inProgress) {
        return {
          turns: s.turns.map((t, i) =>
            i === s.turns.length - 1 ? { ...t, inProgress: false } : t,
          ),
          status: s.status === "streaming" ? "idle" : s.status,
        };
      }
      return s.status === "streaming" ? { status: "idle" } : {};
    });
  },

  cancelStream: () => {
    if (activeCancel) {
      activeCancel();
      activeCancel = null;
    }
  },

  setModel: async (model: string) => {
    const sid = get().sessionId;
    if (!sid) return;
    set({ model });
    try {
      const r = await patchSettings(sid, { model });
      set({ model: r.model });
    } catch (e) {
      set({ error: (e as Error).message });
    }
  },

  setReasoningEffort: async (effort: ReasoningEffort) => {
    const sid = get().sessionId;
    if (!sid) return;
    set({ reasoningEffort: effort });
    try {
      const r = await patchSettings(sid, { reasoning_effort: effort });
      set({ reasoningEffort: r.reasoning_effort });
    } catch (e) {
      set({ error: (e as Error).message });
    }
  },
}));

type SetFn = (
  fn: (s: State) => Partial<State> | State,
) => void;
type GetFn = () => State;

function applyEvent(
  e: SseEvent,
  placeholderId: string,
  set: SetFn,
  _get: GetFn,
) {
  set((s) => {
    const turns = s.turns.slice();
    // Locate the current turn. After the first event we rewrite its id to the
    // server-issued turn_id; placeholder lookup falls back to "the tail turn".
    let idx = turns.findIndex(
      (t) => t.turnId === placeholderId || t.turnId === e.turn_id,
    );
    if (idx < 0) idx = turns.length - 1;
    if (idx < 0) return s;
    const t = { ...turns[idx] };
    if (t.turnId === placeholderId) t.turnId = e.turn_id;
    t.thinking = t.thinking.slice();

    switch (e.type) {
      case "reasoning_delta": {
        const last = t.thinking[t.thinking.length - 1];
        if (last && last.kind === "reasoning") {
          const merged: ReasoningBlock = { ...last, text: last.text + e.text };
          t.thinking[t.thinking.length - 1] = merged;
        } else {
          t.thinking.push({ kind: "reasoning", text: e.text });
        }
        break;
      }
      case "code_exec_started": {
        // Pre-create an exec block if not already present from the first delta.
        const existing = findExec(t.thinking, e.exec_id);
        if (existing < 0) {
          t.thinking.push({
            kind: "exec",
            execId: e.exec_id,
            code: "",
            outputs: [],
            status: "running",
          });
        }
        break;
      }
      case "code_input_delta": {
        const i = findExec(t.thinking, e.exec_id);
        if (i >= 0) {
          const block = t.thinking[i] as ExecBlock;
          t.thinking[i] = { ...block, code: block.code + e.code };
        } else {
          t.thinking.push({
            kind: "exec",
            execId: e.exec_id,
            code: e.code,
            outputs: [],
            status: "running",
          });
        }
        break;
      }
      case "code_output": {
        const i = findExec(t.thinking, e.exec_id);
        if (i >= 0) {
          const block = t.thinking[i] as ExecBlock;
          t.thinking[i] = {
            ...block,
            outputs: [...block.outputs, { stream: e.stream, text: e.text }],
          };
        }
        break;
      }
      case "code_exec_finished": {
        const i = findExec(t.thinking, e.exec_id);
        if (i >= 0) {
          const block = t.thinking[i] as ExecBlock;
          t.thinking[i] = {
            ...block,
            status: e.status === "ok" ? "ok" : "error",
          };
        }
        break;
      }
      case "image_created": {
        t.thinking.push({ kind: "image", figureId: e.figure_id });
        if (!t.figureIds.includes(e.figure_id)) {
          t.figureIds = [...t.figureIds, e.figure_id];
        }
        break;
      }
      case "text_delta": {
        t.assistantText = t.assistantText + e.text;
        break;
      }
      case "error": {
        t.thinking.push({ kind: "error", message: e.message });
        t.hadError = true;
        break;
      }
      case "done": {
        // Merge figure_ids the server announced (idempotent).
        for (const fid of e.figure_ids) {
          if (!t.figureIds.includes(fid)) t.figureIds = [...t.figureIds, fid];
        }
        t.inProgress = false;
        turns[idx] = t;
        return { turns, status: "idle" };
      }
    }

    turns[idx] = t;
    return { turns };
  });
}

function findExec(blocks: ThinkingBlock[], execId: string): number {
  for (let i = blocks.length - 1; i >= 0; i--) {
    const b = blocks[i];
    if (b.kind === "exec" && b.execId === execId) return i;
  }
  return -1;
}
