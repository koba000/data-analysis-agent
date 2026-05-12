# Data Analysis Agent — 実装計画

---

## このドキュメントの読み方 (for Claude Code)

- セクション順に上から実装すること。
- 各 Step に **完了条件** が定義されている。次の Step に進む前に必ず満たす。
- **§4 Step 0 (接続確認) を最初に必ず実施する**。Step 0 では検証スクリプトを 1 本動かし、Foundry 接続・Code Interpreter・ファイル分析が通ることを確認する。
- MAF (`agent-framework`) は API シグネチャが版間で変動する。本書は **意図と契約** を示す。クラス名・引数名は §3.1 (採用クライアント) と現行ドキュメントを参照すること。
- 実装は `backend/` を完走させてから `frontend/` に進む。Phase 1 完了の定義 = **§13 の 13 ケース (Q1–Q10 + M1–M3)** が curl + pytest で通る状態。
- `docs/test_cases.md` の「想定エージェント」「期待ツール」セクションは本書では適用しない。**テストの仕様は §13 を参照すること**。

---

## 1. 概要

### 1.1 何を作るか
CSV / Excel をアップロードして、自然言語で「前処理 → 集計 → 分析 → 可視化 → 要約」までを会話で実行できるワークスペース型アプリ。LLM の思考と実行 Python コードがユーザーから見える 2 ペイン UI を持つ。

### 1.2 設計の核
- **単一の Microsoft Agent Framework `Agent` + Hosted Code Interpreter** で完結させる (具体的なクラス・呼び出しは §3.1 参照)。
- Agent は pandas / numpy / matplotlib などを Code Interpreter のサンドボックスで自由に実行する。
- アップロードされた CSV / Excel は Foundry の Files API 経由で CI の `/mnt/data/` に配置される。
- セッションごとに Responses API のサーバ側会話 ID を 1 つ保持。データ・中間変数 (df 等)・図の状態は会話に紐づき、ターンを跨いで永続。

### 1.3 スコープ
**内**:
- 1 ファイル / セッション
- メモリ上のみ (永続化なし、プロセス再起動で揮発)
- Azure OpenAI GPT-5.4 / GPT-5.4-mini (デフォルト 5.4-mini)
- `reasoning_effort` 切替 (low / medium / high、デフォルト low)。UI 上は **プルダウン (`<select>`)** でモデル選択と統一する
- 思考過程・コード実行のストリーミング配信
- アシスタントの最終回答は **Markdown でレンダリング** (見出し / リスト / インラインコード / コードブロック / テーブル / リンク)
- 右ペイン (思考過程) では **Responses API の reasoning summary** を中心に表示し、生成されたコードと stdout は折り畳みで参照可能にする

**外**:
- 認証、マルチテナント
- 複数ファイル結合、DB / ベクトルストア連携
- モデル切替以外の詳細パラメータ調整

---

## 2. アーキテクチャ

```
[Next.js FE]  ──REST + SSE──▶  [FastAPI BE]
                                     │
                                     ├─ Session Store (in-memory)
                                     │   - conversation_id (Responses API)
                                     │   - file_id (uploaded)
                                     │   - figure registry (PNG bytes)
                                     │
                                     └─ MAF Agent (OpenAIChatClient.as_agent)
                                         + Hosted Code Interpreter tool
                                                │
                                                ▼
                                  [Azure AI Foundry v1 endpoint]
                                  (gpt-5.4 / 5.4-mini + CI)
```

---

## 3. 技術スタック

### Backend
| 領域 | 採用 |
|---|---|
| 言語 | Python 3.11+ |
| Web | FastAPI + uvicorn[standard] |
| エージェント | `agent-framework` + `agent-framework-openai` (Microsoft Agent Framework GA 1.3.x 系) |
| AOAI SDK | `openai` (`AsyncOpenAI` を `base_url` 指定で使う。§3.1 参照) |
| ファイル処理 | pandas, openpyxl (アップロード時の検査のみ。本格的な分析処理は CI 内で) |
| 設定 | Pydantic v2, python-dotenv |
| テスト | pytest, httpx |
| パッケージ管理 | uv 推奨 |

> `agent-framework-azure-ai` は **使わない**。本プロジェクトの AOAI 接続先は Azure AI Foundry の v1 エンドポイント (OpenAI 互換) で、素の `OpenAIChatClient` で叩ける。

### 3.1 採用クライアントと API 表面 (Step 0 で確定済み)

接続先エンドポイントは Azure AI Foundry の v1 形式
(`https://<project>.services.ai.azure.com/openai/v1`) で、OpenAI v1 API を API キー認証で直接話せる。クラシック `*.openai.azure.com` 経路ではないため、MAF 側も Azure 専用クライアントではなく **`OpenAIChatClient`** を使う。

```python
from openai import AsyncOpenAI
from agent_framework_openai import OpenAIChatClient

raw = AsyncOpenAI(api_key=API_KEY, base_url=AZURE_OPENAI_ENDPOINT)
client = OpenAIChatClient(model=DEPLOYMENT_NAME, async_client=raw)

# Code Interpreter ツール (file_ids は省略可)
ci_tool = OpenAIChatClient.get_code_interpreter_tool(file_ids=[FILE_ID])

# Agent
agent = client.as_agent(instructions=SYSTEM_PROMPT, tools=[ci_tool])
resp = await agent.run("...")            # 1ショット
async for upd in agent.run_stream(...):  # ストリーミング
    ...
```

