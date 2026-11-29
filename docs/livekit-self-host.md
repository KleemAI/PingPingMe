# Self-hosted LiveKit for calls (checked against the official docs, 2026-11-28)

I fetched and checked these sources: the official docs pages (local, VM, deployment, ports-firewall, webhooks, CLI, CLI projects, CLI rooms), the GitHub releases API for `livekit/livekit` and `livekit/livekit-cli`, `cmd/server/main.go`, `pkg/config/config.go`, `config-sample.yaml` and mediatransportutil `pkg/rtcconfig/config.go`.

Nothing was run: no server, phone, VPS or zip download was tested.

---

## (A) Local Windows dev setup (two Android phones on the same Wi-Fi)

**1. Install the server**
- Docs: https://docs.livekit.io/home/self-hosting/local/ (new path: https://docs.livekit.io/transport/self-hosting/local.md)
- For Windows the docs only say to download the latest release: https://github.com/livekit/livekit/releases/latest
- Latest release is **v1.13.11**, published 2026-10-25. Its Windows assets are `livekit_1.13.11_windows_amd64.zip` and `livekit_1.13.11_windows_arm64.zip`.
- Extract it, for example to `C:\tools\livekit`, then add that folder to PATH or run `.\livekit-server.exe` from inside it.
- The docs don't publish a winget or Scoop server package. The winget ID `LiveKit.LiveKitCLI` is the CLI only.
- Official installs for other platforms: macOS `brew update && brew install livekit`, Linux `curl -sSL https://get.livekit.io | bash`.

**2. Run it**
```
livekit-server.exe --dev --bind 0.0.0.0
```
- With `--dev`, the default bind is `127.0.0.1` and `::1`. The docs say to add `--bind 0.0.0.0` so other devices can reach it.
- If the PC has extra adapters (Hyper-V, WSL, VPN, VirtualBox), pin the address you advertise:
  ```
  livekit-server.exe --dev --bind 0.0.0.0 --node-ip 192.168.1.50
  ```
  - `--node-ip` (env `NODE_IP`) is "IP address of the current node, used to advertise to clients. Automatically determined by default".
- Alternative: `--bind 192.168.1.50`. When `--dev` runs **with no keys configured** and the bind address is neither loopback nor `0.0.0.0`, main.go adds `<bind>/24` to `rtc.ips.includes`.
- Other flags that exist in main.go:
  - `--udp-port` (env `UDP_PORT`)
  - `--keys` (env `LIVEKIT_KEYS`)
  - `--config`
  - `--config-body` (env `LIVEKIT_CONFIG`)
  - `--key-file`
- `livekit-server ports` prints the ports the server is configured to use. This is a useful check.

**3. Dev keys**
- With no keys configured, `--dev` uses API key `devkey` and secret `secret`. This is confirmed in both the docs and main.go.

**4. Ports in dev mode:** see table D1.

**5. Windows Firewall** (standard Windows commands, not from the LiveKit docs)
- The Wi-Fi profile must be **Private**. Check with `Get-NetConnectionProfile`.
- Run in an elevated PowerShell:
  ```
  New-NetFirewallRule -DisplayName "LiveKit TCP 7880-7881" -Direction Inbound -Protocol TCP -LocalPort 7880,7881 -Action Allow -Profile Private
  New-NetFirewallRule -DisplayName "LiveKit UDP 7882" -Direction Inbound -Protocol UDP -LocalPort 7882 -Action Allow -Profile Private
  ```
- Or tick **Private** in the "Allow an app" prompt the first time the server runs.
- Other things that can block the phones: router AP/client isolation (common on guest networks) and a VPN on the PC or a phone.

**6. What the phones connect to**
- URL: `ws://<PC-LAN-IP>:7880`. There is no TLS in dev, so it is `ws://`, not `wss://`.
- Quick check from a phone's browser: `http://<PC-IP>:7880` should return "OK".
- On Android API 28 and later, cleartext traffic is blocked by default. The app needs `android:usesCleartextTraffic="true"` or a `network_security_config` that allows that IP. This is Android platform behaviour, not from the LiveKit docs.

