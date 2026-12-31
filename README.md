# じゃんけんPro

カメラに映した手の形と、その手が放つ印象で勝負するブラウザゲームです。ひとりで手を鑑定したり、同じ端末で2人対戦したりできます。2025年のプロトタイプを、2026年にCloudflare Workers AIを使って復活させました。

[公開版で遊ぶ](https://janken.slothcafe.net/)

## スクリーンショット

**タイトル画面**

<img src="docs/screenshots/title.webp" alt="じゃんけんProのタイトル画面。ひとりで遊ぶ、対戦モード、遊び方、本アプリについてを表示" width="760">

**対戦結果画面（模擬データ）**

手の画像にはタイトルイラストの一部を使い、手の特徴点とAI応答も模擬データを使用しています。

<img src="docs/screenshots/match-result.webp" alt="両プレイヤーの手の画像とグー・チョキ・パーの割合、勝敗の内訳、AIの総合コメントを表示した対戦結果画面" width="760">

## ゲームの仕組み

- **手の認識と割合判定**。ブラウザ内でMediaPipe Handsが手の特徴点を検出し、指の曲がり方などからグー・チョキ・パーらしさを割合で算出します。 [MediaPipe Hands](https://chuoling.github.io/mediapipe/solutions/hands.html)
- **AI印象評価**。手の特徴を文章化し、Cloudflare Workers AI上のGemma 4に送ります。ゲーム内の評価基準に沿って詩的な名前、印象スコア、コメントを生成します。 [Gemma 4 モデル仕様](https://developers.cloudflare.com/workers-ai/models/gemma-4-26b-a4b-it/)
- **2人対戦**。手の割合と相性から求めたじゃんけん評価を65%、同じ基準で測ったAI印象スコアの差を35%の重みで組み合わせます。総合スコアが同点表示なら引き分けです。両者の印象評価がそろうと、勝敗結果と各印象をもとに総合コメントも生成します。

## ローカルで起動

Node.js 24を推奨します。対応する最小バージョンは22.12です。カメラはHTTPSまたは `localhost` で利用できます。MediaPipeとフォントの読み込みには外部サービスへの接続が必要です。

```sh
npm ci
npm run dev
```

ViteのURLで画面と手の割合判定を確認できます。ビルド済み画面とWorker APIを確認する場合は、次のコマンドを使います。

```sh
npm run dev:worker -- --local
```

実際のAI推論を試すときは、Cloudflareの権限と利用枠を確認し、`npx wrangler login` の後に `npm run dev:worker` を実行します。`ai.remote` の設定により、このモードでAPIから実行した推論もアカウントの利用枠を消費します。 [Workers AI Binding](https://developers.cloudflare.com/workers-ai/configuration/bindings/)

### 手認識のデバッグ

プレイ画面のURLに `debug=1` を付けます。Viteでは、ひとりプレイが `/main.html?mode=single&debug=1`、2人対戦が `/main.html?mode=versus&debug=1` です。撮影中はカメラプレビューに骨格が重なり、「手認識デバッグ」を開くと使用中の座標系、指ごとの角度・直線性・距離・伸び具合、各手の類似度と割合を確認できます。

「特徴点をJSONで保存」を押すと、その時点の特徴点、入力サイズ、計算結果、判定ロジックのバージョンを端末にダウンロードできます。JSONを読み込んだオブジェクトを `analyzeHandPose()` に渡すと、そのフレームの判定を再現できます。調整値は [hand.js](hand.js) の `EXTENSION` と `SIMILARITY` にあります。

## テスト

```sh
npm test
npx playwright install --no-shell chromium
npm run test:browser
npm run build
npx wrangler deploy --dry-run
```

`npm test` は手認識、対戦スコア計算、APIの入出力、頻度制限、AI停止時にBindingが呼ばれないことを確認します。`npm run test:browser` はローカルWorkerとPlaywrightで、狭い画面での操作、撮影と対戦の演出、デバッグ表示とJSON保存、AI停止時の対戦などを確認します。カメラやAIの応答にはテスト用データを使用します。

インストール済みのChromeで実行する場合は `JUNKEN_CHROME_CHANNEL=chrome npm run test:browser` を使います。GitHub ActionsではNode.js 24でユニットテスト、ビルド、ブラウザテストを実行します。

## デプロイ

`wrangler.jsonc` はカスタムドメイン `janken.slothcafe.net` をWorker `janken` に紐付け、`workers.dev` とプレビューURLを無効にします。 [カスタムドメイン](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)

フォークを自身のCloudflare環境へデプロイする場合は、Workers AIを利用できるアカウントで、`wrangler.jsonc` のWorker名（`name`）とカスタムドメイン（`routes` の `pattern`）を自身のWorkerとドメインに合わせて変更してください。独立した頻度制限が必要な場合は、Rate Limiting Bindingの `namespace_id` をそのアカウントで未使用のIDに変更してください。 [Rate Limiting Binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)

```sh
npx wrangler login
npm run deploy
```

`npm run deploy` はViteでビルドした画面をWorkers Static Assetsで配信します。`/api` と `/api/*` はWorkerが先に処理します。AIは `env.AI` Bindingから `@cf/google/gemma-4-26b-a4b-it` を呼び出します。モデルを変更する場合は `wrangler.jsonc` の `vars.AI_MODEL` を設定し、JSON ModeとChat Completions形式への対応および利用枠を確認してください。 [Static Assets](https://developers.cloudflare.com/workers/static-assets/) [Gemma 4 モデル仕様](https://developers.cloudflare.com/workers-ai/models/gemma-4-26b-a4b-it/)

公開ドメインを変更する際は、`index.html` と `main.html` の `og:url` と `og:image`、`index.html` の `canonical`、このREADMEの公開URL、`test/browser.test.js` の検証用URLを新しいドメインにそろえてください。

### AIの緊急停止

Cloudflareダッシュボードで `Workers & Pages` → 対象Worker → `Settings` → `Variables and Secrets` を開きます。テキスト変数 `AI_ENABLED` を `false` に設定してデプロイすると、手の印象評価と総合コメントのAPIはWorkers AIを呼び出さず、`503 AI_UNAVAILABLE` を返します。`true` に戻してデプロイすると再開します。変数が未設定の場合もAIは有効です。 [Cloudflareの環境変数](https://developers.cloudflare.com/workers/configuration/environment-variables/)

Wranglerでデプロイする場合は、`wrangler.jsonc` の `vars.AI_ENABLED` に運用したい値を設定します。ダッシュボードで停止した状態を次回のWranglerデプロイでも維持するには、設定ファイルの値も `"false"` に変更してください。ローカルで停止時の画面を確認するには `npm run dev:worker -- --local --var AI_ENABLED:false` を使います。

### 無料枠とAIが利用できないとき

Workers AIの無料枠はアカウントあたり1日10,000 Neuronsで、毎日09:00（日本時間）にリセットされます。Workers Paidでは無料枠を超えた分に料金が発生します。利用量とプランはCloudflareのダッシュボードで確認できます。 [Workers AIの料金と無料枠](https://developers.cloudflare.com/workers-ai/platform/pricing/)

- ひとりプレイではグー・チョキ・パーの割合を表示し、印象評価は「AI解析なし」になります。
- 2人対戦では、両者の同じ基準での印象評価がそろわないときに、じゃんけん評価だけで勝敗を決めます。総合コメントを取得できないときは定型コメントを表示します。

手の印象評価と総合コメントを合わせて、対戦1回あたり最大3回のAIリクエストを行います。不正利用を防ぐため、両API操作を合計してIPアドレスごとに60秒あたり12回まで許可します。Cloudflareの拠点ごとに適用される制限のため、無料枠の消費量はダッシュボードで確認してください。 [頻度制限の仕様](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)

## カメラと送信データ

カメラ映像と撮影画像は端末内で処理し、撮影画像はプレイ中の画面表示に使います。アプリは画像を外部に送信したり、永続保存したりしません。AI印象評価には手の特徴を表すテキストを送り、総合コメント生成時には勝敗結果と両者の印象ラベル・コメントもCloudflare Workers AIへ送ります。AI評価はゲーム内の演出です。

手の認識に使うMediaPipeはjsDelivr、フォントはGoogle Fontsから読み込みます。APIの頻度制限にはCloudflareが付与する `CF-Connecting-IP` を使います。

## ライセンス

ソースコードにはMITライセンスを適用します。著作権者はSloth Cafeです。 [LICENSE](LICENSE)

イラスト、アイコン、OGP画像、スクリーンショットなどのアプリ固有のアートワークはMITライセンスの許諾対象外です。第三者の素材とソフトウェアには、元の利用条件が適用されます。 [LICENSE-ASSETS.md](LICENSE-ASSETS.md)
