# テストケース集

`sample_data/sales_data.csv` を起動時にアップロードした状態で、以下10問の質問を順に投げて検証する。狙いは **(a) 各エージェントが期待どおり選択され連携するか、(b) 出力が事実として正しいか、(c) 思考過程イベントが UI に十分流れるか** の確認。

| 列名 | 型 | 概要 |
|---|---|---|
| order_id | int | 注文ID（ユニーク） |
| order_date | date | 注文日 (2023-01-01 〜 2024-12-31) |
| region | str | 8地域 |
| channel | str | 店舗 / EC / 法人 |
| customer_id | str | 顧客ID（1000人プール、再来あり） |
| customer_segment | str | 新規 / リピーター / VIP（一部欠損あり） |
| category | str | 家電 / 食品 / 衣料品 / 書籍 / 雑貨 |
| product_id | str | 商品ID（20種類） |
| product_name | str | 商品名 |
| unit_price | int | 割引後単価 |
| quantity | int | 数量（一部欠損あり） |
| discount_rate | float | 割引率 |
| sales_amount | int | 売上（欠損・外れ値少数あり） |

> **重要**: アプリは任意の CSV/Excel に対応すること。上記スキーマに依存した実装（列名ハードコード等）は禁止。サンプルはあくまでテスト用。

---

## ケース一覧

### Q1. データの概要を教えて
- **狙い**: ファイルを受領したあとの最初の入口。Manager → Data の最短経路。
- **想定エージェント**: Manager → **Data**
- **期待ツール**: `describe_dataframe`, `column_dtypes`, `missing_summary`
- **検証**: 行数1702、列数13、日付範囲、欠損カラム（quantity, customer_segment, sales_amount）が指摘されること。

### Q2. 地域別の売上合計を教えて
- **狙い**: 単純な groupby 集計。
- **想定エージェント**: Manager → **Data**
- **期待ツール**: `group_aggregate(by=["region"], agg={"sales_amount":"sum"})`
- **検証**: 8地域すべてが返り、関東/関西が上位になること。

### Q3. 2024年の月次売上推移を可視化して
- **狙い**: フィルタ + 時系列集計 + 可視化。Data と Viz の橋渡し。
- **想定エージェント**: Manager → **Data → Viz**
- **期待ツール**: `filter_rows(date >= 2024-01-01)`, `group_aggregate(by=month)`, `plot_line`
- **検証**: 12点の折れ線が描かれ、画像が返ること。

### Q4. 売上が最も多い商品TOP5は？
- **狙い**: ランキング。
- **想定エージェント**: Manager → **Data**
- **期待ツール**: `group_aggregate` + `sort_top_n(5)`
- **検証**: product_name で上位5件、降順、合計額が併記されること。

### Q5. 関東地域の最近3ヶ月の傾向を分析して
- **狙い**: 多段フィルタ + 傾向分析。Data → Analysis 連携。
- **想定エージェント**: Manager → **Data → Analysis**
- **期待ツール**: `filter_rows(region=='関東' AND date >= 2024-10-01)`, `trend_analysis`
- **検証**: 増加/減少の方向感、変化率、特徴的な日や週への言及。

### Q6. カテゴリ別売上の比較を棒グラフで
- **狙い**: 集計 + 棒グラフ。Viz の単独動作確認。
- **想定エージェント**: Manager → **Data → Viz**
- **期待ツール**: `group_aggregate(by=category)`, `plot_bar`
- **検証**: 5カテゴリの棒グラフが返る。降順ソート推奨。

### Q7. 数値項目の相関を分析して
- **狙い**: Analysis 単独。可視化を絡めても良い。
- **想定エージェント**: Manager → **Analysis (→ Viz)**
- **期待ツール**: `correlation_matrix`, （任意で）`plot_heatmap`
- **検証**: unit_price / quantity / discount_rate / sales_amount の相関係数が出る。sales_amount と unit_price/quantity の高相関への言及。

