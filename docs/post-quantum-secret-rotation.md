# 耐量子暗号（PQC）移行 Phase 1: シークレット値ローテーション手順・実施記録

[post-quantum-migration.md](post-quantum-migration.md) の Phase 1 ステップ 2-D（過去 Git コミット履歴の旧 X25519 暗号文に対する HNDL 対策）として実施する、SOPS 管理下シークレット値の段階的ローテーション手順と進捗記録である。

---

## 1. 対象と進捗一覧

### 1.1 外部サービスのキー・トークン（最優先）

| # | サービス | キー名 | SOPS ファイル（リポジトリ） | 状態 | 備考 |
| :-: | :--- | :--- | :--- | :---: | :--- |
| 1 | **GitHub** | `github_access_token` | `terraform/secrets.yaml` (`nuage-cluster`) | **完了** | NixOS 12 ホスト `access-tokens-env` 用（`d73f635`） |
| 2 | **GitHub** | `github_access_token` | `scripts/secrets.yaml` (`nuage-cluster`) | **完了** | Argo CD Preview `pechka-preview-github-token` 用（`d73f635`） |
| 3 | **Cloudflare** | `CLOUDFLARE_API_TOKEN` | `manifests/apps/cert-manager/overlays/prod/secrets.yaml` (`nuage-cluster`) | **完了** | cert-manager ACME DNS-01 (`wpcapp.net`) 用（`d73f635`） |
| 4 | **Cloudflare** | `cloudflare_api_token` / `cloudflare_account_id` | `terraform/secrets.yaml` (`nuage-cluster`) | **完了（削除）** | `secrets.local.yaml` 方式へ移行済みのためキー削除（`d73f635`） |
| 5 | **Cloudflare Tunnel** | `TUNNEL_TOKEN` | `k8s/overlays/prod/secrets/prod-secrets.yaml` (`nuage-honeytrap`) | **完了** | Terraform (`random_id.tunnel_secret`) で更新（`43823cc`） |
| 6 | **さくらインターネット (AI Engine)** | `SAKURA_API_KEY` | `manifests/apps/litellm/overlays/prod/secrets.yaml` (`nuage-cluster`) | **完了** | LiteLLM 用（`fce9cfc`, `cf52fdb`） |
| 7 | **さくらインターネット (AI Engine)** | `OPENAI_API_KEY` | `k8s/overlays/prod/secrets/prod-secrets.yaml` (`pechka`) | **完了** | `pechka` `tech-feed` 用（`9225309`。廃止は別セッションで実施） |
| 8 | **Google (Gemini)** | `GEMINI_API_KEY` | `manifests/apps/litellm/overlays/prod/secrets.yaml` (`nuage-cluster`) | **完了** | LiteLLM 用（`fce9cfc`, `cf52fdb` でファイル更新。廃止は別セッションで実施） |

### 1.2 内部インフラ・認証系（外部キー完了後に順次実施）

- **鍵・証明書系**:
  - `nuage-cluster/.ssh/login-keys.yaml`（`nixos`, `pve-root`, `omada`）
  - `nuage-cluster/terraform/pve/hosts-secrets/host-keys.yaml`（15 ホスト SSH ホスト鍵）
  - `nuage-cluster/terraform/pve/hosts-secrets/ssh-ca.yaml`（SSH CA 秘密鍵）
  - `nuage-cluster/nix/hosts/atelier/secrets.yaml`（`agent_ed25519`）
  - `nuage-cluster/terraform/truenas/secrets.yaml`（`private_key`）
  - `nuage-cluster/manifests/apps/spire/overlays/prod/secrets.yaml`（`UPSTREAM_CA_KEY`）
  - `nuage-monitoring-stack/k8s/overlays/prod/secrets/prod-secrets.yaml`（`VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` ※再発行時は既存 Web Push 購読の再登録が必要）
- **内部パスワード・接続資格情報系**:
  - `nuage-cluster/terraform/secrets.yaml`（`proxmox_password`, `pbs_password`）
  - `nuage-cluster/nix/hosts/postgres-cluster/secrets.yaml`
  - `nuage-cluster/nix/hosts/swfs-cluster/secrets.yaml`
  - `nuage-cluster/nix/hosts/bluray-extractor/secrets.yaml`
  - `nuage-cluster/nix/hosts/loadbalancer/secrets.yaml`
  - `nuage-cluster/nix/hosts/mainframe/secrets.yaml`
  - `pechka/k8s/overlays/prod/secrets/prod-secrets.yaml`（MongoDB / MinIO / DB パスワード）
  - `pechka/k8s/overlays/preview-secret/secrets/preview-seed-secrets.yaml`
