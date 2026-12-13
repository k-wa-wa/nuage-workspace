# 共通 GitHub Actions ワークフロー

各リポジトリから `workflow_call` で呼び出す共通 Reusable Workflow 群である。詳細な入力パラメータや検証ルールは各ワークフロー定義および [validate/k8s/](validate/k8s/)・[validate/ui/](validate/ui/) を参照すること。

なお、Go バックエンドの設計標準と各モジュール内の `go test ./...` による依存方向検査については [docs/backend-architecture.md](../../docs/backend-architecture.md) を参照すること。

## 一覧

| ファイル | 役割 |
| :-- | :-- |
| `docker-build-push.yml` | Docker イメージのビルド、Trivy 脆弱性スキャン（合格時のみ GHCR へ push）、PR プレビューコメント投稿 |
| `k8s-validate.yml` | Kustomize ビルド、`yamllint` / `kubeconform` / `pluto` 検証、Conftest（Rego）による k8s 標準ポリシー検査 |
| `ui-validate.yml` | Stylelint と軽量チェッカによる UI 基本ルール検査（`profile: "nuage"` で CSS/TSX の生カラー禁止・`:hover` ガード、`profile: "pwa"` で `:hover` ガードのみ） |
| `ci.yml` | このリポジトリ内の Rego ポリシーテスト、UI lint テスト、`shellcheck`、ワークフロー YAML の lint（他リポジトリからは呼ばない） |

## 使い方

### `docker-build-push.yml`

呼び出し側には `contents: read`・`packages: write`・`pull-requests: write` の権限が必要である。

```yaml
permissions:
  contents: read
  packages: write
  pull-requests: write

jobs:
  docker-build-push:
    uses: k-wa-wa/nuage-workspace/.github/workflows/docker-build-push.yml@master
    with:
      context: ./api
      image: ghcr.io/${{ github.repository }}-api
```

### `k8s-validate.yml`

`targets` に渡した対象（Kustomize ディレクトリ、`kustomization.yaml(.yml)` / `Kustomization`、単体 YAML ファイル、非 Kustomize フォルダ、glob パターン）を自動判別し、標準チェック（`kubeconform` / `pluto` / `keel.rego` / `resources.rego` / `probes.rego`、および `yamllint-path` 指定時は `yamllint`）を実行する。さらに `prod: true` で `ha.rego`、`preview: true` で `preview.rego` を追加適用できる（`prod` と `preview` の同時指定は不可）。

```yaml
permissions:
  contents: read

jobs:
  validate-prod:
    uses: k-wa-wa/nuage-workspace/.github/workflows/k8s-validate.yml@master
    with:
      targets: "k8s/overlays/prod"
      prod: true
      yamllint-path: "k8s"

  validate-preview:
    uses: k-wa-wa/nuage-workspace/.github/workflows/k8s-validate.yml@master
    with:
      targets: "k8s/overlays/preview"
      preview: true
```

複数ターゲットを混在させる場合は `targets` にカンマまたは改行区切りで並べる（既存プロジェクトで段階的に導入する場合は `fail-on-policy: false` や `nuage.io/ignore-*` アノテーションと併用する）。

```yaml
jobs:
  validate-common:
    uses: k-wa-wa/nuage-workspace/.github/workflows/k8s-validate.yml@master
    with:
      enable-helm: true
      yamllint-path: "manifests"
      fail-on-policy: false
      targets: |
        manifests/bootstrap/kustomization.yaml
        manifests/apps/*.yaml
```

#### ローカル実行（各リポジトリの `k8s/lint.sh`）

同じ検証処理をローカルの `k8s/lint.sh` からも実行できる。手元に `nuage-workspace` がある場合はローカルの [run.sh](validate/k8s/run.sh) を使い、無い場合は `master` から一時取得する。

```bash
#!/usr/bin/env nix-shell
#!nix-shell -i bash -p kustomize kubeconform pluto conftest jq yamllint -I nixpkgs=channel:nixpkgs-unstable
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"

LOCAL_RUNNER="${HOME}/ghq/github.com/k-wa-wa/nuage-workspace/.github/workflows/validate/k8s/run.sh"
if [ -x "$LOCAL_RUNNER" ]; then
  RUNNER="$LOCAL_RUNNER"
else
  TMP_DIR="$(mktemp -d)"
  trap 'rm -rf "$TMP_DIR"' EXIT
  curl -sSfL "https://github.com/k-wa-wa/nuage-workspace/archive/refs/heads/master.tar.gz" \
    | tar -xz -C "$TMP_DIR" "nuage-workspace-master/.github/workflows/validate/k8s"
  RUNNER="${TMP_DIR}/nuage-workspace-master/.github/workflows/validate/k8s/run.sh"
fi

# 例: "$RUNNER" --yamllint-path k8s --prod k8s/overlays/prod
# 例: "$RUNNER" --preview k8s/overlays/preview
# 例: "$RUNNER" manifests/bootstrap/kustomization.yaml manifests/apps/*.yaml
"$RUNNER" --prod k8s/overlays/prod
```

