"""Translate MAF stream updates into our SSE event payloads (see PLAN.md §7).

MAF emits the same code-interpreter content multiple times during a stream:
- `response.output_item.added` with type=code_interpreter_call → empty shadow
  tool_call + tool_result Contents (with no code / no outputs yet).
- `response.code_interpreter_call_code.delta` → one tool_call Content per code chunk.
- `response.code_interpreter_call_code.done` → one tool_call Content carrying
  the full accumulated code (duplicating the deltas).
- `response.output_item.done` with type=code_interpreter_call → a tool_call
  (with the full code) and a tool_result (with the log/image outputs).

We collapse this back into the PLAN spec by:
- Emitting `code_exec_started` on the first non-empty delta.
- Streaming deltas, but suppressing the duplicate "full code" copy on
  `.code.done` once we've already streamed deltas for that exec.
- Emitting `code_output` + `code_exec_finished` only from the `output_item.done`
  result Content (the one that actually has the outputs).
- Resolving CI-generated images by fetching the container file referenced in
  the `container_file_citation` text annotation, storing PNG bytes on the
  session, and emitting `image_created` with our own `figure_id`.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any, AsyncIterator

from agent_framework import AgentResponseUpdate
from openai import AsyncOpenAI

from app.services.session_store import Session


def _sse(payload: dict[str, Any]) -> str:
    return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"


@dataclass
class _ExecState:
    started_emitted: bool = False
    finished_emitted: bool = False
    delta_count: int = 0
    code_logs: list[str] = field(default_factory=list)


def _raw_event_type(content: Any) -> str:
    raw = getattr(content, "raw_representation", None)
    return getattr(raw, "type", "") or ""


def _content_call_id(content: Any) -> str:
    addl = getattr(content, "additional_properties", None) or {}
    return (
        addl.get("item_id")
        or getattr(content, "call_id", None)
        or "ci"
    )


async def stream_to_sse(
    updates: AsyncIterator[AgentResponseUpdate],
    *,
    session: Session,
    turn_id: str,
    raw_client: AsyncOpenAI,
) -> AsyncIterator[str]:
    exec_state: dict[str, _ExecState] = {}
    seen_container_files: set[tuple[str, str]] = set()
    figure_ids_in_turn: list[str] = []

    async for update in updates:
        # Capture conversation_id from the raw ChatResponseUpdate.
        raw = getattr(update, "raw_representation", None)
        if raw is not None:
            conv = getattr(raw, "conversation_id", None)
            if conv:
                session.conversation_id = conv

        for content in update.contents or []:
            ctype = content.type
            raw_type = _raw_event_type(content)

            if ctype == "text_reasoning":
                text = getattr(content, "text", "") or ""
                if text:
                    yield _sse({"type": "reasoning_delta", "turn_id": turn_id, "text": text})
                continue

            if ctype == "code_interpreter_tool_call":
                exec_id = _content_call_id(content)
                state = exec_state.setdefault(exec_id, _ExecState())
                inputs = getattr(content, "inputs", None) or []
                code_chunks = [getattr(i, "text", "") or "" for i in inputs]
                code_text = "".join(code_chunks)

                if not code_text:
                    # Shadow tool_call from `output_item.added`: nothing to stream yet.
                    continue

                # Skip the duplicate full-code emission from `.code.done`/`output_item.done`
                # when we've already streamed at least one delta for this exec.
                is_full_code_replay = raw_type in (
                    "response.code_interpreter_call_code.done",
                    "response.output_item.done",
                )
                if is_full_code_replay and state.delta_count > 0:
                    continue

                if not state.started_emitted:
                    state.started_emitted = True
                    yield _sse({
                        "type": "code_exec_started",
                        "turn_id": turn_id,
                        "exec_id": exec_id,
                    })

                state.delta_count += 1
                yield _sse({
                    "type": "code_input_delta",
                    "turn_id": turn_id,
                    "exec_id": exec_id,
                    "code": code_text,
                })
                continue

            if ctype == "code_interpreter_tool_result":
                exec_id = _content_call_id(content)
                state = exec_state.setdefault(exec_id, _ExecState())
                outputs = getattr(content, "outputs", None) or []
                # We only act on the final result (the one with outputs). The
                # shadow result from `output_item.added` has none and is ignored.
                # Note: a code call can legitimately produce no outputs (e.g. silent
                # cell). In that case the only result-Content emitted is on
                # `output_item.done`, so trigger off raw_type instead.
                if not outputs and raw_type != "response.output_item.done":
                    continue

                if not state.started_emitted:
                    state.started_emitted = True
                    yield _sse({
                        "type": "code_exec_started",
                        "turn_id": turn_id,
                        "exec_id": exec_id,
                    })

                for out in outputs:
                    if getattr(out, "type", None) == "text":
                        log_text = getattr(out, "text", "") or ""
                        if log_text:
                            yield _sse({
                                "type": "code_output",
                                "turn_id": turn_id,
                                "exec_id": exec_id,
                                "stream": "stdout",
                                "text": log_text,
                            })

                # Status: from the raw item if present. Foundry uses "completed"
                # for success; treat anything else with "error".
                raw_item = getattr(content, "raw_representation", None)
                status_val = getattr(raw_item, "status", None)
                status = "ok"
                if status_val and status_val not in ("completed",):
                    status = "error"

                if not state.finished_emitted:
                    state.finished_emitted = True
                    yield _sse({
                        "type": "code_exec_finished",
                        "turn_id": turn_id,
                        "exec_id": exec_id,
                        "status": status,
                    })
                continue

            if ctype == "text":
                # Handle inline container_file_citation annotations (CI images).
                annotations = getattr(content, "annotations", None) or []
                for ann in annotations:
                    if not isinstance(ann, dict):
                        continue
                    addl = ann.get("additional_properties") or {}
                    container_id = addl.get("container_id")
                    file_id = ann.get("file_id")
                    if not (container_id and file_id):
                        continue
                    key = (container_id, file_id)
                    if key in seen_container_files:
                        continue
                    seen_container_files.add(key)
                    try:
                        png_bytes = await _download_container_file(
                            raw_client, container_id, file_id
                        )
                    except Exception as e:  # noqa: BLE001
                        yield _sse({
                            "type": "error",
                            "turn_id": turn_id,
                            "message": f"failed to fetch figure: {e}",
                        })
                        continue
                    figure_id, is_new = session.register_figure(container_id, file_id, png_bytes)
                    if is_new:
                        figure_ids_in_turn.append(figure_id)
                        yield _sse({
                            "type": "image_created",
                            "turn_id": turn_id,
                            "figure_id": figure_id,
                            "mime": "image/png",
                        })

                text = getattr(content, "text", "") or ""
                if text:
                    yield _sse({"type": "text_delta", "turn_id": turn_id, "text": text})
                continue

            # Other content types are not surfaced.

    # Flush a synthetic `code_exec_finished` for any exec we started but didn't
    # explicitly finish. MAF's streaming pipeline doesn't surface a CI tool_result
    # Content when there are no logs to deliver (outputs come back only through
    # the non-streaming response, or when `include=['code_interpreter_call.outputs']`
    # is set on the request — and even then, only sometimes), but the stream as a
    # whole completing implies the CI call did too.
    for exec_id, state in exec_state.items():
        if state.started_emitted and not state.finished_emitted:
            yield _sse({
                "type": "code_exec_finished",
                "turn_id": turn_id,
                "exec_id": exec_id,
                "status": "ok",
            })
            state.finished_emitted = True

    yield _sse({"type": "done", "turn_id": turn_id, "figure_ids": figure_ids_in_turn})


async def _download_container_file(
    client: AsyncOpenAI, container_id: str, file_id: str
) -> bytes:
    resp = await client.containers.files.content.retrieve(file_id, container_id=container_id)
    if hasattr(resp, "aread"):
        data = await resp.aread()
        return data  # type: ignore[no-any-return]
    if hasattr(resp, "read"):
        maybe = resp.read()
        if hasattr(maybe, "__await__"):
            return await maybe  # type: ignore[no-any-return]
        return maybe  # type: ignore[return-value]
    if hasattr(resp, "content"):
        return resp.content  # type: ignore[no-any-return]
    raise RuntimeError("unexpected container file response type")