- **対象外（ローテーション不要）**:
  - `nuage-cluster/terraform/pve/hosts-secrets/sops-age-keys.yaml`（Phase 1 ステップ 2-B-1 で新規生成した PQ Age 秘密鍵のため旧暗号文が存在しない）

---

## 2. 共通前提（Mac 側作業環境）

Mac 側の SOPS 鍵（`~/.config/sops/age/keys.txt`）と `kubeconfig` を前提とする。

```bash
export PATH="$HOME/.nix-profile/bin:$PATH"
export SOPS_AGE_KEY_FILE="$HOME/.config/sops/age/keys.txt"
export KUBECONFIG="$HOME/ghq/github.com/k-wa-wa/nuage-cluster/terraform/vpc/zone-private-k8s/kubeconfig"
```

---

## 3. 実施済み手順と記録: #1〜#4 GitHub PAT / Cloudflare API Token（2026-12-06）

### 3.1 発行したトークンの権限（最小権限）

1. **GitHub Fine-grained PAT（2 本: NixOS ホスト用 / Argo CD Preview 用）**
   - **Repository access**: `Public Repositories (read-only)`
   - **Permissions**: 追加権限なし（公開リポジトリの読み取り専用として API レートリミット回避のみに使用）
2. **Cloudflare Custom API Token（1 本: cert-manager DNS-01 用）**
   - **Permissions**: `Zone > DNS > Edit`（一覧表示では `DNS Write`）、`Zone > Zone > Read`（一覧表示では `Zone Read`）
   - **Zone Resources**: `Include > Specific zone > wpcapp.net`

### 3.2 SOPS 更新と反映手順

1. `nuage-cluster` で以下 3 ファイルを `sops` 編集し、`bash scripts/check-sops.sh` 通過後に反映（コミット `d73f635`）。
   - `terraform/secrets.yaml`: `github_access_token` を更新し、未使用の `cloudflare_api_token` / `cloudflare_account_id` を削除。
   - `scripts/secrets.yaml`: `github_access_token` を更新。
   - `manifests/apps/cert-manager/overlays/prod/secrets.yaml`: `CLOUDFLARE_API_TOKEN` を更新。
2. NixOS 12 ホストへの配布と `nix-daemon` 再起動:
   ```bash
   cd ~/ghq/github.com/k-wa-wa/nuage-cluster
   ssh-add .ssh/keys/pve-root
   terragrunt --working-dir terraform/pve/hosts-secrets plan
   terragrunt --working-dir terraform/pve/hosts-secrets apply

   for h in lb-1 lb-2 lb-3 egress-gateway chaos-monitor pg-cluster-1 pg-cluster-2 pg-cluster-3 mainframe swfs-cluster-1 swfs-cluster-2 swfs-cluster-3; do
     ssh "$h" 'sudo systemctl restart nix-daemon && systemctl is-active nix-daemon'
   done
   ```
3. Argo CD Preview Secret の更新:
   ```bash
   GITHUB_TOKEN=$(sops -d --extract '["github_access_token"]' scripts/secrets.yaml)
   kubectl create secret generic pechka-preview-github-token \
     --namespace argocd \
     --from-literal=token="$GITHUB_TOKEN" \
     --dry-run=client -o yaml | kubectl apply -f -
   unset GITHUB_TOKEN
   ```
4. `cert-manager-prod` の同期:
   ```bash
   kubectl -n argocd annotate application cert-manager-prod argocd.argoproj.io/refresh=hard --overwrite
   kubectl -n argocd get application cert-manager-prod
   ```
5. 反映確認（SHA-256 一致・`Ready` 確認・`lb-1` の `nixos-upgrade` 疎通）の後、GitHub / Cloudflare 側で旧トークンを失効（Revoke）。

### 3.3 実施後チェック結果（2026-12-06 確認）

- `nuage-cluster` コミット `d73f635`: 3 ファイルの更新および `terraform/secrets.yaml` からの `cloudflare_api_token` / `cloudflare_account_id` 削除を確認。全受信者（`recipient:`）が `age1pq1...` のみであることも確認済み。
- GitHub Actions（`d73f635`）: `sops-check`・`Validate Apps Root Manifests / Validate K8s Manifests`・`Validate Bootstrap / Validate K8s Manifests`・`Validate Prod Apps / Validate K8s Manifests` の全 4 件が `success`。
- NixOS 12 ホスト実機: 12 台すべてで `/var/lib/nix-provisioning/access-tokens-env` の更新（`17:35:34`）および直後の `nix-daemon` 再起動（`17:35:58`〜`17:36:03`、`active`）を確認。代表機 `lb-1` の `nixos-upgrade`（`17:37:04`）が `Healthcheck passed` で完了していることも確認済み。

