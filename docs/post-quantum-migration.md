# 耐量子暗号（PQC）移行インベントリ・段階的移行方針

本資料は、Tailscale v1.106+ へアップデート済みの環境を前提に、自宅サーバー全体における耐量子暗号（PQC）移行の対象・要否・可否を整理したドキュメントである。
弱点サマリーとなることを受け入れ、早急・根本的な対策のマスト化と今後の参考のため、あえて公開する。

---

## 1. 判定の前提

RSA および楕円曲線暗号（ECDH / X25519 / ECDSA / Ed25519）が将来 Shor のアルゴリズムによって破られる前提に立ち、Nuage 全リポジトリ（`nuage-cluster` / `pechka` / `nuage-monitoring-stack` / `nuage-honeytrap` / `nuage-workspace` 等）の暗号利用箇所を棚卸しする。

### 1.1 リスク区分と優先順位の前提

- **公開リポジトリの SOPS 暗号文（`age` / X25519）— 真の最優先（即座の HNDL 標的）**:
  - 通信路の多くは自宅 LAN（`192.168.5.0/24`）・SDN（`10.20.1.0/24`）というクローズドネットワークに閉じており、外部からの境界である Tailscale も `v1.106+` へアップデート済みである。そのため、閉域内の通信盗聴（Harvest Now, Decrypt Later: HNDL）のリスクは相対的に低い。
  - 一方、SOPS で暗号化されたファイル（`nuage-cluster` / `pechka` / `nuage-monitoring-stack` / `nuage-honeytrap`）は **PUBLIC リポジトリ** にコミットされており、誰でも今すぐ収集・保存できる。さらに中にはインフラ全体の鍵やパスワードが含まれるため、PQC 移行における最優先対象となる。
  - 鍵を `age1pq1...` へ切り替えただけでは過去の Git コミット履歴に残る旧暗号文を守れないため、鍵の移行後はシークレット値自体のローテーション（または Private リポジトリへの分離検討）までを一体で扱う。
- **閉域ネットワーク内および境界・外向きの鍵交換（KEM / ECDH / X25519）— 低〜中優先（HNDL 予防）**:
  - クローズドネットワーク内の通信（SSH / Cilium Ingress / SPIRE / Talos k8s API 等）は境界内で閉じており緊急度は低いが、設定変更や実機確認だけで導入できる項目が多いため、Phase 2 として段階的に有効化する。外部通信（`cloudflared` や外向き HTTPS）もあわせて確認する。
- **デジタル署名（ECDSA / Ed25519 / RSA）— 認証偽造リスク（上流成熟待ち）**:
  - 過去の署名を後から破っても実害は限定的だが、量子コンピュータ実用化後に秘密鍵を導出されると、CA 証明書・SSH ホスト鍵・JWT-SVID・バイナリ署名等の偽造が可能になる。
  - 署名アルゴリズム（ML-DSA 等）はクライアント・サーバー・CA・ライブラリ双方の対応が必要であり、エコシステム全体が移行途上にあるため、上流対応が整うのを待って Phase 3 で追従する。

### 1.2 共通鍵暗号・ハッシュ・MAC が移行対象外である理由

- **Shor のアルゴリズムの適用外**: Shor のアルゴリズムが解けるのは素因数分解問題（RSA）と離散対数問題（DH / ECDH / ECDSA / EdDSA / X25519）に限られる。
- **Grover のアルゴリズムへの耐性**: 共通鍵暗号（AES 等）・暗号学的ハッシュ（SHA-256 / SHA-512 等）・MAC（HMAC-SHA256）に対しては Grover のアルゴリズムによる探索の平方根高速化のみが効くため、鍵長・出力長が 256 bit 以上（AES-256、SHA-256 等）であれば 128 bit 相当以上の計算量安全性が残る。また、パスワードハッシュ（`bcrypt`、出力 184 bit）はパスワードのエントロピーで安全性が決まり、素因数分解・離散対数問題に依存しないため Shor の対象外である。したがってこれらはいずれも PQC 移行の対象外（不要）と判定する。

### 1.3 実測環境バージョン（atelier 上・2026-12-06 確認）