主要な対応関係:
| 概念 | クラス / 呼び出し |
|---|---|
| エージェント | `agent_framework.Agent`、または `client.as_agent(...)` で生成 |
| Hosted Code Interpreter | `OpenAIChatClient.get_code_interpreter_tool(file_ids=[...])` |
| メッセージ | `agent_framework.Message` |
| コンテンツ | `agent_framework.Content` (`.from_text`, `.from_hosted_file(file_id)` 等) |
| ファイルアップロード | `AsyncOpenAI.files.create(file=..., purpose="assistants")` |

ファイルアップロードの `purpose` は **`"assistants"` を使う**。`"user_data"` は Foundry v1 で `.csv` を弾く (`.txt/.md/.pdf/.json` のみ許可される) ため不可。

### 3.2 実装上のキモ (Phase 1 で得た知見、後続ターン用)

ここは「MAF/Foundry を素で叩いたとき詰まったポイント」だけを集める。コード読み起こさずに済むよう、症状 → 原因 → 採用解を short form で残す。

1. **会話継続 (multi-turn)** — `agent.run(message, stream=True, options={"conversation_id": session.conversation_id})` で前ターンの response を引き継ぐ。`OpenAIChatClient` 側は `conv_*` プレフィックスなら `conversation`、`resp_*` なら `previous_response_id` に自動振り分けする (該当: `_chat_client.py:1296-1305`)。これを使うために agent の `default_options` に **`store=True`** を必ず入れる。これがないと server-side に保存されず conversation_id が取れない。
2. **`reasoning_effort` の渡し方** — `default_options={"reasoning": {"effort": "low|medium|high"}}` で渡す。`reasoning_effort=` というキー名で直接渡してはいけない (Responses API 仕様)。
3. **`include` パラメータ** — `default_options.include=["code_interpreter_call.outputs"]` を立てると CI の logs/画像参照が `output_item.added` イベントに同梱で返る…はずだが、現状 MAF の streaming パーサは `response.output_item.done` で `code_interpreter_call` を再 parse しないため、ストリーム中に CI 結果 Content が来ないことがある (MAF 1.3.0 で確認)。code_exec_finished はこの限界を回避するために合成する (項目 6)。
4. **CI が生成した PNG の取り出し** — Foundry はストリーム中の text content に `container_file_citation` 注釈を載せて来る (`additional_properties.container_id` + `file_id`)。本体ストリームには画像 bytes は乗らない。フェッチは **`raw_async_openai.containers.files.content.retrieve(file_id, container_id=...)`** を別 API 呼び出しで叩く。サーバ側で bytes を session.figures に蓄え、SSE には `figure_id` だけ流す (PLAN §1.5 の方針)。同じ (container_id, file_id) は dedup する。
5. **MAF が同じ CI コードを 2 回出力する** — `response.code_interpreter_call_code.delta` で逐次 delta、その後 `response.code_interpreter_call_code.done` で「全コードを 1 個の Content」として再送、さらに `output_item.done` でも同じ全コードを再送する場合がある (`_chat_client.py:2409-2433` のコメント参照)。フロントで code を accumulate する我々のような実装ではこれが重複表示の原因になるので、**delta を 1 件でも受けた exec_id については、以降の "full code replay" Content をスキップする**。
6. **`code_exec_finished` の合成** — MAF の streaming パーサは `code_interpreter_call` の outputs を Content として surface しない (項目 3 の制約)。PLAN §7 SSE が要求する `code_exec_started → code_exec_finished(status=ok)` のペアを満たすには、自前でステート管理する: 最初の非空 code delta で `started` 発行 → ストリーム末尾 (MAF iteration が終わったタイミング) で未終了の exec を `status=ok` で `finished` flush。CI 例外が起きた場合は status を `error` にしたいが、これも MAF が streaming で raise してくれないので、いまは best-effort の "ok flush" まで。
7. **長尺 CI の httpx タイムアウト** — `AsyncOpenAI(timeout=httpx.Timeout(connect=10, read=900, write=60, pool=10), max_retries=2)` 程度に上げる。SDK のデフォルトでは Q6/Q9 規模の CI 連発で `ReadTimeout('')` が散発する。
8. **同一セッションへの並行 chat 防止** — Responses API は同一 conversation への並行書き込みを拒否する。SessionStore に `asyncio.Lock` を持たせ、`/chat` ハンドラ全体を `async with session.lock:` で囲む。
9. **必ず `done` を吐く** — 例外パス・タイムアウト・どこかで MAF がコケた場合でも、SSE の最後には必ず `{"type":"done"}` を 1 件流す (FE が「待ち続け」状態にならないように)。`/chat` の `event_stream()` を `try/except/finally` で囲んで `emitted_done` フラグ管理。
10. **ファイル `purpose`** — 既出だが再掲: `"assistants"`。Foundry v1 は `"user_data"` で `.csv` を弾く。
11. **Excel は CSV 化してアップロード** — Foundry CI は `.xlsx` を直接読めない場合があり、`pd.read_excel` でサーバ側 parse → CSV bytes に変換して `files.create` するのが堅い。
12. **`app/api/chat.py` での `done` 判定** — `'"type": "done"' in sse` のような文字列マッチは、ユーザー入力がその文字列を含む場合に誤検出する。`json.loads` で parse して `event["type"] == "done"` と判定すること。
13. **`CodeBlock.tsx` のハイライト debounce** — ストリーミング delta ごとに shiki の `codeToHtml` を await すると長いコードで数百 ms × N 回の再ハイライトが走る。delta 着信時に 100ms 程度の debounce を入れると軽くなる。