### `ui-validate.yml`

`target-dir` 配下の `.css` / `.tsx` / `.jsx`（既定で `*.test.*`, `*.spec.*`, `*.stories.*`, `*.config.*`, `*.d.ts`, `e2e/`, `mocks/`, `public/`, `.storybook/`, `tests/`, `node_modules/`, `.next/`, `dist/` 等を除外）を対象に、`profile` に応じた自動検証を行う。

- **`profile: "nuage"`（既定値）**:
  - **CSS**: 生カラー直書き禁止（`color-no-hex`, `color-named`, `function-disallowed-list`）と `:hover` ガード（`defensive-css/no-accidental-hover` により `@media (hover: ...)` 外の `:hover` を検出。`@media (hover: none)` の除外等の条件精査は [docs/ui/pwa-design.md](../../docs/ui/pwa-design.md) に基づきレビューで確認する）。`entry-css` を指定した場合は、そのファイルのみ `:root` トークン定義のため色ルールを除外する（`:hover` ガードは有効）。
  - **TSX / JSX**: `style={{ ... }}` インラインスタイル内の生カラー（`#hex`, `rgb(`, `rgba(`, `hsl(`, `hsla(`）および Tailwind 任意値カラークラス（`bg-[#...]` 等）の禁止。
- **`profile: "pwa"`**:
  - **CSS**: `:hover` ガード（`defensive-css/no-accidental-hover`）のみ実行し、生カラー禁止ルールは無効化する（`entry-css` 指定時も同ファイルに対する `:hover` ガードは維持する）。
  - **TSX / JSX**: 走査・生カラー検査は実行しない。

※ `<style>{...}</style>` ブロック・JS 設定オブジェクト・エントリ CSS 基盤ガードレール・定性デザイン原則は [docs/ui/pwa-design.md](../../docs/ui/pwa-design.md) および [docs/ui/nuage-design.md](../../docs/ui/nuage-design.md) に基づきレビューで確認する。

```yaml
permissions:
  contents: read

jobs:
  # Nuage デザインシステム準拠（profile 省略時は "nuage"）
  validate-ui:
    uses: k-wa-wa/nuage-workspace/.github/workflows/ui-validate.yml@master
    with:
      target-dir: "frontend"
      entry-css: "app/globals.css"

  # Nuage 非依存の独立 PWA アプリ向け（:hover ガードのみ）
  validate-pwa:
    uses: k-wa-wa/nuage-workspace/.github/workflows/ui-validate.yml@master
    with:
      profile: "pwa"
      target-dir: "src"
```

既存リポジトリへ段階導入する場合は `fail-on-policy: false` や `exclude`、例外コメント（CSS は `/* stylelint-disable-next-line <rule> */`、TSX/JSX は行末・直前行の `nuage-ui-ignore-color`）を併用する。

```yaml
jobs:
  validate-ui:
    uses: k-wa-wa/nuage-workspace/.github/workflows/ui-validate.yml@master
    with:
      target-dir: "frontend"
      entry-css: "app/globals.css"
      exclude: |
        legacy/**
      fail-on-policy: false
```

#### ローカル実行

動作要件として **Node.js 22.5 以上**（`fs.globSync` / `path.matchesGlob` 対応）が必要である。手元に `nuage-workspace` がある場合は直接参照し、無い場合は `master` から一時取得する。`profile` を切り替える場合は `UI_PROFILE` 環境変数（`"nuage"` または `"pwa"`、未指定時は `"nuage"`）を指定する。

```bash
UI_DIR="${HOME}/ghq/github.com/k-wa-wa/nuage-workspace/.github/workflows/validate/ui"
if [ ! -d "${UI_DIR}" ]; then
  TMP_DIR="$(mktemp -d)"
  trap 'rm -rf "$TMP_DIR"' EXIT
  curl -sSfL "https://github.com/k-wa-wa/nuage-workspace/archive/refs/heads/master.tar.gz" \
    | tar -xz -C "$TMP_DIR" "nuage-workspace-master/.github/workflows/validate/ui"
  UI_DIR="${TMP_DIR}/nuage-workspace-master/.github/workflows/validate/ui"
fi
[ -d "${UI_DIR}/node_modules" ] || npm ci --prefix "$UI_DIR"

# Nuage プロファイル（UI_PROFILE 省略時の既定）
(
  export REPO_ROOT="$PWD" TARGET_DIR="frontend" ENTRY_CSS="app/globals.css"
  cd -- "$UI_DIR"
  node ./lint.mjs
)

# 独立 PWA プロファイル（:hover ガードのみ）
(
  export REPO_ROOT="$PWD" TARGET_DIR="src" UI_PROFILE="pwa"
  cd -- "$UI_DIR"
  node ./lint.mjs
)
```
