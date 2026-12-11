# Deploy the Business Messaging API and KittenTTS

This one-time setup installs the Business Messaging API and KittenTTS Nano on a Linux VPS. Both services start automatically after a reboot. When you start the API service, systemd also starts KittenTTS if needed. The Android app continues to use the same backend URL.

## One-time setup

1. Make sure your Linux VPS has `systemd`, Node.js, npm, and Python 3.12 with `venv` support.
2. Upload the project, including `backend/` and `tts/`. Configure the production database and `JWT_SECRET` in `backend/.env`. The installer creates the Linux versions of `node_modules` and `tts/.venv` on the server.
3. From the project root, run the following command as the deployment user. This user must own the project files and have `sudo` access.

   ```bash
   sudo bash tts/install-linux-services.sh
   ```

   If you are logged in as root, pass the Linux username of the non-root project owner, for example `sudo bash tts/install-linux-services.sh deploy`.

The installer enables `business-messaging-api.service` and `kittentts.service` at boot. systemd restarts either service if its process fails. The installer sets `TTS_URL=http://127.0.0.1:4100` for the API, and KittenTTS listens on the server's loopback interface. [systemd service configuration](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html) · [systemctl commands](https://www.freedesktop.org/software/systemd/man/latest/systemctl.html)

If the backend uses `TTS_SECRET`, set the same value in `/etc/kittentts.env` and set the file permissions to `600`. This setup assumes a fresh VPS with both services running directly on the same host. If PM2, Docker, or another service already manages your API, add KittenTTS to that deployment's startup configuration.

## Verify both services

```bash
sudo systemctl status business-messaging-api kittentts --no-pager
curl -fsS http://127.0.0.1:4100/health
curl -fsS http://127.0.0.1:4000/api/v1/health
```

If `backend/.env` uses a different API `PORT`, use that port in the last command. On its first start, KittenTTS downloads the model and warms up both voices. Once its health check returns `"ok":true`, open **To-Do** on the phone and tap the speaker next to a task to verify that its title plays.

If either service fails to start, check its logs.

```bash
sudo journalctl -u kittentts -n 80 --no-pager
sudo journalctl -u business-messaging-api -n 80 --no-pager
```