### Frontend (Phase 2)
- Next.js 14+ (App Router) + TypeScript
- Tailwind CSS + shadcn/ui
- Zustand (状態管理)
- EventSource (SSE 受信)

---

## 4. Step 0: 接続確認 (必ず最初に実施)

実装に入る前に、以下 3 段階をスクリプトで確認する。**ここが通らない限り Phase 1 には進まない**。

### 4.0 前提: 仮想環境の準備
`backend/.venv` を作成し、検証スクリプトの依存だけ入れる。

```bash
mkdir -p backend && cd backend
uv venv .venv --python 3.11   # または python3.11 -m venv .venv
source .venv/bin/activate
uv pip install agent-framework agent-framework-openai python-dotenv openai
```

検証スクリプトは `scripts/verify_connection.py` に置き、リポジトリルートから `python scripts/verify_connection.py` で実行する。`.env` は `backend/.env` に配置し、スクリプトから `python-dotenv` で読み込む。

### 4.1 確認したいこと
1. Azure AI Foundry に GPT-5.4 / GPT-5.4-mini で接続できる。
2. これらのデプロイメントで Hosted Code Interpreter が利用可能。
3. MAF `Agent` からファイル付きで CI を呼び出して、Python コードが実行され、結果が返ってくる。

### 4.2 環境変数 (`.env`)

`backend/.env.example` として配置 (実値は `backend/.env`):

```bash
# Foundry v1 エンドポイント (OpenAI 互換, API キー認証)
AZURE_OPENAI_ENDPOINT=https://<your-project>.services.ai.azure.com/openai/v1
AZURE_OPENAI_API_KEY=...

AZURE_OPENAI_DEPLOYMENT_GPT5_4=gpt-5.4
AZURE_OPENAI_DEPLOYMENT_GPT5_4_MINI=gpt-5.4-mini
DEFAULT_MODEL_DEPLOYMENT=gpt-5.4-mini
DEFAULT_REASONING_EFFORT=low
```

`api_version` は不要 (Foundry v1 は OpenAI v1 API を直接話すため)。

### 4.3 検証スクリプト: `scripts/verify_connection.py`

3 段階を順に実行し、各段階の入出力 (送信メッセージ・ツール呼び出しの有無・最終回答抜粋) を標準出力にダンプする。クライアントは §3.1 の通り `OpenAIChatClient` で固定 (Foundry v1 では Responses/Assistants の API 分岐は無く、`OpenAIChatClient` が hosted tools を含む全機能を提供する)。

#### 段階 A: 純粋な LLM 呼び出し
- デフォルトデプロイメント (5.4-mini) に `"Say hello in one word."` を投げ、応答が返ることを確認。
- 失敗時: `AZURE_OPENAI_ENDPOINT` (末尾が `/openai/v1` か) / `AZURE_OPENAI_API_KEY` / デプロイメント名を疑う。

#### 段階 B: Code Interpreter ツールあり
- `OpenAIChatClient.as_agent(tools=[OpenAIChatClient.get_code_interpreter_tool()])` でエージェント構築。
- `"Use Python to compute the 10th Fibonacci number and print it."` を投げる。
- **期待**: ツール呼び出しが発生し、Python コードが実行され、回答に `55` が含まれる。
- 5.4-mini と 5.4 の両方で実行する (デフォルトは 5.4-mini、切替可能性を確認)。

#### 段階 C: ファイルアップロード + 分析
- `sample_data/sales_data.csv` を `AsyncOpenAI.files.create(file=..., purpose="assistants")` でアップロード (`purpose="user_data"` は Foundry v1 が CSV を拒否するので不可)。
- 返却された `file_id` を `get_code_interpreter_tool(file_ids=[file_id])` でツールに渡し、`"Read the CSV and tell me the number of rows and columns, plus the column names."` を投げる。
- **期待**: CI が `pandas.read_csv('/mnt/data/...')` を実行し、shape (`1702 行 × 13 列`) と列名が回答に含まれる。

### 4.4 完了条件
- 段階 A〜C すべて期待通り動作した。
- gpt-5.4-mini と gpt-5.4 の両デプロイメントで段階 B まで通った (5.4-mini をデフォルトとするが、5.4 への切替も可能であることを確認)。

### 4.5 失敗時の報告フォーマット
- スクリプトは各段階の成功/失敗を `[A] OK` / `[B] FAILED: <reason>` の形式で出力。
- 段階別の典型的な原因切り分け:
  - 段階 A 失敗: エンドポイント形式 (末尾 `/openai/v1`)、API キー、デプロイメント名を順に確認。
  - 段階 B 失敗: そのデプロイメントで Code Interpreter が有効か Foundry 側で確認。回答に `55` が無い場合はモデルが CI を呼ばずに推測している可能性 (instructions を強める)。
  - 段階 C 失敗: ファイル `purpose` が `"assistants"` か、`get_code_interpreter_tool(file_ids=[...])` に file_id が渡っているかを確認。

---

## 5. Phase 1: Backend 実装ステップ

### Step 1.1: プロジェクト初期化
- `backend/` 配下に Python 3.11+ のプロジェクトを作成 (3.11 / 3.12 いずれも可、3.11 を最小サポート)。
- **仮想環境は `backend/.venv` に作成し、以降の Python コマンド・テスト・起動はすべてこの venv を有効化した状態で実行する**:
  ```bash
  cd backend
  # uv を使う場合 (推奨):
  uv venv .venv --python 3.11
  source .venv/bin/activate
  uv pip install -e .

  # 素の venv を使う場合:
  python3.11 -m venv .venv
  source .venv/bin/activate
  pip install -e .
  ```
