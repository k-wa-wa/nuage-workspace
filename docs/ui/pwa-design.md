# PWA / モバイル Web UI 設計標準

本ドキュメントは、Nuage スタックに載せない独立アプリを含む、すべての PWA およびモバイル対応 Web UI（主な対象は iPhone / iPad の Safari・ホーム画面 PWA およびデスクトップブラウザ）に適用する操作感・ガードレール・ビューポート・PWA 構成の設計標準を定義する。

Nuage スタック固有のビジュアル言語（ダークテーマ専用カラーパレット、タイポグラフィ、スペーシング、コンポーネント構成等）は、本ドキュメントを土台とした上で [nuage-design.md](nuage-design.md) で定義する。

---

## 1. 操作感・モーション原則（Liquid / Fluid）

- **片手操作とデスクトップの両立**:
  - スマホ（片手操作・スキマ時間での瞬時把握）とデスクトップ（一発俯瞰・集中操作）の双方で摩擦のない操作体験を提供する。
  - 押した瞬間の即時反応と離した瞬間の心地よい復帰を基本とし、画面遷移や操作意図を物理的な手触りで伝える。
- **触覚フィードバックのイージング・持続時間・スケール**:
  - インタラクティブ要素の押下・復帰は、以下の物理特性を基準としてトークン化する（トークン名は実装に合わせて定義してよいが、挙動と数値の考え方を揃える）。
  - **イージング**:
    - 押下時の即時沈み込み: `ease-out`（例: `--ease-snappy`）
    - 指を離したときの弾むスプリング復帰: `cubic-bezier(0.34, 1.56, 0.64, 1)`（例: `--ease-spring`）
  - **持続時間**:
    - 押下時の即時フィードバック: `0.08s` 前後（例: `--duration-press`）
    - 復帰時のなめらかなスプリング: `0.35s` 前後（例: `--duration-release`）
  - **スケール（`:active` 時の縮小比率）**:
    - 標準ボタン・バッジ・チップ: `0.94`（例: `--scale-button-active`）
    - アイコンボタン・閉じるボタン等の小型要素: `0.88`（例: `--scale-icon-active`）
- **`prefers-reduced-motion` 対応**:
  - OS の視覚効果軽減設定（`prefers-reduced-motion: reduce`）が有効な場合は、トランジションおよびアニメーションの持続時間を極小化し、酔いや負担を防ぐ。

```css
@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    transition-duration: 0.01ms !important;
    animation-duration: 0.01ms !important;
  }
}
```

---

## 2. ガードレール（PWA / モバイル必須対策）

モバイルブラウザおよびホーム画面に追加した PWA（特に iOS Safari / WebKit）で発生しやすい操作上の破綻を防ぐため、以下を必須のガードレールとする。

### 2.1. ブラウザ標準ハイライト・フォーカス抑止

- **タップハイライトの排除**:
  - モバイル WebKit のタップ時グレー／青いフラッシュを抑止するため、全称セレクタ（`*`, `*::before`, `*::after`）または主要操作要素に `-webkit-tap-highlight-color: transparent;` を適用する。
- **タップ／クリック時の青枠抑止とキーボード操作の維持**:
  - ポインタ操作（タップ・マウスクリック）による不要なフォーカスリングを抑止するため、`:focus:not(:focus-visible) { outline: none; }` を設定する。
  - キーボード操作（Tab 移動等）時の視認性とアクセシビリティを損なわないよう、`:focus-visible` には明確なフォーカスリング（例: `outline: 2px solid <accent>; outline-offset: 2px;`）を維持する。
- **モーダル自動フォーカスによる青枠の禁止**:
  - モーダルやドロワーを開いた際の自動フォーカスによって、閉じる（×）ボタン等に初期表示時から青いアウトラインが出る状態を許容しない。

```css
*,
*::before,
*::after {
  box-sizing: border-box;
  -webkit-tap-highlight-color: transparent;
}

:focus:not(:focus-visible) {
  outline: none;
}

:focus-visible {
  outline: 2px solid var(--accent, currentColor);
  outline-offset: 2px;
}
```

### 2.2. モバイルでの `:hover` 残留防止

