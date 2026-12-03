---
name: remediate-ssvc-findings
description: SSVC 脆弱性（immediate / out-of-cycle / active exploitation）・未登録資産（unregistered）の調査から、コンテナやライブラリの原因特定・互換性検証、複数リポジトリ横断の改修（Orca 子ワークツリー + autopilot-run）までを一貫して行う定型手順である。
---

# SSVC 脆弱性・未登録資産の是正手順

SSVC 評価で検出された脆弱性および未登録資産を調査し、複数リポジトリにまたがるベースイメージ・コンテナ・依存ライブラリ・資産宣言の更新を安全に進めるための定型手順である。

---

## 1. SSVC 検出・実環境調査

### 1.1 VictoriaLogs からの最新評価結果取得

クラスタ上の `autopilot` ServiceAccount は `kubectl get vulnerabilityreports` に対して `Forbidden` となるため、Grafana API 経由で VictoriaLogs（データソース UID: `VictoriaLogs`）へ LogsQL クエリを投げて最新の `run_id` の指摘を取得する。

- **エンドポイント**: `POST https://monitoring.wpcapp.net/grafana/api/ds/query`
- **ダッシュボード定義の参照先**: `~/ghq/github.com/k-wa-wa/nuage-monitoring-stack/k8s/trivy-operator/dashboards/trivy-operator.json`
  - `id: 109`（`SSVC: Active Exploitation CVE Details`）: `exploitation:="active"` の一覧
  - `id: 104`（`SSVC: Immediate & Out-of-Cycle CVE Details`）: `decision:="immediate"` / `"out-of-cycle"` の一覧

#### 最新の `eval_done` と対象 `ssvc_finding` を取得するコマンド例

```bash
curl -sS -X POST 'https://monitoring.wpcapp.net/grafana/api/ds/query' \
  -H 'Content-Type: application/json' \
  -d '{
    "queries": [{
      "refId": "A",
      "datasource": {"type": "victoriametrics-logs-datasource", "uid": "VictoriaLogs"},
      "expr": "kubernetes.pod_namespace:=\"ssvc\" event:=\"ssvc_finding\" (exploitation:=\"active\" OR decision:=\"immediate\" OR decision:=\"unregistered\") run_id:in(_time:36h kubernetes.pod_namespace:=\"ssvc\" event:=\"eval_done\" | sort by (_time desc) | limit 1 | keep run_id) | fields source, target, container, cve_id, pkg_name, installed_version, fixed_version, decision, exploitation, exploitation_source, exposure, human_impact, epss | limit 200",
      "queryType": "instant"
    }],
    "from": "now-36h",
    "to": "now"
  }' | python3 -c '
import json, sys
data = json.load(sys.stdin)
frame = data["results"]["A"]["frames"][0]
fields = [f["name"] for f in frame["schema"]["fields"]]
labels_idx = fields.index("labels")
for row in frame["data"]["values"][labels_idx]:
    print(json.dumps(row, ensure_ascii=False))
'
```

件数サマリだけを確認したい場合は `expr` を `kubernetes.pod_namespace:="ssvc" event:="eval_done" | sort by (_time desc) | limit 1` にする。`out-of-cycle` や `unknown` を追う場合は括弧内のフィルタ条件を差し替える。

### 1.2 稼働中の実イメージとリポジトリ横断の洗い出し

SSVC 指摘の `target`（`<namespace>/<workload>` やリポジトリ名）だけで判断せず、稼働中の実イメージと全リポジトリの定義を突き合わせる。

1. **稼働中 Pod の実イメージ一覧を取得する**（`initContainers` も含める）:
   ```bash
   kubectl get pods -A -o json | jq -r '
     .items[] | .metadata.namespace as $ns | .metadata.name as $pod |
     ((.spec.initContainers // [])[] | "\($ns)\t\($pod)\tinit:\(.name)\t\(.image)"),
     ((.spec.containers // [])[] | "\($ns)\t\($pod)\t\(.name)\t\(.image)")
   '
   ```
2. **ローカルの全リポジトリを横断検索する**:
   ```bash
   rg -n '<イメージ名またはパッケージ名>' ~/ghq/github.com/k-wa-wa/
   ```
3. **未デプロイ・退役ディレクトリの切り分け**:
   - `~/ghq/github.com/k-wa-wa/nuage-cluster/docs/playbooks-old` などの退役ドキュメントや、Argo CD の Application / ApplicationSet から参照されていない未デプロイ資材を稼働対象と混同しない。
   - 対象コンテナ・Helm チャート・`Dockerfile`・依存マニフェスト（`package.json`, `go.mod`, `flake.nix`, `pyproject.toml` 等）を漏れなく列挙する。

---

## 2. 原因特定と影響調査

### 2.1 コンテナの場合

#### Helm チャート既定値と上書き可否の確認