- `pyproject.toml` で依存固定 (fastapi, uvicorn[standard], python-multipart, agent-framework, agent-framework-openai, openai, pandas, openpyxl, pydantic, pydantic-settings, python-dotenv, pytest, httpx)。
- `.env.example` を §4.2 の内容で配置。
- `app/main.py` に FastAPI アプリ。`GET /health` のみ実装。
- `.gitignore` に `.venv/`, `.env`, `__pycache__/`, `.pytest_cache/` を追加。
- **完了条件**: `.venv` 有効化下で `uvicorn app.main:app --reload --port 8000` が起動し、`curl localhost:8000/health` が `{"status":"ok"}` を返す。

### Step 1.2: セッション管理
- `app/services/session_store.py` に in-memory な `SessionStore` を実装。
- `Session` の保持フィールド:
  - `id: str` (uuid)
  - `created_at: datetime`
  - `conversation_id: str | None` (会話履歴の継続用。Responses API では `previous_response_id` を用いるか、サーバ側 conversation を作成する。具体的な持ち方は Step 1.4 で MAF API を見て確定)
  - `file_id: str | None` (アップロードされた OpenAI ファイル ID)
  - `filename: str | None`
  - `model_deployment: str` (デフォルト 5.4-mini)
  - `reasoning_effort: Literal['low','medium','high']`
  - `figures: dict[str, bytes]` (figure_id → PNG bytes)
  - `lock: asyncio.Lock` (同セッションへの並行更新防止)
- `POST /api/sessions` → 新規 `Session` を作成し `session_id` 返却。
- `DELETE /api/sessions/{id}` → サーバ側のファイル等も削除した上で session 削除。
- **完了条件**: 上記 2 エンドポイントの単体テスト緑。

### Step 1.3: ファイルアップロード
- `POST /api/sessions/{id}/upload` (multipart/form-data, field 名: `file`)。
- 処理:
  1. 拡張子で CSV / Excel を判別。
  2. Excel は CI が直接読める想定。読めなければサーバ側で CSV に変換して送る。
  3. `AsyncOpenAI.files.create(file=..., purpose="assistants")` でアップロード。
  4. 返却された `file_id` を Session に保存。
- レスポンス: `{ "filename": "...", "file_id": "...", "size_bytes": ... }`
- **完了条件**: `sample_data/sales_data.csv` をアップロードして `file_id` が返り、Foundry 側のファイル一覧でも存在を確認できる。

### Step 1.4: エージェント構築
- `app/agents/analyst.py` に `build_agent(session: Session) -> Agent` を実装 (`agent_framework.Agent`)。
- 内部:
  - `app/services/openai_client.py` で `AsyncOpenAI(api_key=..., base_url=AZURE_OPENAI_ENDPOINT)` を生成し、それを `OpenAIChatClient(model=session.model_deployment, async_client=...)` にラップする。
  - `OpenAIChatClient.get_code_interpreter_tool(file_ids=[session.file_id] if session.file_id else None)` を tools に渡す。
  - システムプロンプト (§5.1) を `instructions=` に設定。
  - `reasoning_effort` をモデル設定として渡す (MAF の `default_options` / `ChatOptions` 経由)。
  - 併せて `default_options.reasoning.summary="auto"` を設定し、Responses API の reasoning summary を SSE に流せるようにする (右ペインの「思考」表示で使用)。
  - 会話履歴の継続: Responses API の会話 ID (`previous_response_id` または `conversation`) を session に保存し、次ターンで渡す。具体的な MAF API は実装時に現行ドキュメントで確認し、`session.conversation_id` フィールドにその値を保持する。
  - `file_id` は `get_code_interpreter_tool` 経由で CI に渡されるため、`/mnt/data/` 配下から読める。
- **完了条件**: 単体テストでエージェントを構築して `"What is 1+1?"` に答えられる。

#### 5.1 システムプロンプト

```
あなたはデータ分析アシスタントです。
ユーザーがアップロードしたファイル (/mnt/data/ に配置されている) を Python で読み、
分析・集計・可視化を行ってください。

【重要なルール】
- 必ず Code Interpreter (Python) でデータを操作してから回答すること。推測で答えない。
- ファイル読み込みは初回のみ。以降のターンでも同じ DataFrame を再利用する (変数名 df を推奨)。
- 可視化が必要なときは matplotlib で図を生成し、必ず savefig して保存する。
- 数値は具体的に示す (「だいたい」「いくつか」は避ける)。
- 列名・dtypes はコードで確認してから言及する。スキーマを思い込みで答えない。
- ユーザーは pandas に詳しくない可能性がある。専門用語は最小限に、結果は自然な日本語で要約する。
- 「フィルタを戻して」「リセット」と言われたら、df を初期状態に戻すコード (再 read_csv 等) を書く。
- エラーが出たら、原因を考えてコードを修正し再実行する。最終回答にエラーをそのまま投げない。
- 最終回答は Markdown (見出し / リスト / 表 / コードフェンス) で構造化して書く。
- 思考過程・推論の要約も含め、ユーザー向けの出力はすべて日本語で記述する。
```

### Step 1.5: チャット (SSE)
- `POST /api/sessions/{id}/chat` (body: `{ "message": "..." }`)
- レスポンス: `text/event-stream` (SSE)
- 実装:
  1. session の lock を取得。
  2. session から agent を取得 (なければ Step 1.4 の `build_agent` で初期化)。
  3. `agent.run_stream(...)` を呼び、ストリーミング update を受信。前ターンの `conversation_id` があれば渡し、レスポンスから返ってきた新しい conversation/response ID を session に保存する。
  4. MAF の各 update 種別を §7 の SSE イベントに変換して `yield`。
  5. CI が画像を生成した場合、image bytes を取得し session.figures に登録。クライアントには `figure_id` のみ返す (base64 を SSE に流さない)。
  6. 完了後 `done` イベントを送って終了。
