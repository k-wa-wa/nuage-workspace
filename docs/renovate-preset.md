# Renovate 共通プリセット

`nuage-cluster`・`pechka`・`nuage-monitoring-stack` で Mend Renovate App を共通設定で運用するためのプリセット（[default.json](../default.json)）である。

## 主な仕様

- タイムゾーンは `Asia/Tokyo`、実行スケジュールは週 1 回月曜朝（`before 9am on monday`）とする。
- Dependency Dashboard を有効化する（`dependencyDashboard: { "enabled": true }`）。
- 対象マネージャーを `dockerfile`・`kubernetes`・`helmv3`・`kustomize`・`custom.regex` に限定し、言語パッケージや GitHub Actions の PR 大量発生を防ぐ。
- `prConcurrentLimit: 1` および `separateMajorMinor: false` により、更新を 1 つのグループ（`weekly-containers-and-charts` / `groupSlug: "weekly-containers"`）にまとめ、リポジトリごとに週 1 本の PR へ集約する。
- Conventional Commits（`chore(deps): ...`）と既定ラベル `dependencies` を付与する。

## 利用方法

各リポジトリの `renovate.json` から次のように継承する。

```json
{
  "$schema": "https://docs.renovatebot.com/renovate-schema.json",
  "extends": ["github>k-wa-wa/nuage-workspace"],
  "kubernetes": {
    "managerFilePatterns": ["/^k8s\\/.+\\.ya?ml$/"]
  }
}
```

- `kubernetes` マネージャーは既定で対象ファイルを持たないため、呼び出し側で `kubernetes.managerFilePatterns`（例: `nuage-cluster` は `/^manifests\/.+\.ya?ml$/`、`pechka` / `nuage-monitoring-stack` は `/^k8s\/.+\.ya?ml$/`）を明示する。
- PR プレビュー環境を起動するために `preview` ラベルが必要なリポジトリでは、トップレベルに `"addLabels": ["preview"]` を追加する（既定の `dependencies` ラベルを保持したまま `preview` が追加される）。

## `custom.regex` アノテーション

Helm values や Kustomize の `valuesInline` など、`kubernetes` / `kustomize` マネージャーが自動検出しない YAML 内のタグやバージョンには `# renovate:` コメントを付与する。

```yaml
      image:
        registry: docker.io
        repository: nginx/nginx-unprivileged
        pullPolicy: IfNotPresent
        # renovate: datasource=docker depName=nginx/nginx-unprivileged
        tag: "1.31.10-alpine-slim"
```

コメントは `tag:` 等の直前だけでなく、`image:` や `registry:` / `repository:` の直前に置いてもマッチする。オプションは `packageName=`（または `lookupName=`）・`versioning=`・`extractVersion=`・`registryUrl=` の順で併用できる。