| ツール | 確認済みバージョン | 確認済み PQC 対応状況 |
| :--- | :--- | :--- |
| OpenSSH / OpenSSL | `OpenSSH_10.5p1` / `OpenSSL 3.6.4` | `ssh -Q kex`: `mlkem768x25519-sha256`, `mlkem768nistp256-sha256`, `sntrup761x25519-sha512`<br/>`ssh -Q key`: `ssh-mldsa44-ed25519@openssh.com`, `ssh-mldsa44-ed25519-cert-v01@openssh.com`（実験的 `@openssh.com` サフィックス付き） |
| age | `v1.3.2` | `age-keygen -pq` で `ML-KEM-768 + X25519` ハイブリッド鍵（`age1pq1...` / `AGE-SECRET-KEY-PQ-1...`）の生成に対応 |
| sops | `3.13.3` | ハイブリッド PQ age 受信者（`age1pq1...`）の暗号化・復号に対応 |

---

## 2. 全 18 対象の要否・可否マトリクス

Nuage 全体の暗号利用箇所を 18 項目に分類し、現状・要否・可否・ブロッカーを整理する。

| # | 対象 | 利用箇所 | 現状の暗号方式・確認済みバージョン | 要否 | 可否 | 理由・ブロッカー・緩和策 |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | **SOPS マスター鍵・Argo CD 鍵**<br/>(`*admin_key`, `*master_key`, `*argocd_key`) | `nuage-cluster/.sops.yaml`<br/>`pechka/.sops.yaml`<br/>`nuage-monitoring-stack/.sops.yaml`<br/>`nuage-honeytrap/.sops.yaml` | ハイブリッド PQ Age (`age1pq1...`) へ移行済み<br/>`age v1.3.2` / `sops 3.13.3` / `terragrunt v1.0.4` / `carlpett/sops 1.4.1` | **要**<br/>（最優先・残は中身更新） | **完了 (鍵・暗号文)**<br/>（値ローテーション待ち） | Argo CD は `sops` CLI + `yq` CMP へ置換済み（`k-wa-wa/nuage-cluster#187`）。公開 4 リポジトリの `.sops.yaml` と全 SOPS 暗号文を `age1pq1...` のみへ再暗号化し、Argo CD / Terraform / NixOS での復号を検証完了。過去コミットの暗号文保護のため、中身のシークレット値ローテーションが残る。 |
| 2 | **NixOS 各ホスト用 Age 鍵**<br/>(`*lb_1`〜`*atelier` 12 ホスト分) | `nuage-cluster/.sops.yaml`<br/>`nuage-cluster/nix/modules/sops.nix`<br/>`nuage-cluster/scripts/gen-host-age-keys.sh`<br/>`nuage-cluster/terraform/pve/hosts-secrets/` | ハイブリッド PQ Age (`age1pq1...`) へ移行済み<br/>`sops-nix` 最新化済み (`d797e27`) | **要**<br/>（1 とセット・完了） | **完了** | `ssh-to-age` 依存（`ssh_host_ed25519_key` 流用）を廃止し、12 ホストへ `age-keygen -pq` 鍵（`sops-age-key.txt`）を配布、`sops.age.keyFile` 有効化と `sops.age.sshKeyPaths = lib.mkForce [ ]` による古典鍵フォールバック停止まで完了（`k-wa-wa/nuage-cluster#189`, `#191`, `#192`, `#194`, `#195`）。 |
| 3 | **SSH 鍵交換 (KEX)**<br/>（Mac / atelier ↔ NixOS / Proxmox） | `nuage-cluster/.ssh/ssh_config`<br/>`nuage-cluster/nix/modules/common.nix`<br/>`nuage-cluster/terraform/root.hcl`<br/>`nuage-cluster/terraform/pve/hosts-secrets/modules/secrets/main.tf` | `OpenSSH_10.5p1` (NixOS 26.05)<br/>PVE / Terraform `bpg/proxmox` (`0.111.0`) | **要**<br/>（閉域のため低優先） | **可**<br/>（即時） | クローズドネットワーク内（LAN / SDN）の通信のため緊急度は低いが、NixOS 26.05 同士は `mlkem768x25519-sha256` に対応済みで設定により優先・強制可能。Proxmox VE は PVE 9 (Debian 13) なら `mlkem768`、PVE 8 なら `sntrup761` まで（実機版確認要）。Terraform provisioner の Go SSH クライアントは版依存。 |
| 4 | **SSH 認証鍵・ホスト鍵・SSH CA** | `nuage-cluster/scripts/gen-host-keys.sh`<br/>`nuage-cluster/scripts/gen-login-key.sh`<br/>`nuage-cluster/scripts/gen-atelier-agent-key.sh`<br/>`nuage-cluster/nix/modules/bootstrap.nix`<br/>`nuage-cluster/nix/modules/agent-user.nix`<br/>`nuage-cluster/.ssh/ssh-ca.pub` | すべて `ssh-ed25519` | **要**<br/>（閉域のため低優先） | **一部可**<br/>（時期尚早） | ホストなりすまし・不正ログイン・SPIRE `sshpop` 用証明書偽造の防止。OpenSSH `10.5p1` に実験的 `ssh-mldsa44-ed25519@openssh.com`（および `-cert-v01@openssh.com`）があるが（10.6 で正式化）、PVE・Terraform (`golang.org/x/crypto/ssh`)・SPIRE `sshpop` との互換リスクが大きく全面移行は時期尚早。 |
| 5 | **SSH ハニーポット** | `nuage-honeytrap/internal/honeypot/ssh/server.go` | `crypto/ed25519` 一時鍵 | **不要** | — | 全ログインを拒否し攻撃を記録する囮のため保護対象が存在しない。 |
| 6 | **Cilium Ingress (Envoy) TLS 1.3 鍵交換** | `nuage-cluster/manifests/bootstrap/cilium/kustomization.yaml`<br/>`nuage-cluster/manifests/bootstrap/cilium/values.yaml` | Cilium `1.19.6` Shared Envoy<br/>（全 Ingress: `pechka`, `monitoring-pwa`, `grafana`, `argocd`, `litellm`, `searxng`, `bare-web-proxy`, `nuage-home`, `hubble-ui`, PR preview） | **要**<br/>（閉域のため低〜中優先） | **可**<br/>（要実機確認） | 自宅 LAN / Tailscale 閉域内の HTTPS 終端であるため優先度は SOPS より下がるが、Envoy / BoringSSL で `X25519MLKEM768` が利用可能。Cilium `1.19.6` の既定有効化状況を実機（`openssl s_client` 等）で確認し、必要なら設定または更新で対応する。 |
| 7 | **Let's Encrypt 公開 TLS 証明書** | `nuage-cluster/manifests/apps/cert-manager/overlays/prod/clusterIssuer.yaml`<br/>`nuage-cluster/manifests/apps/cert-manager/overlays/prod/cert.yaml`<br/>`nuage-cluster/manifests/apps/cert-manager/base/kustomization.yaml` | ACME DNS-01 Cloudflare (`RSA/ECDSA`)<br/>`cert-manager v1.21.3` | **要**<br/>（中長期） | **不可**<br/>（外部待ち） | Let's Encrypt の耐量子証明書（Merkle Tree Certificates: MTC / ML-DSA）の一般提供目標は 2027 年初頭。`cert-manager v1.21.3` も Go 1.27 `crypto/mldsa` 統合および ACME MTC クライアント対応待ち。 |
| 8 | **クラスタ内自己署名 CA**<br/>(`ca-clusterissuer` / `hubble.cluster.wpc`) | `nuage-cluster/manifests/apps/cert-manager/base/issuer.yaml`<br/>`nuage-cluster/manifests/bootstrap/cilium/hubble-ingress.yaml` | `selfsigned-issuer` → 10 年 `root-ca` → `ca-clusterissuer` (`cert-manager v1.21.3`) | **要**<br/>（閉域のため低優先） | **不可**<br/>（ツール待ち） | `cert-manager v1.21.3` が ML-DSA 鍵生成・署名に未対応。 |
| 9 | **囮ドメイン CT 公開証明書** | `nuage-honeytrap/k8s/base/decoy-certificate.yaml` | `decoy-ct-publish`（ACME 発行、配信なし） | **不要** | — | Certificate Transparency ログ公開用の囮であり実トラフィック終端に使わない。 |
| 10 | **Cloudflare Tunnel (`cloudflared`)** | `nuage-honeytrap/k8s/base/cloudflared.yaml` | `cloudflare/cloudflared:latest`（`--post-quantum` 指定なし） | **要**<br/>（低〜中優先） | **可**<br/>（鍵交換） | 外部エッジと接続するトンネルだが、現状はハニーポット専用経路。`X25519MLKEM768` 対応済みで `--post-quantum` による強制が可能。証明書署名は Cloudflare エッジ側依存。 |
| 11 | **Tailscale VPN** | `nuage-cluster/nix/hosts/atelier/orca.nix`<br/>`nuage-cluster/terraform/vpc/zone-dev/atelier.tf`（構成本体は別管理） | WireGuard (X25519) + Tailscale `v1.106+` | **要**<br/>（境界のため最優先級） | **可**<br/>（更新済み前提） | 外部から自宅 LAN / `orca serve` に入る唯一の境界トンネル。Tailscale `v1.106+` でネイティブ ML-KEM-768 ハイブリッド鍵交換（Noise IKhfs）に対応済み（本資料は `v1.106+` アップデート済み前提）。ハイブリッド鍵交換は両端（subnet router と出先のスマホ・Mac クライアント）の対応が必要。 |
| 12 | **SPIRE Upstream CA・中間 CA・X.509-SVID** | `nuage-cluster/scripts/gen-spire-upstream-ca.sh`<br/>`nuage-cluster/manifests/apps/spire/base/upstream-ca.crt`<br/>`nuage-cluster/nix/modules/spire-upstream-ca.crt`<br/>`nuage-cluster/manifests/apps/spire/base/values.yaml`<br/>`nuage-cluster/manifests/apps/spire/base/kustomization.yaml`<br/>`nuage-cluster/nix/modules/spire-agent.nix` | ECDSA P-256 (`prime256v1`, 10 年)<br/>`upstream-ca.crt` を Git 管理<br/>Helm chart `0.31.0` = SPIRE `1.16.0` | **要**<br/>（秘密鍵を SOPS で保護・通信は閉域） | **部分可** | Git 公開ルート証明書から ECDSA 秘密鍵を復元されると `trustDomain: nuage` 全体の SVID 偽造が可能になる（ただし閉域内限定）。SPIRE `1.16.0` は TLS 鍵交換強制の `require_pq_kem` に対応済み（可）。一方、CA 鍵・X.509-SVID の ML-DSA 化（`ca_key_type = "ml-dsa-*"`）は開発段階であり、`sshpop`（#4）・`spiffe-helper` との連動も含め時期尚早（不可）。 |
| 13 | **SPIFFE JWT-SVID 署名・検証** | `nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/spiffe/verifier.go`<br/>`nuage-workspace/docs/service-auth.md` | `ES256/384/512`, `RS256/384/512`, `PS256/384/512` | **要**<br/>（閉域のため低優先） | **不可**<br/>（標準・SDK 待ち） | `nuage-bot` 等の特権認証トークン偽造防止。JOSE ML-DSA 標準化・SPIRE 発行・`golang-jwt/jwt` 検証がすべて揃う必要がある。当面は閉域分離と通信路の PQC KEM 化で緩和する。 |
| 14 | **`monitoring-pwa` セッション・ログイン認証** | `nuage-monitoring-stack/monitoring-pwa/backend/internal/usecase/auth.go` | `bcrypt` + `HMAC-SHA256` | **不要** | — | RSA / ECC を使用していないため Shor のアルゴリズムの影響を受けない。 |
| 15 | **Talos / Kubernetes 内部 PKI & API TLS** | `nuage-cluster/terraform/vpc/modules/k8s-cluster/talos.tf`<br/>`nuage-cluster/scripts/setup-autopilot-kubeconfig.sh`<br/>`nuage-cluster/nix/hosts/loadbalancer/haproxy.cfg` | Talos `v1.12.2`<br/>`6443` / `50000` は `192.168.5.0/24` に ACL 制限 | **要**<br/>（閉域のため低優先） | **部分可** | Go 1.24+ ベースの TLS 1.3 通信自体は `X25519MLKEM768` 対応（実機確認推奨）。一方、Talos CA / k8s CA / etcd CA / ServiceAccount トークンの ML-DSA 化は上流未対応（不可）。 |
| 16 | **Web Push (VAPID + 通知ペイロード暗号化)** | `nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/webpush/vapid.go`<br/>`nuage-monitoring-stack/monitoring-pwa/backend/internal/infra/webpush/sender.go` | ECDSA P-256 (RFC 8292) + ECDH P-256 (RFC 8291)<br/>`github.com/SherClockHolmes/webpush-go` | **要**<br/>（外部 Push 基盤経由のため中優先） | **不可**<br/>（標準・基盤待ち） | クローズドネットワーク外の FCM / APNs 等を経由するため通知内容の復号・なりすましリスクがあるが、現行 RFC が P-256 固定。当面の緩和策として通知ペイロードに機密詳細を含めない設計とする。 |
| 17 | **Nix バイナリキャッシュ・Flake 検証** | `nuage-cluster/nix/modules/bootstrap.nix` (`substituters`, `trusted-public-keys`)<br/>`nuage-cluster/nix/flake.nix`<br/>`nuage-cluster/nix/flake.lock` (`narHash`) | `.narinfo` 署名 = Ed25519 (`cache.nixos.org`)<br/>`narHash` = SHA-256 | **要**<br/>（サプライチェーン） | **不可**<br/>（Nix 上流待ち） | `.narinfo` 署名が Ed25519 固定であり Nix 本体の対応待ち。HTTPS ダウンロード通信の TLS KEM と `flake.lock` の SHA-256 `narHash` 検証が当面の緩和策となる。 |
| 18 | **外部 SaaS / GitHub / GHCR / AI API** | `nuage-cluster/nix/hosts/atelier/configuration.nix` (`gh auth git-credential`)<br/>`nuage-workspace/.github/workflows/docker-build-push.yml`<br/>LiteLLM 等 | HTTPS / TLS 1.3 | **要**<br/>（外部通信） | **可 (KEM) / 相手待ち (署名)** | 新しい TLS クライアント（Go 1.24+ / OpenSSL 3.5+ / curl）であれば HTTPS 通信で `X25519MLKEM768` が自動利用される。サーバー証明書や GitHub SSH 鍵（利用時）の ML-DSA 化は相手側対応待ち。 |