- **完了条件**: `curl -N` で SSE が時系列に流れる。1 ターンに少なくとも `code_input_delta`、`code_output`、`text_delta`、`done` が含まれる。

### Step 1.6: 図の取得
- `GET /api/sessions/{id}/figures/{figure_id}` → `image/png` で返す。
- 該当 ID が無ければ 404。
- **完了条件**: SSE で `image_created` を受けた直後にこの URL を叩いて画像が取得できる。

### Step 1.7: 設定変更
- `PATCH /api/sessions/{id}/settings` (body: `{ "model"?: "gpt-5.4"|"gpt-5.4-mini", "reasoning_effort"?: "low"|"medium"|"high" }`)
- 次ターンから反映 (エージェントを次の `/chat` 呼び出し時に再構築するのが最も単純)。
- **完了条件**: `low` → `high` に変更後、同じ質問で reasoning に費やすトークンが増える / 応答時間が伸びる。

### Step 1.8: E2E テスト
- `tests/test_e2e.py` で **§13.2 の Q1–Q10 と §13.3 の M1–M3、合計 13 ケース** を実行する。
- 各テスト: SSE イベントを収集 → 「期待要素」「図の有無」「`code_exec` の発火」を assert。詳細は §13.4 のチェックリストに従う。
- マルチターンケースは同一 `session_id` を使い回し、`code_input_delta` の内容も検査対象に含める (再 `read_csv` の有無、T1 結果の展開有無など)。
- **完了条件**: 13 ケースすべてで `done` まで到達し、§13.4 のチェック項目をすべて満たす。

> **Phase 1 完了 = curl + pytest だけで §13 の 13 ケース (Q1–Q10 + M1–M3) すべてが緑になる状態。**

---

## 6. API 仕様

| Method | Path | Body / Query | Response |
|---|---|---|---|
| GET | `/health` | - | `{ "status": "ok" }` |
| GET | `/api/config` | - | `{ "deployments": { "gpt5_4", "gpt5_4_mini" }, "default_model", "default_reasoning_effort" }` |
| POST | `/api/sessions` | - | `{ "session_id": "..." }` |
| DELETE | `/api/sessions/{id}` | - | `{ "deleted": true }` |
| POST | `/api/sessions/{id}/upload` | multipart `file` | `{ "filename", "file_id", "size_bytes" }` |
| POST | `/api/sessions/{id}/chat` | `{ "message": "..." }` | SSE stream (§7) |
| GET | `/api/sessions/{id}/figures/{figure_id}` | - | `image/png` |
| PATCH | `/api/sessions/{id}/settings` | `{ "model"?, "reasoning_effort"? }` | `{ "ok": true }` |

---

## 7. SSE イベント仕様

共通フィールド:
- `type: string` (イベント種別)
- `turn_id: string` (同一質問内で一意)

### 7.1 イベント一覧

```jsonc
// LLM の reasoning summary (Responses API の reasoning.summary="auto" で取得)
{ "type": "reasoning_delta", "turn_id": "t1", "text": "..." }

// CI が実行する Python コード (生成中の delta)
{ "type": "code_input_delta", "turn_id": "t1", "exec_id": "e1", "code": "import pandas..." }

// CI のコード実行が開始
{ "type": "code_exec_started", "turn_id": "t1", "exec_id": "e1" }

// CI の標準出力 / 標準エラー
{ "type": "code_output", "turn_id": "t1", "exec_id": "e1",
  "stream": "stdout", "text": "..." }

// CI のコード実行完了
{ "type": "code_exec_finished", "turn_id": "t1", "exec_id": "e1",
  "status": "ok" }   // または "error"

// CI が画像を生成した
{ "type": "image_created", "turn_id": "t1",
  "figure_id": "fig_01", "mime": "image/png" }

// 最終回答テキスト (delta)
{ "type": "text_delta", "turn_id": "t1", "text": "..." }

// ターン終了
{ "type": "done", "turn_id": "t1", "figure_ids": ["fig_01"] }

// エラー
{ "type": "error", "turn_id": "t1", "message": "..." }
```

### 7.2 UI 描画ルール (Phase 2 用メモ)
- **左ペイン (チャット)**: `text_delta` を連結し、**Markdown としてレンダリング** する (見出し / リスト / 表 / コードフェンス / インラインコード)。`figure_ids` に含まれる図はバブル末尾に貼る。
- **右ペイン (思考 & 実行)**: モデルの reasoning summary を中心に表示する。
  - `reasoning_delta` を連結したテキストを「思考」セクションとして時系列で表示する (デフォルト展開)。これは Responses API の reasoning summary (`reasoning.summary="auto"` 設定で取得) を活用したもの。
  - 各コード実行は `<details>` の折り畳みで以下を入れ、デフォルトは閉じる:
    - 「コードを見る」: `code_input_delta` を蓄積したコードを shiki でハイライト表示。
    - 「実行結果を見る」: `code_output` の text を表示。
  - 画像 (`image_created`) は常時表示。
- `code_exec_finished.status === "error"` のときはそのブロックを赤系でマーキングし、対応するコードは自動展開する。

---

## 8. セッションとデータフロー