### Q8. 顧客セグメントごとの平均購買額の違いは？
- **狙い**: グループ間比較 + Analysis のセグメント差検出。
- **想定エージェント**: Manager → **Data → Analysis**
- **期待ツール**: `group_aggregate(by=segment, agg=mean)`, `segment_compare`
- **検証**: 平均購買額で **VIP が最上位** であること、3 セグメント (VIP / リピーター / 新規) の値が併記されること、欠損セグメントの扱いが説明されていること。
  - 実データ (`sample_data/sales_data.csv`) では `VIP ≈ 21,006 / 新規 ≈ 19,608 / リピーター ≈ 18,508` 円/件 → リピーターと新規の前後関係は反転している。strict には「VIP が最大」のみ assert。

### Q9. 2023年と2024年の同月比較（YoY）
- **狙い**: 二重集計 + 比較 + 可視化。最も複雑なフロー。
- **想定エージェント**: Manager → **Data → Analysis → Viz**
- **期待ツール**: `filter_rows`, `group_aggregate(by=year+month)`, `compare_periods`, `plot_line(2系列)`
- **検証**: 12ヶ月×2系列の折れ線、全体としての成長率（≈+8%想定）への言及。

### Q10. 異常値や欠損値の状況は？
- **狙い**: データ品質チェック。サンプルに意図的に仕込んだ欠損・外れ値を捕捉できるか。
- **想定エージェント**: Manager → **Data (→ Analysis)**
- **期待ツール**: `missing_summary`, `outlier_detect(method='iqr' or 'zscore')`
- **検証**: quantity / customer_segment / sales_amount の欠損率、sales_amount の上側外れ値（5〜10倍値）の検出。

---

---

## マルチターン会話テスト

各セッションで前のターンの状態（`working_df` / 直前の集計結果 / 直前の話題）を引き継いで応答できるかを検証する。**毎ターン新しいセッションを作らない**こと。

### M1. フィルタ → 可視化（working_df 引継ぎ）
- **T1**: 「2024年の関東地域に絞って」
  - 想定: Manager → **Data** / `filter_rows(order_date>='2024-01-01' AND region=='関東')`
  - 期待: `working_df_changed` が発火、`filters` に2条件が積まれる。
- **T2**: 「月別の売上推移を折れ線グラフにして」
  - 想定: Manager → **Data → Viz** / `group_aggregate(by=month)` → `plot_line`
  - **検証ポイント**: T2で「再度2024や関東でフィルタしない」（=working_df をそのまま使う）。Manager の `manager_plan.thought` に「前回フィルタを継続」と明示されること。

### M2. 集計結果の深掘り（コンテキスト参照）
- **T1**: 「カテゴリ別売上の合計を多い順に教えて」
  - 想定: Manager → **Data** / `group_aggregate(by=category)` + `sort_top_n`
- **T2**: 「**その上位3カテゴリ**について、地域ごとの売上を比較して」
  - 想定: Manager → **Data → Analysis (→ Viz)** / `filter_rows(category in [...])` → `group_aggregate(by=[category,region])` → `segment_compare` または `plot_bar(hue=region)`
  - **検証ポイント**: 「上位3カテゴリ」を T1 の結果から自動的に決定できること（具体的なカテゴリ名がツール引数に展開される）。代名詞解決ができていない場合は再質問が来る可能性があるが、その場合も妥当な確認文面か。

### M3. リセット指示と比較（状態クリア）
- **T1**: 「VIP顧客のみに絞って平均購買額を出して」
  - 想定: Manager → **Data** / `filter_rows(customer_segment=='VIP')` → `group_aggregate(agg=mean)`
- **T2**: 「**フィルタを戻して**、全体の平均購買額と比較して」
  - 想定: Manager → **Data → Analysis** / `reset_working_df` → `group_aggregate(agg=mean)` → セグメント比較もしくは2値の差分言及
  - **検証ポイント**: `reset_working_df` が呼ばれ、`working_df_changed` で `filters` が空に戻ること。最終回答に T1 のVIP値と全体値の両方が併記されていること。

---

## 検証チェックリスト（各ケース共通）

- [ ] Manager のタスク分解（plan / ledger）がイベントとして発火する
- [ ] 担当エージェント名が思考過程ペインに表示される
- [ ] 各 tool_call と tool_result が記録される
- [ ] 最終回答に根拠となる数値・表・画像が含まれる
- [ ] 「現在処理中のデータ」のフィルタ状態がサイドパネルに反映される（Phase 2 以降）
- [ ] reasoning_effort=low でも Q9 のような多段フローが完了する