### 補足: SOPS + age 移行（#1, #2）の制約

- `.sops.yaml` の `creation_rules` はファイルごとに受信者鍵の組を定義しており（各ホスト鍵は当該ホスト用のファイルにのみ含まれる）、**ファイルごとに受信者のうち最も弱い鍵で安全性が決まる**。したがって、あるファイルの受信者に X25519（`age1...` / `ssh-to-age` 由来）が 1 つでも残存するとそのファイルのデータ鍵が復号されるため、#1（共通鍵）と #2（各ホスト鍵）は一体で移行する必要がある。
- また、過去の Git コミット履歴には旧鍵で暗号化された SOPS ファイルが残るため、鍵を `age1pq1...` へ切り替えただけでは HNDL 対策として不十分であり、移行完了後に SOPS 管理下のシークレット値そのものをローテーションする運用が必要になる。

---

## 3. 前提として認識している未暗号化・TLS 検証スキップ・MD5 箇所

PQC 移行を検討する以前に、そもそも通信が平文である箇所、レガシーな MD5 認証を用いる箇所、または TLS 証明書検証をスキップしている箇所が存在する。これらが残存すると中間者攻撃やダウングレードに対して無防備になり、耐量子暗号化の前提が崩れるため、構成上の課題として隠さず記録する。