---

## 4. 実施済み手順と記録: #5 Cloudflare Tunnel (`TUNNEL_TOKEN`)（2026-12-06）

`nuage-honeytrap` の `TUNNEL_TOKEN` は `nuage-cluster/terraform/cloudflare/main.tf` の `random_id.tunnel_secret` から生成されているため、Terraform 側で再生成して反映した。

### 4.1 実施手順

1. `nuage-cluster` と `nuage-honeytrap` を最新化:
   ```bash
   cd ~/ghq/github.com/k-wa-wa/nuage-cluster && git switch master && git pull --ff-only
   cd ~/ghq/github.com/k-wa-wa/nuage-honeytrap && git switch master && git pull --ff-only
   ```
2. Cloudflare Web UI で作業用一時トークンを発行し、`terraform/cloudflare/secrets.local.yaml` に設定して `random_id.tunnel_secret` をローテーション:
   ```bash
   cd ~/ghq/github.com/k-wa-wa/nuage-cluster
   terragrunt --working-dir terraform/cloudflare plan -replace='random_id.tunnel_secret'
   terragrunt --working-dir terraform/cloudflare apply -replace='random_id.tunnel_secret'
   NEW_TUNNEL_TOKEN="$(terragrunt --working-dir terraform/cloudflare output -raw honeytrap_tunnel_token)"
   printf '%s' "$NEW_TUNNEL_TOKEN" | pbcopy
   unset NEW_TUNNEL_TOKEN
   ```
3. `nuage-honeytrap` の SOPS 更新・検証・コミット & push:
   ```bash
   cd ~/ghq/github.com/k-wa-wa/nuage-honeytrap
   sops k8s/overlays/prod/secrets/prod-secrets.yaml
   grep -E 'recipient:' k8s/overlays/prod/secrets/prod-secrets.yaml
   sops -d k8s/overlays/prod/secrets/prod-secrets.yaml >/dev/null
   kubectl kustomize k8s/overlays/prod >/dev/null
   git add k8s/overlays/prod/secrets/prod-secrets.yaml
   git commit -m "update: secretローテーション"
   git push origin master
   ```
4. Argo CD 同期・`cloudflared` 再起動・検証:
   ```bash
   kubectl -n argocd annotate application nuage-honeytrap-app argocd.argoproj.io/refresh=hard --overwrite
   kubectl -n argocd get application nuage-honeytrap-app
   kubectl -n nuage-honeytrap rollout restart deployment/cloudflared
   kubectl -n nuage-honeytrap rollout status deployment/cloudflared
   sops -d --extract '["TUNNEL_TOKEN"]' k8s/overlays/prod/secrets/prod-secrets.yaml | tr -d '\n' | sha256sum
   kubectl -n nuage-honeytrap get secret cloudflared-token -o jsonpath='{.data.TUNNEL_TOKEN}' | base64 -d | sha256sum
   ```
5. 後片付け: `terraform/cloudflare/secrets.local.yaml` を削除し、作業用一時トークンを Cloudflare Web UI から失効（Revoke）。

### 4.2 実施後チェック結果（2026-12-06 確認）

- `nuage-honeytrap` コミット `43823cc`: `k8s/overlays/prod/secrets/prod-secrets.yaml` のみが更新され、受信者（`recipient:`）が 3 件とも `age1pq1...` のみであることを確認。
- GitHub Actions（`43823cc`）: `Validate K8s Manifests (prod) / Validate K8s Manifests`・`docker-build-push / Build and Push`・`Test & Build` の全 3 件が `success`。

---

## 5. 次ステップ手順: #6〜#8 さくら AI Engine / Google Gemini API キー

`pechka` の `OPENAI_API_KEY` と `nuage-cluster`（`litellm`）の `SAKURA_API_KEY` は同一のさくら AI Engine キーであった。なお、`OPENAI_API_KEY` および `GEMINI_API_KEY` 自体の廃止（コード・マニフェストからの削除）は別セッションで実施し、ここでは HNDL 対策として旧キーを即時失効できるようキー値の更新のみを行う。

### 5.1 Web UI で新しい API キーを発行する

1. **さくらインターネット（AI Engine）**: 新しい API キーを発行する（別セッションで `pechka` 側だけ先に無効化しやすいよう、`litellm` 用と `pechka` 用で 2 本発行するか、暫定共用なら 1 本発行する）。
2. **Google AI Studio / GCP**: 新しい `GEMINI_API_KEY` を 1 本発行する。