- ホバースタイル（色の変化や `transform` 等）は必ず `@media (hover: hover)` でラップし、タッチデバイスでタップ後にホバー状態が画面上に残らないようにする。
- `.css` ファイルの `@media (hover: ...)` 外の `:hover` は、共通 Reusable Workflow の [ui-validate.yml](../../.github/workflows/ui-validate.yml) に `profile: "pwa"` を指定して機械検証する（`defensive-css/no-accidental-hover` ルール）。
- CSS における正当な例外は `/* stylelint-disable-next-line defensive-css/no-accidental-hover */` でオプトアウトする。`<style>{...}</style>` ブロック内の `:hover` や `@media (hover: none)` の除外等の条件精査はレビューで確認する。

```css
@media (hover: hover) {
  .button:hover {
    opacity: 0.9;
  }
}
```

### 2.3. 長押し誤発火防止とタッチ領域・選択可能領域の分離

- **インタラクティブ要素の保護**:
  - ボタン、リンク、`[role="button"]`、その他押下可能な要素には `user-select: none;`、`-webkit-user-select: none;`、`-webkit-touch-callout: none;`、および `touch-action: manipulation;` を適用する。
  - これにより、連打時のダブルタップ拡大や、長押し時の不要なテキスト選択枠・iOS コールアウトメニューの誤発火を防ぐ。
- **タッチターゲットの最小サイズ**:
  - ボタン、リスト行、アイコンボタン等の主要な押下要素は、片手・親指操作で誤タップしないよう高さ・幅ともに `44px` 以上（`min-height: 44px` / アイコンボタン `44px × 44px`）を確保する。密なタグや補助チップなど小型にせざるを得ない要素は、周囲の余白やヒット領域で誤操作を防ぐ。
- **本文・コード選択可能領域の分離**:
  - 記事本文、ログ、コードブロックなどユーザーがコピーしたい領域には専用クラス（例: `.selectable`）を付与し、`user-select: text;`, `-webkit-user-select: text;`, `-webkit-touch-callout: default;` を明示して選択可能領域を分離する。

```css
button,
[role="button"],
a,
.pressable {
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  touch-action: manipulation;
}

.selectable,
.selectable * {
  user-select: text;
  -webkit-user-select: text;
  -webkit-touch-callout: default;
}
```

### 2.4. iOS Safari / ビューポート対策

iOS Safari（ブラウザタブおよびホーム画面 PWA）固有のズーム・スクロール・キーボード追従の挙動を制御するため、以下を標準とする。

- **入力欄の自動ズーム防止**:
  - モバイル幅およびタッチ端末（`@media (max-width: 768px), (pointer: coarse)`）における入力要素（`input`, `textarea`, `select`）は `font-size: 16px` 以上を維持する。`16px` 未満を指定すると iOS Safari がフォーカス時に画面を自動拡大し、レイアウトが崩れる。
  - 文字サイズの自動拡縮を防ぐため、`html, body` に `-webkit-text-size-adjust: 100%; text-size-adjust: 100%;` を設定する。

```css
@media (max-width: 768px), (pointer: coarse) {
  html :is(input, textarea, select) {
    font-size: 16px !important;
  }
}
```

- **セーフエリア（`env(safe-area-inset-*)`）の扱い**:
  - ノッチやダイナミックアイランド、ホームインジケータと操作要素が重ならないよう、`env(safe-area-inset-top, 0px)` / `bottom` / `left` / `right` を余白計算に組み込む（例: CSS 変数 `--safe-top` 等へ逃がしてヘッダー・タブバーへ加算する）。