`kustomization.yaml` の `helmCharts:` を使っている場合、イメージタグが `values.yaml` で明示されているか、チャートの既定値に依存しているかを確認する。

```bash
kustomize build --enable-helm <kustomizationディレクトリ> | rg -n -C 3 'image:|readOnlyRootFilesystem:|runAsUser:|emptyDir:'
```

`kustomize build --enable-helm` を実行すると対象ディレクトリ配下に一時的な `charts/` ディレクトリが生成される場合があるため、確認後に不要な `charts/` を残さないよう注意する。

#### レジストリ API によるタグ移行・修正版パッケージの検証

旧リポジトリの更新停止・移行有無、および候補タグに修正版パッケージが含まれているかを Docker Hub Tags API と Docker Registry v2 API で直接確認する。

1. **Docker Hub Tags API で更新日時とタグ一覧を確認する**:
   ```bash
   curl -sS "https://hub.docker.com/v2/repositories/<namespace>/<repo>/tags?page_size=10&name=<フィルタ文字列>" \
     | python3 -c 'import json,sys; d=json.load(sys.stdin); print("\n".join(r["name"] + "\t" + r["last_updated"] for r in d.get("results",[])))'
   ```
   更新が止まっている場合（例: `nginxinc/nginx-unprivileged` → `nginx/nginx-unprivileged` への移行）は移行先リポジトリを確認する。

2. **Docker Registry v2 API でイメージレイヤ内の `/lib/apk/db/installed` 等を検証する**（Alpine 系で修正版バージョンを確認する例）:
   ```bash
   python3 -c '
   import io, json, tarfile, urllib.request

   repo = "nginx/nginx-unprivileged"
   tag = "1.31.10-alpine-slim"
   tok_url = f"https://auth.docker.io/token?service=registry.docker.io&scope=repository:{repo}:pull"
   tok = json.loads(urllib.request.urlopen(tok_url, timeout=15).read())["token"]
   headers = {
       "Authorization": f"Bearer {tok}",
       "Accept": "application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json",
   }
   man = json.loads(urllib.request.urlopen(urllib.request.Request(f"https://registry-1.docker.io/v2/{repo}/manifests/{tag}", headers=headers), timeout=15).read())
   if "manifests" in man:
       amd64 = [m for m in man["manifests"] if m.get("platform", {}).get("architecture") == "amd64"][0]
       digest_m = amd64["digest"]
       man = json.loads(urllib.request.urlopen(urllib.request.Request(f"https://registry-1.docker.io/v2/{repo}/manifests/{digest_m}", headers=headers), timeout=15).read())

   for layer in man["layers"]:
       digest = layer["digest"]
       blob = urllib.request.urlopen(urllib.request.Request(f"https://registry-1.docker.io/v2/{repo}/blobs/{digest}", headers={"Authorization": f"Bearer {tok}"}), timeout=30).read()
       with tarfile.open(fileobj=io.BytesIO(blob), mode="r:gz") as tf:
           names = set(tf.getnames())
           if "lib/apk/db/installed" in names:
               txt = tf.extractfile("lib/apk/db/installed").read().decode()
               for blk in txt.split("\n\n"):
                   lines = {l[:2]: l[2:] for l in blk.splitlines() if len(l) > 2 and l[1] == ":"}
                   if lines.get("P:") in ("brotli-libs", "libxslt", "gettext-envsubst"):
                       print(lines["P:"], lines.get("V:"))
           for f in sorted(n for n in names if n.startswith("docker-entrypoint.d/")):
               print("entrypoint:", f)
   '
   ```
   `fixed_version` 以上のバージョンが入っていること、および `Dockerfile` やマニフェストが前提とするバイナリ・スクリプトが同梱されていることを事実で確認する。

#### 軽量タグ化・バージョン統一時の互換性チェック項目

`-alpine-slim` 等への切り替えや複数サービス間のタグ統一を行う際は、以下を必ず確認する。

- **非特権ユーザー (`USER`)**: `runAsNonRoot: true` / `runAsUser` の UID と整合し、リッスンポートが非特権ポート（例: 8080）であるか。
- **読み取り専用ルート (`readOnlyRootFilesystem: true`)**: `/tmp`、`/var/cache/nginx`、`/var/run`、`/etc/nginx/conf.d` 等への書き込み先が `emptyDir` でマウントされているか。
- **テンプレート展開機能**: `/docker-entrypoint.d/`（例: `20-envsubst-on-templates.sh`）および `envsubst` / `gettext-envsubst` が `-slim` タグにも含まれているか。
- **動的モジュール**: `nginx.conf` 等で `load_module` による動的モジュール（`njs`, `xslt`, `image_filter` 等）を読み込んでおらず、`-slim` で削除されるモジュールに依存していないか。

### 2.2 ライブラリの場合