### 8.1 ライフサイクル
1. `POST /api/sessions` → session 作成 (まだ会話 ID は無い)。
2. `POST /upload` → ファイルを Foundry にアップロードし、`file_id` を session に保存。
3. 初回 `/chat` 呼び出し時:
   - `file_id` を `get_code_interpreter_tool(file_ids=[file_id])` で CI に紐付けたエージェントを構築し、Responses API を呼ぶ。
   - レスポンスから返る会話 ID (response_id / conversation_id) を session に保存。
4. 以降の `/chat` は前回の会話 ID を渡して呼び出す → 会話履歴と CI のサンドボックス状態が継続。
5. `DELETE /api/sessions/{id}` → session と関連リソース (file 等) を削除。

### 8.2 マルチターン文脈
- Responses API のサーバ側会話状態が履歴を保持するので、自前の履歴管理は不要。
- CI のサンドボックス状態も同じ会話に紐づくので、`df` 等の変数は次ターンでも生きている (§5.1 のプロンプトで「同じ df を再利用」と明示)。

### 8.3 「リセット」の扱い
- ユーザーが「データを最初の状態に戻して」と言ったら、エージェントが CI 内で再 `pd.read_csv(...)` するコードを書くことを期待。
- 完全リセットが必要なら、フロントから session を作り直す。

---

## 9. ディレクトリ構成

```
microsoft-agent-framework/
├── PLAN.md                       # 本書
├── docs/
│   └── test_cases.md             # テストケース (質問文・検証内容は有効、§13 も参照)
├── sample_data/
│   └── sales_data.csv
├── scripts/
│   ├── verify_connection.py      # §4 Step 0 検証スクリプト
│   └── generate_sample_data.py   # サンプル再生成
├── backend/
│   ├── pyproject.toml
│   ├── .env.example
│   ├── app/
│   │   ├── main.py               # FastAPI entry
│   │   ├── config.py             # 環境変数読み込み (pydantic-settings)
│   │   ├── api/
│   │   │   ├── sessions.py       # POST/DELETE /api/sessions
│   │   │   ├── upload.py         # POST /upload
│   │   │   ├── chat.py           # POST /chat (SSE)
│   │   │   ├── figures.py        # GET /figures
│   │   │   └── settings.py       # PATCH /settings
│   │   ├── agents/
│   │   │   └── analyst.py        # build_agent()
│   │   ├── services/
│   │   │   ├── session_store.py
│   │   │   └── openai_client.py  # AsyncOpenAI + OpenAIChatClient のファクトリ
│   │   ├── streaming/
│   │   │   └── sse_events.py     # MAF stream → SSE 変換
│   │   └── models/
│   │       └── schemas.py        # Pydantic
│   └── tests/
│       ├── test_session_store.py
│       ├── test_upload.py
│       ├── test_agent.py
│       └── test_e2e.py
└── frontend/                     # Phase 2 で作成
    ├── package.json
    ├── tsconfig.json
    ├── next.config.mjs
    ├── tailwind.config.ts
    ├── postcss.config.mjs
    ├── app/
    │   ├── layout.tsx
    │   ├── globals.css
    │   └── page.tsx              # 2 ペイン + ヘッダー + Composer + サイドパネル
    ├── components/
    │   ├── Header.tsx            # ファイル / Model select / Effort select / Reset
    │   ├── Composer.tsx          # 入力 + 送信 + 停止
    │   ├── ChatPane.tsx          # User/Assistant バブル (Markdown)
    │   ├── ThinkingPane.tsx      # reasoning summary + コード/出力 折り畳み
    │   ├── CodeBlock.tsx         # shiki ハイライト
    │   ├── Markdown.tsx          # react-markdown + remark-gfm
    │   └── FigureImg.tsx
    └── lib/
        ├── api.ts                # REST クライアント
        ├── sse.ts                # fetch + ReadableStream で SSE 受信
        ├── types.ts              # SSE / Turn / ThinkingBlock 型
        ├── highlight.ts          # shiki lazy init
        └── store.ts              # Zustand
```

---

## 10. エラーハンドリング方針 (MVP)

「最低限」だが、以下だけは silent fail させない:

| 起こりうる失敗 | ハンドリング |
|---|---|
| 環境変数未設定 / Foundry 接続不可 | 起動時に検出して fail-fast。ヘルスチェックでも検出可能に |
| ファイルアップロード失敗 (壊れた CSV、サイズ超過等) | 400 系で具体的なメッセージを返す |
| CI のコード実行失敗 (構文エラー等) | エージェント自身が修正リトライ。最終的に失敗した場合は `code_exec_finished.status=error` をストリームし、`final_answer` で「実行に失敗した」旨をユーザーに伝える |
| Foundry のレート制限 / タイムアウト | SSE で `error` イベントを 1 件流して終了 |
| 不正な session_id / figure_id | 404 |

タイムアウトの細かい調整、リトライ戦略、構造化ロギング等は **Phase 1 では実装しない**。

---

## 11. Phase 2: Frontend

Phase 1 完走後に着手。

### 11.1 技術スタックとセットアップ
- Next.js 14 (App Router) + TypeScript
- Tailwind CSS (`darkMode: 'class'`、黒基調)
- Zustand (状態管理)
- shiki (Python シンタックスハイライト。`shiki/core` + `createOnigurumaEngine` を lazy import)
- react-markdown + remark-gfm (アシスタント応答のレンダリング)
- `frontend/` 配下に手動スキャフォールド (`create-next-app` のサンプル雑多なファイルは入れない)
- 通信: バックエンドに CORS ミドルウェアを入れて `http://localhost:3000` から直接 fetch する。`NEXT_PUBLIC_API_BASE` で API ベース URL を設定。

