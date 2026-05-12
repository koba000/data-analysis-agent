import { API_BASE } from "./api";
import type { SseEvent } from "./types";

export type StreamHandle = {
  cancel: () => void;
  done: Promise<void>;
};

/**
 * POST /api/sessions/{id}/chat と SSE をストリーミング。
 * EventSource は GET のみなので fetch + ReadableStream で実装する。
 */
export function streamChat(
  sessionId: string,
  message: string,
  onEvent: (e: SseEvent) => void,
  onError?: (e: Error) => void,
): StreamHandle {
  const controller = new AbortController();

  const done = (async () => {
    let resp: Response;
    try {
      resp = await fetch(`${API_BASE}/api/sessions/${sessionId}/chat`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "text/event-stream" },
        body: JSON.stringify({ message }),
        signal: controller.signal,
      });
    } catch (e) {
      if (controller.signal.aborted) return;
      onError?.(e as Error);
      return;
    }

    if (!resp.ok || !resp.body) {
      let detail = "";
      try {
        detail = await resp.text();
      } catch {
        // ignore
      }
      onError?.(new Error(`HTTP ${resp.status}${detail ? `: ${detail}` : ""}`));
      return;
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";

    try {
      for (;;) {
        const { done: readerDone, value } = await reader.read();
        if (readerDone) break;
        buf += decoder.decode(value, { stream: true });
        // SSE frames are separated by a blank line ("\n\n").
        for (;;) {
          const idx = buf.indexOf("\n\n");
          if (idx < 0) break;
          const frame = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          dispatchFrame(frame, onEvent);
        }
      }
      // Flush any trailing frame without the final \n\n (server reliably emits
      // it, but be defensive).
      buf += decoder.decode();
      if (buf.trim()) dispatchFrame(buf, onEvent);
    } catch (e) {
      if (controller.signal.aborted) return;
      onError?.(e as Error);
    }
  })();

  return {
    cancel: () => controller.abort(),
    done,
  };
}

function dispatchFrame(frame: string, onEvent: (e: SseEvent) => void) {
  // A frame may contain multiple `data:` lines; the spec says to concatenate.
  const lines = frame.split("\n");
  const dataLines: string[] = [];
  for (const line of lines) {
    if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).replace(/^\s/, ""));
    }
  }
  if (dataLines.length === 0) return;
  const payload = dataLines.join("\n");
  try {
    const parsed = JSON.parse(payload) as SseEvent;
    onEvent(parsed);
  } catch {
    // Malformed frame — ignore rather than crash the stream.
  }
}