**7. LiveKit CLI (`lk`)**
- Docs: https://docs.livekit.io/reference/developer-tools/livekit-cli/ and https://github.com/livekit/livekit-cli
- Install: `winget install LiveKit.LiveKitCLI`. Latest release is **v2.20.1** (2026-11-18).
- Make one token per phone, each with a different identity. Signing happens locally, so no server URL is needed:
  ```
  lk token create --api-key devkey --api-secret secret --join --room test-room --identity phone1 --valid-for 24h
  lk token create --api-key devkey --api-secret secret --join --room test-room --identity phone2 --valid-for 24h
  ```
  - `--valid-for` defaults to `5m`. `--token-only` prints only the JWT.
  - The CLI also accepts a global `--dev` instead of the key and secret flags (it uses `devkey`/`secret`).
  - The env vars `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` work instead of the flags.
- Save the local server as a project (exact example from https://docs.livekit.io/reference/developer-tools/livekit-cli/projects/):
  ```
  lk project add dev-local --url http://localhost:7880 --api-key devkey --api-secret secret --default
  ```
- Publish a demo track from the PC (`--url`, `--api-key` and `--api-secret` are global credential flags):
  ```
  lk room join --url ws://localhost:7880 --api-key devkey --api-secret secret --identity publisher --publish-demo test-room
  ```

---

## (B) VPS production setup (single Ubuntu VM)

Docs:
- VM guide: https://docs.livekit.io/transport/self-hosting/vm/ (old path https://docs.livekit.io/home/self-hosting/vm/)
- Deployment: https://docs.livekit.io/transport/self-hosting/deployment.md
- Ports and firewall: https://docs.livekit.io/transport/self-hosting/ports-firewall/
- Benchmarks: https://docs.livekit.io/transport/self-hosting/benchmark.md

**1. Sizing**
- The docs give no vCPU or RAM numbers. They say:
  - Compute-optimized instance types are the most suitable.
  - Scale is bound by CPU and bandwidth.
  - Production should run on "10Gbps ethernet or faster".
  - Docker should use host networking.
- The benchmark figures (GCP c2-standard-16) are as the researchers wrote them, but I did not re-fetch the benchmark page.
- Tiers such as "2 vCPU / 4 GB" are the researchers' estimates. Validate them with the load tester (`lk load-test` or `lk perf`).

**2. DNS**
- Create A records for the main domain (for example `livekit.example.com`) and the TURN domain (for example `livekit-turn.example.com`), both pointing at the VPS IP.
- Caddy needs both to resolve before it can get certificates. Check with `host <domain>`.

**3. Generate the config on your own machine (not the VPS)**
```
docker pull livekit/generate
docker run --rm -it -v$PWD:/output livekit/generate
```
- It writes a folder named after your domain containing:
  - `caddy.yaml`
  - `docker-compose.yaml`
  - `livekit.yaml` (with a generated key and secret)
  - `redis.conf`
  - `init_script.sh` or `cloud_init.xxxx.yaml`
- To make an extra key pair: `livekit-server generate-keys` (subcommand in main.go; the docs don't mention it).

**4. Deploy**
- **Cloud-init:** paste `cloud_init.xxxx.yaml` into the VM's "User data" field when you create it. Tested on Ubuntu and Amazon Linux.
- **Startup script:** copy `init_script.sh` to the VM, SSH in, and run `sudo ./init_script.sh`. Tested on Linode and Google Cloud.
- Either way, the script installs Docker and Docker Compose, puts everything in `/opt/livekit`, and creates the systemd unit `livekit-docker`.
- Control it with `systemctl start|stop|status livekit-docker`.

**5. TLS**
- Caddy (LiveKit's `livekit/caddyl4` image, Caddy with Layer4 and YAML) gets Let's Encrypt certificates for both domains.
- Self-signed certificates do not work.
- In the logs, look for "certificate obtained successfully".

**6. Firewall:** see table D2. On Ubuntu with ufw (my translation; the docs show firewalld):
```
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 7881/tcp
sudo ufw allow 3478/udp
sudo ufw allow 50000:60000/udp
sudo ufw enable
```
Mirror the same rules in the provider's cloud firewall or security group.

**7. Webhooks** (https://docs.livekit.io/home/server/webhooks/)
- Requests are POSTs with `Content-Type: application/webhook+json`.
- The `Authorization` header carries a JWT that includes a sha256 hash of the payload.
- `WebhookReceiver` needs the raw body. In Express or NestJS, use `express.raw` (or `rawBody`) on that route.
- Events:
  - `room_started`, `room_finished`
  - `participant_joined`, `participant_left`, `participant_connection_aborted`
  - `track_published`, `track_unpublished`
  - `egress_started`, `egress_updated`, `egress_ended`
  - `ingress_started`, `ingress_ended`
- Delivery is retried several times, queued events are sent in order, and delivery is not guaranteed.

**8. India providers and bandwidth:** the researchers' table and estimates are general knowledge and were not verified here. Keep them as estimates.

---

## (C) Minimal production `livekit.yaml` (generator layout: Caddy L4 in front)

All keys were checked against `config.go`, `rtcconfig/config.go` and `config-sample.yaml`.
```yaml
port: 7880                    # internal only; Caddy proxies wss -> 7880
bind_addresses: [""]          # optional; omit to use defaults
rtc:
  tcp_port: 7881
  port_range_start: 50000
  port_range_end: 60000
  use_external_ip: true       # STUN-discover public IP (most cloud VMs)
  # node_ip: <public-ip>      # override if STUN picks the wrong IP
  # udp_port: 7882            # single-port UDP mux; port_range_* then unused
redis:
  address: localhost:6379
keys:
  <API_KEY>: <API_SECRET>
turn:
  enabled: true
  domain: livekit-turn.example.com   # must match TLS cert domain
  tls_port: 5349              # default 5349; "must be 443" if nothing in front
  udp_port: 3478              # default 3478; sample: "recommended to 443 if not running HTTP3/QUIC"
  external_tls: true          # TLS terminated by L4 proxy (Caddy)
webhook:
  api_key: <API_KEY>          # must be one of keys:
  urls:
    - https://api.example.com/livekit/webhook
logging:
  level: info                 # debug|info|warn|error
  json: true                  # default false
  pion_level: error
prometheus:
  port: 6789                  # :6789/metrics; keep internal
```
- **Delete the `bind_addresses` line** unless you need it. It is shown only to confirm that the key exists.
- `prometheus_port` and `log_level` are **deprecated** but still accepted. The deployment doc still shows them. Use `prometheus.port` and `logging.level`.

---

## (D) Port tables

**D1. Local `--dev`** (from config.go defaults and rtcconfig `Validate(development)`)

| Port | Proto | Purpose | Key / flag |
|---|---|---|---|
| 7880 | TCP | Signal, API, WebSocket | `port` |
| 7881 | TCP | ICE over TCP fallback | `rtc.tcp_port` |
| 7882 | UDP | Single-port UDP mux. Dev default, used only when neither `udp_port` nor a port range is set | `rtc.udp_port` / `--udp-port` |
| 50000-60000 | UDP | Not used in dev (it is the non-dev default) | `rtc.port_range_*` |

TURN is off by default (`turn.enabled: false`).

**D2. Production VPS** (generator setup; https://docs.livekit.io/transport/self-hosting/ports-firewall/ and the VM guide)

| Port | Proto | Purpose | Open publicly? |
|---|---|---|---|
| 22 | TCP | SSH | Yes (for you) |
| 80 | TCP | ACME certificate issuance | Yes |
| 443 | TCP | HTTPS/wss signaling and TURN/TLS, routed by Caddy L4 | Yes |
| 7881 | TCP | WebRTC ICE over TCP | Yes |
| 3478 | UDP | TURN/UDP (also STUN) | Yes |
| 50000-60000 | UDP | WebRTC media (2 ports per participant) | Yes |
| 7882 | UDP | Only if `rtc.udp_port` is used instead of the range | Conditional |
| 443 | UDP | Only if `turn.udp_port: 443` | Conditional |
| 5349 | TCP | TURN/TLS. Behind Caddy it is reached through 443, so don't expose it | No |
| 7880 | TCP | Behind Caddy | No |
| 6789 | TCP | Prometheus | No |
| 6379 | TCP | Redis | No |
| 1935 / 7885 | TCP / UDP | RTMP / WHIP Ingress only | Optional |
| 5060, 5061, 10000-20000 | UDP+TCP, TLS, UDP | SIP only | Optional |

---

## (E) Verification and upgrade

**Verify**
1. `systemctl status livekit-docker`
2. `cd /opt/livekit && sudo docker-compose logs`. Look for "certificate obtained successfully" for both domains.
3. `host livekit.example.com` and `host livekit-turn.example.com` should return the VPS IP.
4. `curl http://livekit.example.com` should return 404, not hang.
5. Make a token: `lk token create --api-key K --api-secret S --join --room test --identity u1 --valid-for 24h`. Then:
   - test at https://livekit.io/connection-test with `wss://livekit.example.com`, or
   - run `lk room join --url wss://livekit.example.com --api-key K --api-secret S --identity bot --publish-demo test`.
6. Load test from another machine: `lk load-test --url wss://... --api-key K --api-secret S --room test-room --video-publishers 8` (README syntax). The docs file load testing under `lk perf`.
7. If cloud-init got stuck: `sudo cloud-init clean --logs` then `sudo reboot now`.

**Upgrade**
1. Edit `/opt/livekit/docker-compose.yaml` and set the `livekit` image to `livekit/livekit-server:v<version>`, for example `v1.13.11`. Pinning is recommended.
   - Or use `:latest` and run `docker pull livekit/livekit-server`.
2. Restart with `sudo systemctl restart livekit-docker`. The docs give no restart step; this command is inferred.
3. Active calls drop, so do it in a quiet window.
4. Release notes: https://github.com/livekit/livekit/releases

---

## (F) Corrections made, and what is still uncertain

**Corrections**
1. CLI version: the latest `livekit-cli` is **v2.20.1** (2026-11-18), not v2.19.3, which came from winstall.app.
2. **Confirmed:** the exact `lk project add` syntax from the Projects docs is `lk project add <name> --url http://localhost:7880 --api-key … --api-secret … [--default]`. `--url` is required in non-interactive mode, which resolves that open question.
3. **Confirmed:** `--url`, `--api-key` and `--api-secret` are global credential flags (docs Credentials section), so the composed `lk room join` command is valid. The `lk --dev` shortcut also exists.
4. `--bind <IP>` adding a `/24` to `rtc.ips.includes` happens **only when `--dev` runs with no keys configured**, and not for `0.0.0.0`.
5. `livekit-server generate-keys` **does exist** (main.go subcommand), even though the docs don't mention it. The VPS note said no key-generation command was found. `livekit-server ports` also exists.
6. Prometheus: `prometheus.port` is current. `prometheus_port` is **deprecated but still parsed**, and the deployment doc still shows it. The note claiming it isn't a key is too strong. Likewise, `log_level` is deprecated in favour of `logging.level`.
7. Webhook events are listed explicitly (`egress_started`, `egress_updated`, `egress_ended`, `ingress_started`, `ingress_ended`) instead of `egress_*` and `ingress_*`.
8. Firewall: the VM guide's `firewall-cmd` example does open 443/udp and leave out 3478/udp, but its port list includes 3478/udp. Open 3478/udp. Open 443/udp only if `turn.udp_port: 443`. I also added 22/tcp to the ufw list.
9. The docs give no restart command for upgrades. I added `systemctl restart livekit-docker` and marked it as inferred.
10. Load test: the README uses `lk load-test`, while the current docs file it under `lk perf`. Both are listed.
11. The ports-firewall page moved to https://docs.livekit.io/transport/self-hosting/ports-firewall/. The old `/home/...` URL was cited in the VPS note.

**Still uncertain**
- The exact prompts of the `livekit/generate` generator and how its `caddy.yaml` routes 443 by SNI (TURN domain to 5349 with `external_tls`). Read the generated files to confirm.
- Whether https://livekit.io/connection-test officially supports self-hosted URLs.
- The exe name inside the Windows zip (expected `livekit-server.exe`; the zip was not downloaded).
- Whether `--node-ip` is needed on a multi-adapter Windows PC. Test it.
- VPS sizing tiers, India provider and pricing details, bandwidth figures, and the benchmark table. These are not re-verified or are researcher estimates.
- Windows firewall commands, router isolation and Android cleartext advice are general knowledge, not from the LiveKit docs.
- No official Scoop or winget package exists for the server, as far as I checked (not exhaustive).

**Sources**
- https://docs.livekit.io/home/self-hosting/local/
- https://docs.livekit.io/transport/self-hosting/vm.md
- https://docs.livekit.io/transport/self-hosting/deployment.md
- https://docs.livekit.io/transport/self-hosting/ports-firewall/
- https://docs.livekit.io/home/server/webhooks/
- https://docs.livekit.io/reference/developer-tools/livekit-cli/
- https://docs.livekit.io/reference/developer-tools/livekit-cli/projects/
- https://docs.livekit.io/reference/developer-tools/livekit-cli/rooms/
- https://github.com/livekit/livekit/releases/latest
- https://github.com/livekit/livekit-cli
- https://raw.githubusercontent.com/livekit/livekit/master/cmd/server/main.go
- https://raw.githubusercontent.com/livekit/livekit/master/pkg/config/config.go
- https://raw.githubusercontent.com/livekit/livekit/master/config-sample.yaml
- https://raw.githubusercontent.com/livekit/mediatransportutil/master/pkg/rtcconfig/config.go
- https://hub.docker.com/r/livekit/caddyl4