### 3.1 平文通信・レガシー認証（MD5）箇所

| 対象 | 現状 | 定義箇所 | 備考・緩和状況 |
| :--- | :--- | :--- | :--- |
| PostgreSQL 接続 | `sslmode=disable`（アプリ側）および `pg_hba` の `md5` 認証 | `pechka/k8s/base/infra/configmap/configmap.yaml`<br/>`nuage-monitoring-stack/k8s/base/monitoring-pwa/monitoring-pwa.yaml`<br/>`nuage-cluster/nix/hosts/postgres-cluster/patroni.nix` | 内部ネットワーク（`10.20.1.0/24` 等）前提。`scram-sha-256` + TLS（または SPIRE X.509-SVID mTLS）への移行対象。 |
| etcd (`pg-cluster` 内) | クラスタ内・クライアント通信が `http://` | `nuage-cluster/nix/hosts/postgres-cluster/etcd.nix` | Patroni 配下の内部専用通信だが平文。Peer / Client TLS 化の余地がある。 |
| SeaweedFS (`swfs-cluster`) | S3 / filer / volume 間が HTTP（および平文 gRPC） | `nuage-cluster/nix/hosts/swfs-cluster/swfs.nix` | 内部 VLAN 上の通信。 |
| `journald-upload` → `vmauth` | `http://10.20.1.20:8427/insert/journald` | `nuage-cluster/nix/modules/journald-upload.nix` | ログ転送が平文 HTTP。 |
| Orca サーバー（LAN 側） | `ws://192.168.5.252:6769` | `nuage-cluster/nix/hosts/atelier/orca.nix` | LAN 内ペアリング通信が平文 WebSocket。外部からの接続は Tailscale 境界の内側に位置する。 |
| `lm-server`（`egress-gateway` 中継） | HAProxy TCP 中継による平文 HTTP | `nuage-cluster/nix/hosts/egress-gateway/haproxy.cfg` | 推論トラフィックの平文転送。 |
| `mainframe` TN3270 | 平文 TCP（`*:3270` → `10.20.1.90:3270`） | `nuage-cluster/nix/hosts/loadbalancer/haproxy.cfg` | MVS 3.8j のプロトコル制約により平文であり、LAN 内に限定して公開している。 |