### 11.2 レイアウト
```
┌─ Header ─────────────────────────────────────────────────────────┐
│ [ファイル名/アップロード] [Model ▾] [Effort ▾] [Reset]          │
├─ 左ペイン (チャット) ───────────┬─ 右ペイン (思考 & 実行) ───────┤
│ User bubble / Assistant bubble │ ┌─ 思考 (reasoning) ─────────┐ │
│ (Markdown)                     │ │ モデルの reasoning summary │ │
│ Figure (インライン)            │ └────────────────────────────┘ │
│ ...                            │ ▸ コードを見る #1 (折り畳み)  │
│                                │ ▸ 実行結果を見る #1 (折り畳み)│
│                                │ Figure                        │
├─ Composer (Enter で送信) ──────┴───────────────────────────────┤
└─────────────────────────────────────────────────────────────────┘
```

- 上部ヘッダーに以下を配置:
  - ファイル名 + アップロードボタン
  - **Model 選択 (`<select>` プルダウン)**: gpt-5.4 / gpt-5.4-mini
  - **Effort 選択 (`<select>` プルダウン)**: low / medium / high (モデルセレクタと UI を統一)
  - セッションリセットボタン
- 左ペインはチャット (Markdown レンダリング + 図のインライン表示)。
- 右ペインは reasoning summary 中心の思考タイムライン (§7.2 参照)。コードと stdout は折り畳みで参照可能。

### 11.3 SSE 受信
- POST `/api/sessions/{id}/chat` を `fetch` + `ReadableStream` で受け、`data: ...\n\n` フレームを分割して JSON parse。
- `AbortController` で中断 (Composer の「停止」ボタン)。
- 受信したイベントは Zustand store の `applyEvent` でターン構造に集約 (§7.1 全イベント対応 + ステップナレーション)。

### 11.4 Markdown レンダリング
- `react-markdown` + `remark-gfm` を使用。
- HTML は許可しない (`rehype-raw` は使わない)。
- コードフェンスは shiki でハイライト (Python 以外も最低限読める形に)。
- リンクは `target="_blank" rel="noreferrer"`。
- ストリーミング中の途中状態でも崩れないこと。

### 11.5 設定変更
- Model / Effort の選択変更時に `PATCH /api/sessions/{id}/settings` を呼ぶ。
- ストリーミング中は disabled。

### 11.6 図表示
- `<img src="${API_BASE}/api/sessions/{id}/figures/{figure_id}" />`
- 画像をクリックすると新タブで原寸表示。

---

## 12. 設計上の判断と理由 (参考)

| 論点 | 決定 | 理由 |
|---|---|---|
| エージェント数 | 1 つ | Magentic 不安定回避。スコープが分業を必要としない |
| データ操作 | Hosted Code Interpreter | カスタム pandas ラッパー実装が不要、動的スキーマ対応が真にできる |
| エンドポイント | Azure AI Foundry v1 (`*.services.ai.azure.com/openai/v1`) | OpenAI v1 API 互換、API キー認証で素の `OpenAIChatClient` を使える |
| ファイル渡し | OpenAI Files API (`purpose="assistants"`) + `get_code_interpreter_tool(file_ids=[...])` | CI が `/mnt/data/` で直接読める |
| 状態管理 | Responses API のサーバ側会話 ID に集約 | 自前の履歴・working_df 管理が不要に |
| 並行実行 | session ごとの `asyncio.Lock` | 同一会話への同時更新を防止 |
| デフォルトモデル | gpt-5.4-mini | コスト・速度のバランス。複雑問題で 5.4 に切替 |
| reasoning_effort | low | Magentic を使わない分余裕あり。UI で上げられる |
| 永続化 | しない | プロトタイプ。プロセス再起動で揮発 |

---

## 13. Phase 1 完了確認 (E2E テスト)

**§13 が E2E テストの仕様**。`docs/test_cases.md` の質問文と検証ポイント (数値・図の有無) は有効だが、「想定エージェント」「期待ツール」は本書では適用しない。

### 13.1 共通の curl パターン

```bash
# セッション作成
SID=$(curl -s -XPOST localhost:8000/api/sessions | jq -r .session_id)

# ファイルアップロード
curl -s -XPOST -F "file=@sample_data/sales_data.csv" \
  localhost:8000/api/sessions/$SID/upload

# 質問 (1問ずつ、同じ SID を使い続ける = マルチターンを兼ねる):
curl -N -XPOST localhost:8000/api/sessions/$SID/chat \
  -H 'content-type: application/json' \
  -d '{"message":"データの概要を教えて"}'
```

pytest 版 (`tests/test_e2e.py`) では SSE を `httpx` の `stream` で受け、`text_delta` を連結したもの・`image_created` の有無・`code_exec_started`/`code_exec_finished` の有無を assert する。

### 13.2 単発質問テスト (Q1–Q10)

各ケース共通の合格条件:
- `done` イベントまで到達する
- 少なくとも 1 回の `code_exec_started` → `code_exec_finished(status=ok)` が発火する (= 推測ではなく CI で実際に計算した証拠)
- 「期待要素」がすべて最終回答テキストに含まれる
- 「図」欄に **必要** とあるケースで `image_created` が発火し、`GET /figures/{id}` で PNG が取得できる

#### Q1. データの概要を教えて
- 期待要素: 行数 **1702**、列数 **13**、日付範囲 (2023-01-01〜2024-12-31)、欠損のあるカラム (**quantity / customer_segment / sales_amount**) への言及
- 図: 不要