### 5.2 `nuage-cluster`（`SAKURA_API_KEY`・`GEMINI_API_KEY`）の更新・検証・push

```bash
export PATH="$HOME/.nix-profile/bin:$PATH"
export SOPS_AGE_KEY_FILE="$HOME/.config/sops/age/keys.txt"
export KUBECONFIG="$HOME/ghq/github.com/k-wa-wa/nuage-cluster/terraform/vpc/zone-private-k8s/kubeconfig"

cd ~/ghq/github.com/k-wa-wa/nuage-cluster
git switch master && git pull --ff-only

sops manifests/apps/litellm/overlays/prod/secrets.yaml

grep -E 'recipient:' manifests/apps/litellm/overlays/prod/secrets.yaml
sops -d manifests/apps/litellm/overlays/prod/secrets.yaml >/dev/null && echo "sops decrypt OK"
bash scripts/check-sops.sh
kubectl kustomize manifests/apps/litellm/overlays/prod >/dev/null && echo "kustomize OK"

git add manifests/apps/litellm/overlays/prod/secrets.yaml
git commit -m "update: litellm APIキーローテーション"
git push origin master
```

### 5.3 `pechka`（`OPENAI_API_KEY`）の更新・検証・push

```bash
cd ~/ghq/github.com/k-wa-wa/pechka
git switch master && git pull --ff-only

sops k8s/overlays/prod/secrets/prod-secrets.yaml

grep -E 'recipient:' k8s/overlays/prod/secrets/prod-secrets.yaml
sops -d k8s/overlays/prod/secrets/prod-secrets.yaml >/dev/null && echo "sops decrypt OK"
kubectl kustomize k8s/overlays/prod >/dev/null && echo "kustomize OK"

git add k8s/overlays/prod/secrets/prod-secrets.yaml
git commit -m "update: secretローテーション"
git push origin master
```

### 5.4 Argo CD 同期・`litellm` 再起動・反映確認

```bash
kubectl -n argocd annotate application litellm-prod argocd.argoproj.io/refresh=hard --overwrite
kubectl -n argocd annotate application pechka-app argocd.argoproj.io/refresh=hard --overwrite
kubectl -n argocd get application litellm-prod pechka-app

kubectl -n litellm rollout restart deployment/litellm
kubectl -n litellm rollout status deployment/litellm

cd ~/ghq/github.com/k-wa-wa/nuage-cluster
sops -d --extract '["SAKURA_API_KEY"]' manifests/apps/litellm/overlays/prod/secrets.yaml | tr -d '\n' | sha256sum
kubectl -n litellm get secret litellm-secret -o jsonpath='{.data.SAKURA_API_KEY}' | base64 -d | sha256sum
sops -d --extract '["GEMINI_API_KEY"]' manifests/apps/litellm/overlays/prod/secrets.yaml | tr -d '\n' | sha256sum
kubectl -n litellm get secret litellm-secret -o jsonpath='{.data.GEMINI_API_KEY}' | base64 -d | sha256sum

cd ~/ghq/github.com/k-wa-wa/pechka
sops -d --extract '["OPENAI_API_KEY"]' k8s/overlays/prod/secrets/prod-secrets.yaml | tr -d '\n' | sha256sum
kubectl -n pechka get secret openai-secret -o jsonpath='{.data.OPENAI_API_KEY}' | base64 -d | sha256sum

kubectl -n litellm get pods
kubectl -n litellm logs deployment/litellm --tail=30
```

### 5.5 旧 API キーの失効

反映確認後、さくらインターネット側で旧共通キー（旧 `SAKURA_API_KEY` / 旧 `OPENAI_API_KEY`）を、Google AI Studio / GCP 側で旧 `GEMINI_API_KEY` を無効化・削除する。

### 5.6 実施後チェック結果（2026-12-06 確認）

- **`nuage-cluster` コミット `fce9cfc`・`cf52fdb`**:
  - `manifests/apps/litellm/overlays/prod/secrets.yaml` が更新され、受信者（`recipient:`）3 件がすべて `age1pq1...` のみであることを確認。
  - GitHub Actions（`cf52fdb`）: `sops-check` および K8s Manifest 検証 3 件の全 4 件が `success`。
- **`pechka` コミット `9225309`**:
  - `k8s/overlays/prod/secrets/prod-secrets.yaml` のみが更新され、受信者（`recipient:`）3 件がすべて `age1pq1...` のみであることを確認。
  - GitHub Actions（`9225309`）: `Validate K8s (prod)`・`Validate K8s (preview)`・`Validate Pechka Specific Checks` の全 3 件が `success`。