### 3.2 TLS 検証スキップ箇所

| 対象 | 現状 | 定義箇所 | 備考 |
| :--- | :--- | :--- | :--- |
| Proxmox API クライアント | `insecure = true` | `nuage-cluster/terraform/root.hcl` | Terraform プロバイダが Proxmox API の自己署名証明書検証を省略している。 |
| Blackbox Exporter 監視プローブ | `insecure_skip_verify: true`（`http_insecure` モジュール） | `nuage-cluster/nix/hosts/chaos-monitor/blackbox.yaml` | 死活監視用途で証明書検証を省略するモジュール定義がある。 |
| Pechka ETL クローラ | `insecureTransport`（証明書検証スキップ） | `pechka/batch/etl/cmd/extract.go` | 外部サイト取得時に TLS 検証を無効化するトランスポートを使用している。 |

---

## 4. 段階的移行ロードマップ・チェックリスト

外部から即座に取得可能な公開リポジトリ上の SOPS 暗号文を最優先（Phase 1）とし、クローズドネットワーク内の通信 KEM・前提是正を Phase 2、上流・標準化待ちの署名 / PKI 系を Phase 3 として段階的に実施する。

```mermaid
flowchart LR
    subgraph P1["Phase 1 (最優先): 公開リポジトリの SOPS + age 対策"]
        direction TB
        P1_NIX["sops-nix 更新 (flake.nix)"]
        P1_AVP["argocd-vault-plugin / carlpett/sops 検証<br/>(または Private 分離検討)"]
        P1_HOST["#2 ホスト鍵 age-keygen -pq 配布へ変更"]
        P1_ROT["#1 全暗号文再暗号化 + シークレットローテーション"]
        P1_NIX --> P1_HOST
        P1_AVP --> P1_ROT
        P1_HOST --> P1_ROT
    end

    subgraph P2["Phase 2 (低〜中優先): 境界確認・閉域内 KEM・前提是正"]
        direction TB
        P2_TS["#11 Tailscale v1.106+ 両端確認"]
        P2_CF["#10 cloudflared --post-quantum"]
        P2_SSH["#3 SSH KEX mlkem768"]
        P2_CIL["#6 Cilium Envoy KEM 実機確認"]
        P2_SP["#12 SPIRE require_pq_kem"]
        P2_K8S["#15 Talos/k8s TLS KEM 確認"]
        P2_PRE["前提是正: 平文・MD5・insecure解消"]
    end

    subgraph P3["Phase 3: 上流・標準化待ちの署名/PKI 系"]
        direction TB
        P3_LE["#7 #8 Let's Encrypt MTC / cert-manager"]
        P3_SP["#12 #13 SPIRE CA / SVID ML-DSA"]
        P3_SSH["#4 SSH ホスト鍵 / CA (OpenSSH 10.6+)"]
        P3_WP["#16 Web Push RFC 改定待ち"]
        P3_NIX["#17 Nix .narinfo 上流対応待ち"]
    end

    P1 --> P2 --> P3
```