- **文書全体のスクロールロックと `overscroll-behavior`（アプリシェル型 PWA 向け）**:
  - アプリシェル型（画面外枠を固定し、内部ペインをスクロールさせる構成）のルート（`html, body`）は `position: fixed; inset: 0; width: 100%; height: 100%; overflow: hidden; overscroll-behavior: none;` で固定し、文書全体のスクロールやゴム跳ね（オーバースクロール）を抑止する（縦長ページとしてブラウザ全体でスクロールさせるドキュメント型 UI には適用しない）。
  - スクロールが必要な領域（一覧や本文パネル等）のみ独立したスクロールコンテナ（例: `.scroll-area`）とし、`overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch;` を設定して、端までスクロールしても親文書へ伝播させない。
  - iOS Safari では `overflow: hidden` と `overscroll-behavior` だけでは、スクロール不能領域（ヘッダーや要素が少ない画面）へのタッチで文書全体が動く場合がある。必要に応じて 1 本指の `touchmove` でその方向にスクロール可能な祖先要素が無い場合に `preventDefault()` する文書スクロールロックを併用する（ただし `input` 内のカーソル移動・文字選択やキーボード表示中の位置調整は妨げない）。
- **ソフトウェアキーボード開閉とピンチズームへの配慮**:
  - アプリの外枠コンテナは `position: fixed; inset: 0;` を基本とし、ソフトウェアキーボード表示中のみ `window.visualViewport` から取得した可視高さ・オフセット（例: `--app-height`, `--app-offset-top`）に追従させる。キーボード非表示時（特にホーム画面 PWA の起動直後）は `visualViewport.height` がセーフエリア分だけ短く報告されることがあるため、常時固定高さにはせず `inset: 0` で全面を覆う。
  - キーボードを閉じた直後にレイアウトビューポートのスクロール位置がずれた場合は `window.scrollTo(0, 0)` で補正する。
  - iOS Safari は `<meta name="viewport" content="user-scalable=no">` を無視してピンチ拡大を許すため、アプリ画面でピンチズームを抑止したい場合は `gesturestart` / `gesturechange` および 2 本指以上の `touchmove` を抑止する（1 本指の通常スクロールを妨げないようマルチタッチ開始時のみリスナーを張る）。

### 2.5. ホーム画面起動（`standalone`）時の導線・制約

- **スタンドアロン起動の判定**:
  - `window.matchMedia("(display-mode: standalone)").matches` または `(navigator as Navigator & { standalone?: boolean }).standalone === true` でホーム画面からの起動を判定する。
- **戻り導線の確保**:
  - ホーム画面 PWA ではブラウザの戻るボタンやブラウザ標準の端スワイプ戻りが存在しない。下層画面・詳細画面へ遷移する場合は、画面ヘッダー内の戻るボタンや左端からのスワイプ戻りジェスチャを必ず用意する。
- **インストール案内・Web Push の iOS 制約**:
  - iPhone / iPad の Safari は `beforeinstallprompt` イベントに対応していないため、アプリからネイティブのインストールバナーを出せない。インストール導線を出す場合は、Safari の「共有 → ホーム画面に追加」を案内する UI を用意する。
  - iOS で Web Push やバッジ API を利用する場合は、ホーム画面に追加して `standalone` で起動した状態でのみ許可・動作する前提で制御する。

---

## 3. HTML `<head>` メタタグと Web App Manifest

iPhone / iPad のホーム画面 PWA として正しく認識・描画させるため、以下を標準構成とする。

### 3.1. `<head>` メタタグ

- **`viewport` 設定**:
  - `viewport-fit=cover` を必ず含め、ノッチ・ダイナミックアイランド・ホームインジケータ領域まで描画を広げて `env(safe-area-inset-*)` を有効にする。
  - `interactive-widget=resizes-content` を併記する。アプリ画面でピンチ拡縮を抑止する場合は `maximum-scale=1, user-scalable=no` を加え、iOS Safari に対しては 2.4 の JS 制御と併用する。
- **iOS / iPadOS 向けメタタグ**:
  - `apple-mobile-web-app-capable` を `yes`、あわせて `apple-mobile-web-app-title`、`apple-touch-icon`、`theme-color` を設定する。
  - **`apple-mobile-web-app-status-bar-style` は原則 `black`（不透明）を使用する**: `black-translucent` はステータスバーの下に画面を潜り込ませる指定だが、iPhone 実機のホーム画面 PWA で画面高さがステータスバー分縮んだまま下端が切れる事象が確認されているため、全画面透過が明確に必要な場合を除き不透明設定（`black` 等）にして描画領域を安定させる。