- **呼び出し箇所とテストの確認**: `rg` で該当パッケージの利用箇所をすべて洗い出し、単体テスト・統合テスト・ビルド（`nix build` / `npm test` / `go test` 等）の影響を確認する。
- **UI / VRT スナップショットの確認**: フロントエンド依存（Playwright / Vitest / VRT 等）を更新する場合は、スナップショット更新の要否や CI（`.github/workflows/ui-validate.yml` 等）への影響を確認する。
- **他リポジトリとの契約**: `AGENTS.md` §3 に従い、ポート・環境変数・出力形式・flake input 契約に影響がないか確認する。
- **退役コードの除外**: `~/ghq/github.com/k-wa-wa/nuage-cluster/docs/playbooks-old` のような過去の参考資料・退役コードは更新対象に含めない（必要な場合のみ別判断としてユーザーに確認する）。

---

## 3. SSVC 資産登録・例外の確認

`decision:="unregistered"` の指摘が出ている場合、または新規アプリ・ワークロードが追加されている場合は、`nuage-monitoring-stack` の SSVC 宣言ファイルを確認する。

- **資産宣言**: `~/ghq/github.com/k-wa-wa/nuage-monitoring-stack/k8s/ssvc/declarations/assets.yaml`
- **判定・記入基準**: `~/ghq/github.com/k-wa-wa/nuage-monitoring-stack/k8s/ssvc/declarations/README.md`
  - `human_impact`（`very high` / `high` / `medium` / `low`）の基準は `assets.yaml` 先頭コメントに従う。
  - `exposure` は Ingress の有無で自動判定される（`*.wpcapp.net` は `open` 扱い）。自動判定から下げるのは「同じ Namespace のアプリからしか使わないデータストア」に限り、Namespace は `exposure_reason`、workloads は `reason` を必須とする。
- **例外宣言**: `~/ghq/github.com/k-wa-wa/nuage-monitoring-stack/k8s/ssvc/declarations/overrides.yaml`
  - `unknown`（GHSA や Vulnrichment 欠損等）の人間判断、または該当機能未使用等による `not-affected` 判断にのみ使う。`expires`（`YYYY-MM-DD`）を必ず設定する。

未登録資産が見つかった場合は、脆弱性修正とあわせて `assets.yaml` への登録も今回の仕様に含めるかを仕様提案時に提示し確認する。

---

## 4. 複数リポジトリ横断の変更実行（Orca + autopilot）

### 4.1 仕様案の提示と合意

実装に入る前に、調査結果（対象リポジトリ・イメージ/パッケージ・互換性確認結果・未登録資産の有無）と修正方針の選択肢（推奨案付き）を提示し、ユーザーの合意を得る。

### 4.2 子ワークツリーの作成と `autopilot-run` による並行実行

合意後、対象リポジトリごとに現在のワークツリーを親とした子ワークツリーを作成する。

```bash
orca worktree create \
  --repo name:<repo> \
  --name <worktree-name> \
  --branch <prefix>/<kebab-case> \
  --parent-worktree active \
  --json
```

各ワークツリーに対して以下を行う。

1. ワークツリー直下の `.autopilot/request.md` に、依頼概要・調査で確定した対象ファイルと変更内容・検証コマンド・受け入れ条件を過不足なく記載する（`.autopilot/` はコミットしない）。
2. 各ワークツリーで `autopilot-run` をシェルツールの裏実行（完了通知を受け取れる実行方式）で起動し、実装・レビュー・ゲート検証・PR 作成までを並行で進める。

### 4.3 依存順とマージ後の反映経路の案内

すべての PR が揃ったら、ユーザーにマージ順と本番反映経路を案内する（PR のマージおよび既定ブランチへの push は人間が行う）。

- **依存順の明示**:
  - 共通プリセット（`nuage-workspace`）やアプリケーション本体の変更（`pechka`, `bare-web-proxy` 等）が先行し、それを参照するマニフェスト・`flake.lock` 更新（`nuage-cluster`）を後続にするなど、マージ順を明記する。
- **マージ後の反映経路**:
  - **k8s マニフェスト / 各アプリ `k8s/`**: `master` へマージ後、Argo CD が自動同期する。
  - **SSVC 評価結果（`assets.yaml` / `overrides.yaml` 含む）**: 翌日の CronJob（毎日 日本時間 5:00、`nuage-monitoring-stack/k8s/ssvc/cronjob.yaml`）で再評価される。即時確認したい場合は手動 Job 実行コマンド（`kubectl -n ssvc create job --from=cronjob/ssvc ssvc-manual-$(date +%s)`）を案内する。
  - **NixOS ホスト（flake input 変更を含む）**: `nuage-cluster` で `nix flake update <input> --flake ./nix` を実行して `master` へ入れたうえで、対象ホストごとに `ssh <host> 'sudo systemctl start nixos-upgrade; journalctl -u nixos-upgrade -n 20 --no-pager -o cat'` の実行コマンドを案内する。
