export type ReasoningEffort = "low" | "medium" | "high";

export type ConfigResponse = {
  deployments: { gpt5_4: string; gpt5_4_mini: string };
  default_model: string;
  default_reasoning_effort: ReasoningEffort;
};

export type UploadResponse = {
  filename: string;
  file_id: string;
  size_bytes: number;
};

export type SettingsResponse = {
  ok: boolean;
  model: string;
  reasoning_effort: ReasoningEffort;
};

// SSE event payloads (PLAN.md §7).
export type SseEvent =
  | { type: "reasoning_delta"; turn_id: string; text: string }
  | { type: "code_input_delta"; turn_id: string; exec_id: string; code: string }
  | { type: "code_exec_started"; turn_id: string; exec_id: string }
  | {
      type: "code_output";
      turn_id: string;
      exec_id: string;
      stream: "stdout" | "stderr";
      text: string;
    }
  | {
      type: "code_exec_finished";
      turn_id: string;
      exec_id: string;
      status: "ok" | "error";
    }
  | { type: "image_created"; turn_id: string; figure_id: string; mime: string }
  | { type: "text_delta"; turn_id: string; text: string }
  | { type: "done"; turn_id: string; figure_ids: string[] }
  | { type: "error"; turn_id: string; message: string };

// UI state types for thinking pane items.
export type ExecBlock = {
  kind: "exec";
  execId: string;
  code: string; // accumulated from code_input_delta
  outputs: { stream: "stdout" | "stderr"; text: string }[];
  status: "running" | "ok" | "error";
};

export type ReasoningBlock = {
  kind: "reasoning";
  text: string; // accumulated
};

export type ImageBlock = {
  kind: "image";
  figureId: string;
};

export type ErrorBlock = {
  kind: "error";
  message: string;
};

export type ThinkingBlock = ExecBlock | ReasoningBlock | ImageBlock | ErrorBlock;

export type Turn = {
  turnId: string;
  userMessage: string;
  assistantText: string;
  figureIds: string[];
  thinking: ThinkingBlock[];
  inProgress: boolean;
  hadError: boolean;
};
