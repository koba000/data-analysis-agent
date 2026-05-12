"""Step 0 connection verification per PLAN.md §4.

Endpoint is an Azure AI Foundry v1 endpoint
(`https://<project>.services.ai.azure.com/openai/v1`) which speaks the OpenAI
v1 API directly with API-key auth. Client = `agent_framework_openai.OpenAIChatClient`
wrapping `openai.AsyncOpenAI(base_url=AZURE_OPENAI_ENDPOINT)`.

Stages:
  A) Plain LLM call.
  B) Hosted Code Interpreter via MAF Agent (run on both deployments).
  C) File upload + analysis via CI.

Run from repo root after preparing backend/.venv (see PLAN §4.0):
    source backend/.venv/bin/activate
    python scripts/verify_connection.py
"""

from __future__ import annotations

import asyncio
import os
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from openai import AsyncOpenAI

REPO_ROOT = Path(__file__).resolve().parent.parent
BACKEND_ENV = REPO_ROOT / "backend" / ".env"
SAMPLE_CSV = REPO_ROOT / "sample_data" / "sales_data.csv"

load_dotenv(BACKEND_ENV)


@dataclass
class StageResult:
    name: str
    ok: bool
    detail: str = ""


@dataclass
class Report:
    results: list[StageResult] = field(default_factory=list)

    def add(self, r: StageResult) -> None:
        self.results.append(r)
        marker = "OK" if r.ok else "FAILED"
        line = f"[{r.name}] {marker}"
        if r.detail:
            line += f": {r.detail}"
        print(line, flush=True)


def _required_env(*keys: str) -> dict[str, str]:
    missing = [k for k in keys if not os.getenv(k)]
    if missing:
        raise RuntimeError(f"Missing env vars: {', '.join(missing)} (check backend/.env)")
    return {k: os.environ[k] for k in keys}


def _truncate(s: str, n: int = 200) -> str:
    s = s.replace("\n", " ")
    return s if len(s) <= n else s[: n - 1] + "…"


def _make_async_openai() -> AsyncOpenAI:
    env = _required_env("AZURE_OPENAI_ENDPOINT", "AZURE_OPENAI_API_KEY")
    return AsyncOpenAI(api_key=env["AZURE_OPENAI_API_KEY"], base_url=env["AZURE_OPENAI_ENDPOINT"])


def _looks_like_ci_was_used(resp: Any) -> bool:
    """Heuristic: scan response messages/contents for code_interpreter content types."""
    try:
        for msg in getattr(resp, "messages", []) or []:
            for c in getattr(msg, "contents", []) or []:
                t = getattr(c, "type", "")
                if "code_interpreter" in str(t):
                    return True
    except Exception:
        pass
    return False


# ---------------------------------------------------------------------------
# Stage A: plain LLM call
# ---------------------------------------------------------------------------

async def stage_a(deployment: str) -> StageResult:
    from agent_framework_openai import OpenAIChatClient

    raw = _make_async_openai()
    try:
        client = OpenAIChatClient(model=deployment, async_client=raw)
        agent = client.as_agent(instructions="You are a terse assistant.")
        resp = await agent.run("Say hello in one word.")
        text = (resp.text or "").strip()
        if not text:
            return StageResult("A", False, f"deployment={deployment} empty response")
        return StageResult("A", True, f"deployment={deployment} reply='{_truncate(text, 80)}'")
    except Exception as e:
        return StageResult("A", False, f"deployment={deployment} {type(e).__name__}: {_truncate(str(e), 240)}")
    finally:
        await raw.close()


# ---------------------------------------------------------------------------
# Stage B: Code Interpreter
# ---------------------------------------------------------------------------

async def stage_b(deployment: str) -> StageResult:
    from agent_framework_openai import OpenAIChatClient

    raw = _make_async_openai()
    try:
        client = OpenAIChatClient(model=deployment, async_client=raw)
        ci_tool = OpenAIChatClient.get_code_interpreter_tool()
        agent = client.as_agent(
            instructions="You always use Python (the code interpreter tool) for any computation.",
            tools=[ci_tool],
        )
        resp = await agent.run("Use Python to compute the 10th Fibonacci number and print it.")
        text = resp.text or ""
        tool_called = _looks_like_ci_was_used(resp)
        if "55" not in text:
            return StageResult(
                "B",
                False,
                f"deployment={deployment} '55' not in answer; tool_used={tool_called}; reply='{_truncate(text, 160)}'",
            )
        return StageResult(
            "B",
            True,
            f"deployment={deployment} tool_used={tool_called}; reply='{_truncate(text, 100)}'",
        )
    except Exception as e:
        return StageResult("B", False, f"deployment={deployment} {type(e).__name__}: {_truncate(str(e), 240)}")
    finally:
        await raw.close()


