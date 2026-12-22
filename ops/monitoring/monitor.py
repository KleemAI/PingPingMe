#!/usr/bin/python3
"""One bounded, read-only monitoring pass for PingPingMe. No external dependencies."""
import datetime as dt
import fcntl
import http.client
import json
import os
from pathlib import Path
import re
import shutil
import ssl
import subprocess
import sys
import time
import uuid
from concurrent.futures import ThreadPoolExecutor

HOST = "api-test.pingpingme.now"
STATE = Path("/var/lib/pingpingme-monitor")
DAILY = Path("/var/backups/pingpingme/daily")
IST = dt.timezone(dt.timedelta(hours=5, minutes=30))
LABELS = {
    "public": "Public HTTPS API or database health check failed",
    "api": "Backend or Neon database unavailable locally",
    "tls": "HTTPS certificate has under 14 days left",
    "calls": "LiveKit service or TCP/UDP listeners unavailable",
    "voice": "KittenTTS reminder voice unavailable",
    "backup": "Backup job failed, timer stopped or encrypted backup older than 26 hours",
    "disk": "Storage usage at 90% or higher",
    "memory": "Available system memory below 5%",
    "monitor": "Monitoring checks interrupted",
}
SAFE_ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LC_ALL": "C", "SYSTEMD_PAGER": ""}


def command(*args):
    return subprocess.check_output(args, timeout=4, env=SAFE_ENV, text=True, stderr=subprocess.DEVNULL).strip()


def active(unit):
    return command("systemctl", "is-active", unit) == "active"


def read_json(conn, path):
    conn.request("GET", path, headers={"Cache-Control": "no-cache", "User-Agent": "PingPingMe-monitor/1"})
    res = conn.getresponse()
    if res.status != 200:
        raise ValueError("Unexpected status")
    return json.loads(res.read(32768))


def healthy(data):
    return data.get("ok") is True and data.get("db") == "up"


def public_health():
    conn = http.client.HTTPSConnection(HOST, timeout=8)
    try:
        conn.connect()
        expires = ssl.cert_time_to_seconds(conn.sock.getpeercert()["notAfter"])
        ok = healthy(read_json(conn, "/api/v1/health"))
        return {"public": ok, "tls": expires - time.time() >= 14 * 86400, "api": ok or local_health()}
    except Exception:
        # An unreachable endpoint tells us nothing about certificate renewal.
        return {"public": False, "api": local_health()}
    finally:
        conn.close()


def local_health():
    try:
        return healthy(read_json(http.client.HTTPConnection("127.0.0.1", 4187, timeout=6), "/api/v1/health"))
    except Exception:
        return False


def media():
    return (active("pingpingme-livekit.service")
            and bool(command("ss", "-H", "-4", "-lun", "sport = :7882"))
            and all(command("ss", "-H", "-lnt", "sport = :" + p) for p in ("7880", "7881")))


def voice():
    return active("kittentts.service") and read_json(
        http.client.HTTPConnection("127.0.0.1", 4100, timeout=4), "/health").get("ok") is True


def fresh_backup(path, now):
    dates = [p.stat().st_mtime for p in path.glob("ppm-*.cms")
             if re.fullmatch(r"ppm-[0-9]{8}T[0-9]{6}Z\.cms", p.name)
             and not p.is_symlink() and p.is_file() and p.stat().st_size > 1024]
    return bool(dates) and -60 <= now - max(dates) < 26 * 3600


def backup():
    return (active("pingpingme-backup.timer") and
            command("systemctl", "show", "pingpingme-backup.service", "-p", "Result", "--value") == "success"
            and fresh_backup(DAILY, time.time()))


def memory():
    rows = dict(line.split(":", 1) for line in Path("/proc/meminfo").read_text().splitlines())
    return int(rows["MemAvailable"].split()[0]) >= int(rows["MemTotal"].split()[0]) * .05


def space():
    for path in ("/", DAILY):
        usage = shutil.disk_usage(path)
        if usage.free <= usage.total * .10:
            return False
    return True


def probe():
    checks = {"calls": media, "voice": voice, "backup": backup, "disk": space, "memory": memory}
    with ThreadPoolExecutor(max_workers=6) as pool:
        results = {key: pool.submit(fn) for key, fn in checks.items()}
        report = public_health()
        for key, result in results.items():
            try:
                report[key] = bool(result.result())
            except Exception:
                report[key] = False
    return report


def when(ts):
    return dt.datetime.fromtimestamp(ts, IST).strftime("%d %b %Y, %H:%M IST")


