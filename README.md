# Data Analysis Agent

CSV / Excel をアップロードして、自然言語で「前処理 → 集計 → 分析 → 可視化 → 要約」までを会話で実行できるワークスペース型アプリ。

LLM の思考過程（reasoning summary）と Python コードの実行ログが見える 2 ペイン UI を持ちます。

## 機能

- **自然言語でのデータ分析**: CSV・Excel ファイルをアップロードし、日本語で質問するだけで集計・可視化・統計分析を実行
- **Hosted Code Interpreter**: Azure AI Foundry の Code Interpreter がサンドボックス内で Python を実行
- **マルチターン会話**: 会話を通じて DataFrame・変数・グラフの状態が持続。前のターンの結果を引き継いで深掘りが可能
- **ストリーミング表示**: LLM の思考・コード生成・実行結果をリアルタイムに表示
- **2 ペイン UI**:
  - 左ペイン: アシスタントの最終回答（Markdown レンダリング、図のインライン表示）
  - 右ペイン: reasoning summary + コード・実行結果（折り畳み）
- **モデル・reasoning_effort 切替**: gpt-5.4 / gpt-5.4-mini、low / medium / high をプルダウンで切替

## アーキテクチャ

```
[Next.js Frontend]  ──REST + SSE──▶  [FastAPI Backend]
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
                                      (gpt-5.4 / 5.4-mini + Code Interpreter)
```

## 必要環境

- Python 3.11+
- Node.js 18+
- [uv](https://docs.astral.sh/uv/)（Python パッケージ管理、推奨）
- Azure AI Foundry プロジェクト（GPT-5.4 / GPT-5.4-mini + Hosted Code Interpreter が有効なこと）

## セットアップ

### 1. リポジトリのクローン

```bash
git clone <repository-url>
cd microsoft-agent-framework
```

### 2. Backend のセットアップ

```bash
cd backend

# 仮想環境の作成と依存パッケージのインストール
uv venv .venv --python 3.11
source .venv/bin/activate
uv pip install -e .
```

### 3. 環境変数の設定

`backend/.env.example` をコピーして `backend/.env` を作成し、Azure AI Foundry の接続情報を記入します。

```bash
cp backend/.env.example backend/.env
```

```env
# Foundry v1 エンドポイント (OpenAI 互換, API キー認証)
AZURE_OPENAI_ENDPOINT=https://<your-project>.services.ai.azure.com/openai/v1
AZURE_OPENAI_API_KEY=your-api-key

AZURE_OPENAI_DEPLOYMENT_GPT5_4=gpt-5.4
AZURE_OPENAI_DEPLOYMENT_GPT5_4_MINI=gpt-5.4-mini
DEFAULT_MODEL_DEPLOYMENT=gpt-5.4-mini
DEFAULT_REASONING_EFFORT=low
```

> **注意**: `AZURE_OPENAI_ENDPOINT` の末尾は `/openai/v1` で終わる必要があります。クラシック `*.openai.azure.com` 形式ではなく、Foundry v1 形式（`*.services.ai.azure.com/openai/v1`）を使用してください。

### 4. 接続確認（任意）

Azure AI Foundry への接続・Code Interpreter の動作を事前確認できます。

```bash
cd backend
source .venv/bin/activate
cd ..
python scripts/verify_connection.py
```

### 5. Frontend のセットアップ

```bash
cd frontend
npm install
```

`frontend/.env.local.example` をコピーして `frontend/.env.local` を作成します。

```bash
cp frontend/.env.local.example frontend/.env.local
```

## 起動方法

### Backend

```bash
cd backend
source .venv/bin/activate
uvicorn app.main:app --reload --port 8000
```

### Frontend

```bash
cd frontend
npm run dev
```

ブラウザで `http://localhost:3000` を開きます。

## 使い方

1. ページ上部の「ファイルをアップロード」からCSV または Excel ファイルを選択
2. アップロード完了後、下部の入力欄に分析したい内容を日本語で入力
3. 左ペインにアシスタントの回答、右ペインに思考過程とコード実行の詳細が表示されます
4. 会話を続けることで前のターンの状態（DataFrame・変数・図）を引き継いで深掘り分析が可能

## テスト

```bash
cd backend
source .venv/bin/activate
pytest tests/
```

E2E テスト（Azure AI Foundry への実際のアクセスが必要）:

```bash
pytest tests/test_e2e.py -v
```

## 技術スタック

### Backend
| 領域 | 採用 |
|---|---|
| 言語 | Python 3.11+ |
| Web フレームワーク | FastAPI + uvicorn |
| エージェント | Microsoft Agent Framework (`agent-framework` + `agent-framework-openai`) |
| AI クライアント | `openai` (AsyncOpenAI) |
| ファイル処理 | pandas, openpyxl |
| 設定 | Pydantic v2, python-dotenv |
| テスト | pytest, httpx |

### Frontend
| 領域 | 採用 |
|---|---|
| フレームワーク | Next.js 14 (App Router) + TypeScript |
| スタイル | Tailwind CSS |
| 状態管理 | Zustand |
| Markdown | react-markdown + remark-gfm |
| コードハイライト | shiki |
| SSE 受信 | fetch + ReadableStream |

## プロジェクト構成

```
microsoft-agent-framework/
├── README.md
├── PLAN.md                       # 実装計画書
├── docs/
│   └── test_cases.md             # テストケース仕様
├── sample_data/
│   └── sales_data.csv            # サンプルデータ
├── scripts/
│   └── verify_connection.py      # Azure AI Foundry 接続確認スクリプト
├── backend/
│   ├── pyproject.toml
│   ├── .env.example
│   └── app/
│       ├── main.py               # FastAPI エントリポイント
│       ├── config.py             # 環境変数 (pydantic-settings)
│       ├── api/                  # エンドポイント実装
│       ├── agents/               # MAF エージェント構築
│       ├── services/             # セッション管理・OpenAI クライアント
│       ├── streaming/            # MAF stream → SSE 変換
│       └── models/               # Pydantic スキーマ
└── frontend/
    ├── package.json
    ├── app/                      # Next.js App Router
    ├── components/               # UI コンポーネント
    └── lib/                      # API クライアント・型・状態管理
```

## API エンドポイント

| Method | Path | 説明 |
|---|---|---|
| GET | `/health` | ヘルスチェック |
| GET | `/api/config` | デプロイメント設定取得 |
| POST | `/api/sessions` | セッション作成 |
| DELETE | `/api/sessions/{id}` | セッション削除 |
| POST | `/api/sessions/{id}/upload` | ファイルアップロード |
| POST | `/api/sessions/{id}/chat` | チャット（SSE ストリーム） |
| GET | `/api/sessions/{id}/figures/{figure_id}` | 生成図の取得 |
| PATCH | `/api/sessions/{id}/settings` | モデル・Effort 設定変更 |