### Phase 1（最優先）: 公開リポジトリの SOPS + age 対策

- [x] **`sops-nix` の更新と PQ age 復号検証**:
  - `nuage-cluster/nix/flake.nix` の `sops-nix` を `d797e27` へ更新し、全 12 ホストへ適用・復号確認を完了した（`k-wa-wa/nuage-cluster#189`）。
- [x] **Argo CD / Terraform 側復号ツールの対応検証**:
  - `nuage-cluster/manifests/bootstrap/argocd/kustomization.yaml` の `argocd-vault-plugin`（`v1.18.1`）を `sops v3.13.3` + `mikefarah/yq v4.53.2` + `sops-replace.sh` の CMP へ置換し、全 6 アプリで動作確認を完了した（`k-wa-wa/nuage-cluster#187`）。
  - `nuage-cluster/terraform/root.hcl` の `terragrunt v1.0.4`（`sops_decrypt_file`）および `carlpett/sops`（`1.4.1`）が `AGE-SECRET-KEY-PQ-1...` を復号できることをダミー鍵テストおよび実機 `terragrunt plan` で確認した。
- [x] **#2 ホスト用 Age 鍵配布方式の変更と有効化**:
  - `scripts/gen-host-age-keys.sh` で 12 ホストへ `age-keygen -pq` 鍵（`sops-age-key.txt`）を配布し、`nix/modules/sops.nix` で `sops.age.keyFile` 有効化および `sops.age.sshKeyPaths = lib.mkForce [ ]` による古典鍵フォールバック停止を完了した（`k-wa-wa/nuage-cluster#191`, `#192`, `#195`）。
  - 詳細手順・検証ログは `nuage-cluster/docs/operations/2026-12-06-sops-pq-age-keys.md` に記録済み。