```html
<meta
  name="viewport"
  content="width=device-width, initial-scale=1.0, maximum-scale=1, user-scalable=no, viewport-fit=cover, interactive-widget=resizes-content"
/>
<link rel="manifest" href="/manifest.webmanifest" />
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
<meta name="apple-mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-status-bar-style" content="black" />
<meta name="apple-mobile-web-app-title" content="App Name" />
<meta name="theme-color" content="#191816" />
```

### 3.2. Web App Manifest

- `id`、`name`、`short_name`、`start_url`、`display: "standalone"`、`background_color`、`theme_color`、`icons`（最低 `192x192` と `512x512` の PNG）を定義する。
- `background_color` と `theme_color` はアプリの背景色と揃え、起動時の白フラッシュを防ぐ。
- `id` を明示し、将来 `start_url` にクエリ等を追加・変更しても同一アプリとして識別されるようにする。

```json
{
  "id": "/",
  "name": "App Name",
  "short_name": "App",
  "start_url": "/",
  "display": "standalone",
  "background_color": "#191816",
  "theme_color": "#191816",
  "icons": [
    { "src": "/icons/icon-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "/icons/icon-512.png", "sizes": "512x512", "type": "image/png" }
  ]
}
```

---

## 4. キャッシュ・Service Worker・エラー耐性

ホーム画面 PWA はブラウザタブと違い手動リロードしづらいため、古いバージョンに張り付かないキャッシュ設計と、通信失敗時の振る舞いを明確にする。

- **HTTP `Cache-Control` 方針**:
  - `sw.js`（登録 URL にハッシュを付けず固定パスにする）: `Cache-Control: no-cache, no-store, must-revalidate` を返し、毎回更新有無を確認させる。
  - HTML（`index.html`）および Manifest（`manifest.webmanifest` / `manifest.json`）: `no-cache`（または `max-age=0, must-revalidate`）とし、新しいアセット参照やメタ情報変更が即座に反映されるようにする。
  - コンテンツハッシュ付きの静的アセット（JS / CSS 等）: `public, max-age=31536000, immutable` で長期キャッシュする。
- **Service Worker（SW）の更新フロー**:
  - オフラインキャッシュや Web Push のために SW を導入する場合、新バージョンの `waiting` 状態で強制的に `skipWaiting()` + リロードすると入力中の画面や表示状態を壊すおそれがある。基本は更新可能通知を出してユーザー操作（または安全な画面遷移時）で `SKIP_WAITING` を送り、`controllerchange` 時に 1 回だけ再読み込みする。
- **オフライン／通信失敗時の扱い**:
  - オンライン前提のツールでは、無理に API 応答や画面全体をオフラインキャッシュせず、取得失敗時に「0 件・空状態」へ化けさせない。明確なエラー表示と再読み込み導線を出し、必要であれば最小のオフラインフォールバックページ（`offline.html`）のみを用意する。

---

## 5. 機械検証（`ui-validate.yml`）とレビュー確認の役割分担

独立 PWA アプリで共通ワークフロー [ui-validate.yml](../../.github/workflows/ui-validate.yml)（実装: [.github/workflows/validate/ui/](../../.github/workflows/validate/ui/)）を利用する場合は、`profile: "pwa"` を指定する。

| 観点 | 確認手段 | 内容 |
| :-- | :-- | :-- |
| `.css` の `:hover` ガード | **機械検証**（`ui-validate.yml` / `profile: "pwa"`） | [stylelint.config.mjs](../../.github/workflows/validate/ui/stylelint.config.mjs) の `defensive-css/no-accidental-hover` により、`@media (hover: ...)` 外の `:hover` を検出する |
| カラー設計・生カラー | **適用対象外**（自由） | `profile: "pwa"` では CSS の色ルールおよび `check-tsx-colors.mjs` は実行しない |
| HTML / Manifest・基盤 CSS・SW・導線 | **レビュー確認** | `<head>` メタタグ（`viewport-fit=cover`, `status-bar-style`）、Manifest、タップハイライト、`:focus-visible`、`44px` タッチ領域、入力欄 `16px` 以上、セーフエリア、スクロールロック、戻り導線、キャッシュ制御の遵守を確認する |
