import type {
  ConfigResponse,
  ReasoningEffort,
  SettingsResponse,
  UploadResponse,
} from "./types";

export const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE?.replace(/\/+$/, "") ?? "http://localhost:8000";

async function jsonOrThrow<T>(r: Response): Promise<T> {
  if (!r.ok) {
    let detail = "";
    try {
      const j = (await r.json()) as { detail?: string };
      detail = j.detail ?? "";
    } catch {
      try {
        detail = await r.text();
      } catch {
        // ignore
      }
    }
    throw new Error(`HTTP ${r.status}${detail ? `: ${detail}` : ""}`);
  }
  return (await r.json()) as T;
}

export async function fetchConfig(): Promise<ConfigResponse> {
  return jsonOrThrow<ConfigResponse>(await fetch(`${API_BASE}/api/config`));
}

export async function createSession(): Promise<{ session_id: string }> {
  return jsonOrThrow(
    await fetch(`${API_BASE}/api/sessions`, { method: "POST" }),
  );
}

export async function deleteSession(sessionId: string): Promise<void> {
  const r = await fetch(`${API_BASE}/api/sessions/${sessionId}`, {
    method: "DELETE",
  });
  if (!r.ok && r.status !== 404) {
    throw new Error(`HTTP ${r.status}`);
  }
}

export async function uploadFile(
  sessionId: string,
  file: File,
): Promise<UploadResponse> {
  const fd = new FormData();
  fd.append("file", file);
  const r = await fetch(`${API_BASE}/api/sessions/${sessionId}/upload`, {
    method: "POST",
    body: fd,
  });
  return jsonOrThrow<UploadResponse>(r);
}

export async function patchSettings(
  sessionId: string,
  body: { model?: string; reasoning_effort?: ReasoningEffort },
): Promise<SettingsResponse> {
  return jsonOrThrow<SettingsResponse>(
    await fetch(`${API_BASE}/api/sessions/${sessionId}/settings`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

export function figureUrl(sessionId: string, figureId: string): string {
  return `${API_BASE}/api/sessions/${sessionId}/figures/${figureId}`;
}