- [x] **#1 マスター鍵・Argo CD 鍵・全暗号文の `age1pq1...` 移行と再暗号化**:
  - `admin_key` / `master_key` / `argocd_key` の PQ 鍵発行と K8s `sops-age-key` Secret 切替、全 4 リポジトリ（`nuage-honeytrap#9`, `nuage-monitoring-stack#84`, `pechka#126`, `nuage-cluster#194`）の `.sops.yaml` 更新と `sops updatekeys` 再暗号化、および Argo CD・NixOS 12 ホストでの実復号確認を完了した。
  - 実施手順と構成記録は `nuage-cluster/docs/operations/2026-12-06-sops-pq-recipient-migration.md` に記録済み。
- [ ] **HNDL 対策: SOPS 内シークレット値のローテーション（または Private 分離検討）**:
  - 過去 Git コミット履歴の古典 X25519 暗号文に対する HNDL 対策として、SOPS 内の全シークレット値（パスワード・API キー・秘密鍵・CA 鍵等）を順次ローテーションする（完了後に旧 `admin_key` / `master_key` バックアップを破棄する）。
  - 対象・手順・実施記録は [post-quantum-secret-rotation.md](post-quantum-secret-rotation.md) に整理済み。外部サービス系（GitHub PAT / Cloudflare API Token / Cloudflare Tunnel / さくら AI Engine / Gemini）のキー更新は完了しており、残りは内部インフラ・認証系シークレットである。

### Phase 2（低〜中優先）: 境界確認・クローズドネットワーク内 KEM 整備・前提是正

