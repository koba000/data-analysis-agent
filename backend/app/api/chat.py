"""Chat (SSE) endpoint."""

from __future__ import annotations

import json
import uuid
from typing import AsyncIterator

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse

from app.agents.analyst import build_agent
from app.models.schemas import ChatRequest
from app.services.openai_client import get_async_openai
from app.services.session_store import Session, get_session_store
from app.streaming.sse_events import stream_to_sse

router = APIRouter(prefix="/api/sessions", tags=["chat"])


def _sse_error(turn_id: str, message: str) -> str:
    return f"data: {json.dumps({'type': 'error', 'turn_id': turn_id, 'message': message}, ensure_ascii=False)}\n\n"


def _sse_done(turn_id: str) -> str:
    return f"data: {json.dumps({'type': 'done', 'turn_id': turn_id, 'figure_ids': []}, ensure_ascii=False)}\n\n"


@router.post("/{session_id}/chat")
async def chat(session_id: str, body: ChatRequest) -> StreamingResponse:
    session = get_session_store().get(session_id)
    if session is None:
        raise HTTPException(status_code=404, detail="session not found")

    turn_id = f"t_{uuid.uuid4().hex[:8]}"

    async def event_stream() -> AsyncIterator[str]:
        # Serialize concurrent turns on the same session — Responses API
        # rejects parallel writes to one server-side conversation.
        emitted_done = False
        async with session.lock:
            try:
                async for sse in _run_turn(session, body.message, turn_id):
                    if '"type": "done"' in sse:
                        emitted_done = True
                    yield sse
            except Exception as e:  # noqa: BLE001
                yield _sse_error(turn_id, f"{type(e).__name__}: {e}")
            finally:
                if not emitted_done:
                    yield _sse_done(turn_id)

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
        },
    )


_JP_USER_PREFACE = (
    "[出力言語の強制指示] 以降の回答、および reasoning summary (思考過程の要約) を含む"
    "すべての出力を日本語で記述してください。英語で要約しないこと。\n\n"
    "[ユーザーの質問]\n"
)


async def _run_turn(session: Session, message: str, turn_id: str) -> AsyncIterator[str]:
    agent = build_agent(session)

    run_options: dict[str, object] = {}
    if session.conversation_id:
        run_options["conversation_id"] = session.conversation_id

    # The Responses API reasoning summarizer often ignores the system prompt's
    # language directive. Repeating it inside the user message biases the
    # internal summarizer much more reliably.
    augmented = _JP_USER_PREFACE + message
    stream = agent.run(augmented, stream=True, options=run_options)  # type: ignore[arg-type]
    async for sse in stream_to_sse(
        stream,
        session=session,
        turn_id=turn_id,
        raw_client=get_async_openai(),
    ):
        yield sse