# ---------------------------------------------------------------------------
# Stage C: File upload + analysis
# ---------------------------------------------------------------------------

async def stage_c(deployment: str) -> StageResult:
    from agent_framework_openai import OpenAIChatClient

    if not SAMPLE_CSV.exists():
        return StageResult("C", False, f"sample CSV not found: {SAMPLE_CSV}")

    raw = _make_async_openai()
    file_id: str | None = None
    try:
        # NOTE: Foundry v1 rejects purpose='user_data' for .csv (only txt/md/pdf/json).
        # purpose='assistants' is accepted and works with the code interpreter tool.
        with SAMPLE_CSV.open("rb") as f:
            uploaded = await raw.files.create(file=f, purpose="assistants")
        file_id = uploaded.id

        client = OpenAIChatClient(model=deployment, async_client=raw)
        ci_tool = OpenAIChatClient.get_code_interpreter_tool(file_ids=[file_id])
        agent = client.as_agent(
            instructions=(
                "You analyze CSV files using the Python code interpreter. "
                "Always read the file via pandas and answer based on actual data."
            ),
            tools=[ci_tool],
        )
        resp = await agent.run(
            "Read the CSV and tell me the number of rows and columns, plus the column names."
        )
        text = resp.text or ""
        tool_called = _looks_like_ci_was_used(resp)
        rows_ok = "1702" in text or "1,702" in text
        cols_ok = "13" in text
        if not (rows_ok and cols_ok):
            return StageResult(
                "C",
                False,
                f"deployment={deployment} expected '1702' & '13'; tool_used={tool_called}; reply='{_truncate(text, 240)}'",
            )
        return StageResult(
            "C",
            True,
            f"deployment={deployment} tool_used={tool_called}; reply='{_truncate(text, 200)}'",
        )
    except Exception as e:
        return StageResult("C", False, f"deployment={deployment} {type(e).__name__}: {_truncate(str(e), 240)}")
    finally:
        if file_id:
            try:
                await raw.files.delete(file_id)
            except Exception:
                pass
        await raw.close()


# ---------------------------------------------------------------------------
# Driver
# ---------------------------------------------------------------------------

async def main() -> int:
    if not BACKEND_ENV.exists():
        print(f"backend/.env not found at {BACKEND_ENV}", file=sys.stderr)
        return 2

    mini = os.getenv("AZURE_OPENAI_DEPLOYMENT_GPT5_4_MINI")
    full = os.getenv("AZURE_OPENAI_DEPLOYMENT_GPT5_4")
    default_dep = os.getenv("DEFAULT_MODEL_DEPLOYMENT") or mini or full
    if not default_dep:
        print("No deployment configured (set AZURE_OPENAI_DEPLOYMENT_GPT5_4_MINI / GPT5_4).", file=sys.stderr)
        return 2

    report = Report()

    print(f"=== Stage A: plain LLM (deployment={default_dep}) ===", flush=True)
    report.add(await stage_a(default_dep))

    print(f"\n=== Stage B: Code Interpreter (deployment={default_dep}) ===", flush=True)
    report.add(await stage_b(default_dep))

    # Per §4.4, also confirm Stage B on the other deployment.
    other = full if default_dep == mini else mini
    if other and other != default_dep:
        print(f"\n=== Stage B (confirm other deployment={other}) ===", flush=True)
        report.add(await stage_b(other))

    print(f"\n=== Stage C: file upload + analysis (deployment={default_dep}) ===", flush=True)
    report.add(await stage_c(default_dep))

    print("\n========== SUMMARY ==========", flush=True)
    all_ok = all(r.ok for r in report.results)
    for r in report.results:
        marker = "OK" if r.ok else "FAILED"
        print(f"  [{r.name}] {marker}: {r.detail}")

    if all_ok:
        print("\n>> Adopt MAF client: agent_framework_openai.OpenAIChatClient")
        print("   (with openai.AsyncOpenAI(base_url=AZURE_OPENAI_ENDPOINT))")

    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
