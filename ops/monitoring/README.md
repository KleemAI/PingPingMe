# PingPingMe Ubuntu monitoring

The oneshot unit runs from a persistent systemd timer every minute after boot. It reads the API's existing Resend sender and restricted sending key through the seller environment file. Set one approved recipient in the root-only file `/etc/pingpingme-monitor/alerts.env` as `ALERT_TO=address`. Keep credentials out of the repository. The service does not restart or modify the monitored services.

## Checks

- Reach the public HTTPS endpoint at `/api/v1/health` and require HTTP 200, `ok=true` and `db=up`. A failure triggers a second check of the backend on loopback port 4187. The local check helps separate public routing problems from API or Neon failures. A verified HTTPS connection also checks for fewer than 14 days of certificate life.
- Verify the LiveKit service and listening TCP ports 7880 and 7881 and IPv4 UDP port 7882. This cannot measure real calls or connectivity through client networks.
- Check KittenTTS service status and the local health endpoint on port 4100. This does not synthesize speech.
- Check the backup timer, the last systemd job result and the age of the newest encrypted daily backup. A backup older than 26 hours triggers an alert. The separate restore drill tests recovery.
- Check for at least 90% filesystem use or under 5% available RAM.

## Notifications

Two consecutive bad samples open an incident. Two good samples close it. Changes from a single pass share one email. State, the delivery queue and the one-time test marker survive restarts in `/var/lib/pingpingme-monitor/state.json`. Failed sends wait two minutes before retrying with the same Resend idempotency key. Delivery is limited to six acknowledged incident messages per rolling hour. An extended mail outage can delay alerts. Up to 48 messages are queued.

A gap of more than four minutes between runs generates a notice when monitoring resumes. A monitor on the VPS cannot send during a power loss or complete network failure. Pair it with an independently hosted check. The server timer does not create that external check.

## Operations

Run these commands as root on the PingPingMe server.

```sh
systemctl is-enabled pingpingme-monitor.timer
systemctl list-timers pingpingme-monitor.timer
systemctl show pingpingme-monitor.service -p Result -p ExecMainStatus
journalctl -u pingpingme-monitor.service -n 20 --no-pager
```

The service normally returns to inactive after a successful run. Check the timer for future runs. If a notification is missing, check the journal for a failed mail request and review the delivery status in Resend. No mail body, API key or customer details are needed in logs.

The deployed executable is `/usr/local/sbin/pingpingme-monitor`. Keep the code and unit files root-owned. The monitor checks https://api.pingpingme.now/api/v1/health. Verify public HTTPS separately from outside the VPS after DNS changes. Do not change the recipient without permission. To test offline, run `python3 -B -m unittest -q test_monitor.py` in this directory. Tests use synthetic states and mock mail delivery.