- [x] **#11 Tailscale v1.106+ へのアップデート**（本ドキュメントの前提として実施済み。両端のスマホ・Mac クライアントおよび subnet router での `v1.106+` 揃いとハイブリッド鍵交換ネゴシエーションのみ適宜確認する）
- [ ] **#10 `cloudflared` の `--post-quantum` 有効化検討**:
  - `nuage-honeytrap/k8s/base/cloudflared.yaml` の args への `--post-quantum` 追加を検証・適用する。
- [ ] **#3 SSH KEX のハイブリッド PQC 優先・強制**:
  - `nuage-cluster/nix/modules/common.nix` および `nuage-cluster/.ssh/ssh_config` で `mlkem768x25519-sha256` を最優先（NixOS 26.05 同士は強制可）に設定する。
  - Proxmox VE 実機（PVE 8 / PVE 9）と Terraform `bpg/proxmox` の対応 KEX を実機確認する。
- [ ] **#6 Cilium `1.19.6` Shared Envoy の `X25519MLKEM768` 実機確認**:
  - Ingress に対して `openssl s_client` 等でネゴシエーションされるグループを確認し、未有効であれば設定またはバージョン更新で有効化する。
- [ ] **#12 SPIRE `1.16.0` の `require_pq_kem` 適用検証**:
  - `nuage-cluster/manifests/apps/spire/base/values.yaml` 等で `require_pq_kem` を有効化し、`spire-server` ↔ `spire-agent` 間接続の動作を確認する。
- [ ] **#15 Talos / Kubernetes API TLS の KEM 実機確認**:
  - Control Plane (`6443`) / Talos API (`50000`) で `X25519MLKEM768` がネゴシエーションされるか確認する。
- [ ] **前提課題の段階的是正**:
  - `nuage-cluster/nix/hosts/postgres-cluster/patroni.nix` の `md5` → `scram-sha-256` 移行および `pechka`（`pechka/k8s/base/infra/configmap/configmap.yaml`）・`monitoring-pwa`（`nuage-monitoring-stack/k8s/base/monitoring-pwa/monitoring-pwa.yaml`）の `sslmode` 見直し。
  - `nuage-cluster/terraform/root.hcl` の `insecure = true` や `pechka/batch/etl/cmd/extract.go` の TLS 検証スキップ解消。
  - 内部平文 HTTP/WS 経路（`etcd`, `swfs-cluster`, `journald-upload`, `orca`, `egress-gateway`）の優先度付き暗号化計画（Cilium 暗号化または SPIRE X.509-SVID mTLS）の策定。

### Phase 3: 上流・標準化待ちの署名 / PKI 系（継続監視）

- [ ] **#7, #8 Let's Encrypt MTC / `cert-manager` の ML-DSA 対応追従**:
  - Let's Encrypt の MTC 一般提供（2027 年初頭目標）および Go 1.27 `crypto/mldsa` 統合版 `cert-manager` のリリースを待ち、公開証明書および `ca-clusterissuer` を移行する。
- [ ] **#12, #13 SPIRE CA・X.509-SVID・JWT-SVID の ML-DSA 対応追従**:
  - SPIRE 上流での `ca_key_type = "ml-dsa-*"` 安定化、JOSE ML-DSA 標準化、`golang-jwt/jwt` および `spiffe-helper` の対応を待つ。
- [ ] **#4 SSH 認証鍵・ホスト鍵・SSH CA の移行**:
  - OpenSSH 10.6+ での正式化後、Proxmox VE・Go `golang.org/x/crypto/ssh`・SPIRE `sshpop` の互換性が揃った段階で移行する。
- [ ] **#16 Web Push (VAPID / ペイロード暗号化)**:
  - RFC 8291 / 8292 の耐量子改定およびブラウザ・Push 基盤対応まで、通知ペイロードに機密詳細を含めない設計を維持する。
- [ ] **#17 Nix バイナリキャッシュ・Flake 検証**:
  - Nix 本体の `.narinfo` 署名方式拡張を待ちつつ、HTTPS KEM + SHA-256 `narHash` 検証で緩和する。