#### Q2. 地域別の売上合計を教えて
- 期待要素: **8 地域すべて** の売上合計、**関東・関西が上位**
- 図: 不要

#### Q3. 2024年の月次売上推移を可視化して
- 期待要素: 2024 年 1〜12 月の月次集計への言及
- 図: **必要** (折れ線、12 点)

#### Q4. 売上が最も多い商品TOP5は？
- 期待要素: **商品名 5 件 + 各合計額**、降順
- 図: 不要

#### Q5. 関東地域の最近3ヶ月の傾向を分析して
- 期待要素: 関東 × 直近 3 ヶ月の傾向 (**増減方向**)、変化率や特徴的な日/週への言及
- 図: 任意 (あれば加点)

#### Q6. カテゴリ別売上の比較を棒グラフで
- 期待要素: 5 カテゴリ (家電 / 食品 / 衣料品 / 書籍 / 雑貨) すべての売上額
- 図: **必要** (棒グラフ、降順ソート推奨)

#### Q7. 数値項目の相関を分析して
- 期待要素: unit_price / quantity / discount_rate / sales_amount の相関係数、**sales_amount と unit_price / quantity の高相関** への言及
- 図: 任意 (ヒートマップがあると望ましい)

#### Q8. 顧客セグメントごとの平均購買額の違いは？
- 期待要素: VIP が最上位 (`VIP=21,006 > 新規=19,608 > リピーター=18,508` 円/件)、欠損セグメントの扱いに言及。**※** リピーターと新規の順序はあいまいで実データ依存。テストでは「VIP が最大」のみを strict assertion、3 値併記は望ましい挙動として確認する
- 図: 不要

#### Q9. 2023年と2024年の同月比較 (YoY)
- 期待要素: 12 ヶ月 × 2 系列の比較、**全体としての成長率** (おおむね +8% 程度) への言及
- 図: **必要** (2 系列の折れ線)

#### Q10. 異常値や欠損値の状況は？
- 期待要素: quantity / customer_segment / sales_amount の **欠損率**、sales_amount の **上側外れ値** (通常値の 5〜10 倍) 検出
- 図: 不要

### 13.3 マルチターン会話テスト (M1–M3)

**毎ターン新しいセッションを作らない**こと。同じ `SID` で連続して送る。状態は Responses API のサーバ側会話に紐づく CI サンドボックス + 会話履歴で自動的に持続する。

状態引継ぎは以下で検証する:
- **CI 内変数の継続**: T2 の `code_input_delta` を見て、再度 `pd.read_csv` していない / T1 で作った変数 (例: `df_filtered`) を参照している
- **会話文脈の参照**: T2 の `code_input_delta` に T1 の結果が具体的に展開されている (代名詞「その上位3カテゴリ」が実際のカテゴリ名に解決されている等)

#### M1. フィルタ → 可視化 (df 引継ぎ)
- **T1**: 「2024年の関東地域に絞って」
  - 期待: CI が 2024 年 × 関東 で絞った DataFrame を変数として保持 (例: `df_filtered = df[...]`)、行数等を最終回答で言及
- **T2**: 「月別の売上推移を折れ線グラフにして」
  - 期待: CI が **T1 で作った絞り込み済み変数を再利用** し、月別集計 → 折れ線描画
  - 検証ポイント: T2 の `code_input_delta` に `pd.read_csv` が**含まれていない**ことを **strict**、含まれていた場合の **fallback** として T2 の回答テキストが「2024 / 関東」両方にスコープされていることを assert する (低 reasoning_effort で稀に再 read してしまうケース救済)
  - 図: **必要**

#### M2. 集計結果の深掘り (コンテキスト参照)
- **T1**: 「カテゴリ別売上の合計を多い順に教えて」
  - 期待: 5 カテゴリすべての集計、最終回答に降順リスト
- **T2**: 「その上位3カテゴリについて、地域ごとの売上を比較して」
  - 期待: CI が T1 の結果から **上位 3 カテゴリ名を具体的に取り出して** `category.isin([...])` で絞り込み、地域別の比較を実行
  - 検証ポイント: T2 の `code_input_delta` に T1 の上位 3 カテゴリ名が **文字列リテラル** として展開されていること (例: `['家電', '食品', '衣料品']` のような形)、**または** `head(3)['category']` 等で動的に取り出した上で最終回答テキストにカテゴリ名が現れていること (= T1 文脈を T2 が利用している証拠が code/text のいずれかで取れていれば可)
  - 図: 任意

#### M3. リセット指示と比較 (状態クリア)
- **T1**: 「VIP顧客のみに絞って平均購買額を出して」
  - 期待: VIP に限定した平均購買額
- **T2**: 「フィルタを戻して、全体の平均購買額と比較して」
  - 期待: CI が df を初期状態に戻す (再 `read_csv` または `df.copy()` の original を参照) → 全体平均を計算 → **T1 の VIP 値と T2 の全体値を併記して比較**
  - 検証ポイント: 最終回答に **VIP の値と全体の値の両方** が併記される

### 13.4 検証チェックリスト (各ケース共通)

- [ ] `done` イベントまで到達する
- [ ] 少なくとも 1 回の `code_exec_started` → `code_exec_finished(status=ok)` が含まれる
- [ ] 「期待要素」がすべて `text_delta` 連結結果に含まれる
- [ ] 「図: 必要」のケースで `image_created` が発火、`GET /figures/{figure_id}` から PNG が取得できる
- [ ] **reasoning_effort=low** でも Q9 / M2 のような多段問題が完了する
- [ ] マルチターン (M1–M3) で、状態引継ぎが §13.3 の検証ポイントを満たす