def record(state, results, now):
    previous = state.get("last", now)
    state["last"] = now
    state["checks"] = results
    items = state.setdefault("items", {})
    events = []
    if now - previous > 240:
        events.append("No monitoring samples between " + when(previous) + " and " + when(now) +
                      ". Check host availability and the monitoring timer.")
    for key, ok in results.items():
        item = items.setdefault(key, {"down": False, "count": 0})
        if ok != item["down"]:
            item["count"] = 0
            continue
        if not item["count"]:
            item["since"] = now
        item["count"] += 1
        if item["count"] < 2:
            continue
        item["down"] = not ok
        item["count"] = 0
        if not ok:
            item["start"] = item["since"]
            events.append("ALERT — " + LABELS[key] + " since " + when(item["start"]))
        else:
            minutes = max(1, round((item["since"] - item["start"]) / 60))
            events.append("RECOVERED — " + key + " check healthy at " + when(item["since"]) +
                          " (about " + str(minutes) + " min affected)")
    if events:
        subject = "RECOVERED" if all(e.startswith("RECOVERED") for e in events) else "ALERT"
        body = "\n\n".join(events) + "\n\nChecked https://" + HOST + "/api/v1/health at " + when(now)
        down = [key for key, item in items.items() if item["down"]]
        if down:
            body += "\nChecks still failing at that time — " + ", ".join(down)
        queue = state.setdefault("pending", [])
        queue.append({"id": str(uuid.uuid4()), "subject": "[PingPingMe] " + subject + " · " + when(now), "text": body})
        if len(queue) > 48:
            del queue[1:-47]
    return events


def send(message):
    recipient = os.environ["ALERT_TO"]
    if not re.fullmatch(r"[a-zA-Z0-9_.+-]+@[a-zA-Z0-9.-]+", recipient):
        raise ValueError("Invalid alert address")
    payload = {"from": os.environ["P2P_RESEND_FROM"], "to": [recipient],
               "subject": message["subject"], "text": message["text"]}
    conn = http.client.HTTPSConnection("api.resend.com", timeout=10)
    try:
        conn.request("POST", "/emails", json.dumps(payload), {
            "Authorization": "Bearer " + os.environ["P2P_RESEND_API_KEY"],
            "Content-Type": "application/json", "User-Agent": "PingPingMe-monitor/1",
            "Idempotency-Key": "pingpingme-monitor/" + message["id"]})
        resp = conn.getresponse()
        if not 200 <= resp.status < 300:
            raise RuntimeError("Resend status " + str(resp.status))
        if not json.loads(resp.read(8192)).get("id"):
            raise RuntimeError("No mail acknowledgement")
    finally:
        conn.close()


def save(state):
    tmp = STATE / ".next"
    with tmp.open("w") as f:
        json.dump(state, f, sort_keys=True)
        f.flush()
        os.fsync(f.fileno())
    tmp.replace(STATE / "state.json")


def deliver(state, now, sender, persist):
    queue = state.get("pending", [])
    if not queue:
        return
    # Reserve capacity for signup and approval mail during flapping incidents.
    recent = [stamp for stamp in state.get("sent", []) if now - stamp < 3600]
    if len(recent) >= 6 or now < state.get("retry", 0):
        print("Alert queued for later delivery")
        return
    try:
        sender(queue[0])
    except Exception:
        state["retry"] = now + 120
        persist(state)
        raise
    queue.pop(0)
    state["sent"] = recent + [now]
    state.pop("retry", None)
    persist(state)
    print("Resend accepted incident notification")


def main():
    os.umask(0o077)
    with (STATE / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        path = STATE / "state.json"
        state = json.loads(path.read_text()) if path.exists() else {}
        if sys.argv[1:] == ["--test-email"]:
            if state.get("test_sent"):
                print("Test already accepted")
                return
            send({"id": "launch-monitor-test-v1", "subject": "[PingPingMe] TEST · Monitoring setup",
                  "text": "This is a one-time test of PingPingMe server alerts. No outage is being reported. "
                          "This inbox will receive incident and recovery notifications. No action is required."})
            state["test_sent"] = True
            save(state)
            print("Resend accepted test email")
            return
        if sys.argv[1:]:
            raise ValueError("Unexpected arguments")
        results = probe()
        now = int(time.time())
        events = record(state, results, now)
        save(state)
        print(json.dumps(results, sort_keys=True), "events", len(events), flush=True)
        deliver(state, now, send, save)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("Monitoring run failed:", type(exc).__name__, str(exc) if type(exc) is RuntimeError else "", file=sys.stderr)
        sys.exit(1)
