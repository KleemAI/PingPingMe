import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
import monitor as m


class Checks(unittest.TestCase):
    def setUp(self):
        self.state = {}
        self.now = 1770000000

    def tick(self, ok, key="public"):
        self.now += 60
        return m.record(self.state, {key: ok}, self.now)

    def test_one_failure_never_pages(self):
        for value in [True, False, True, False, True]:
            self.assertFalse(self.tick(value))
        self.assertFalse(self.state.get("pending"))

    def test_single_alert_and_single_recovery_across_restarts(self):
        for value in [True, False, False, False, False, True, False, True, True, True]:
            self.state = json.loads(json.dumps(self.state))
            self.tick(value)
        messages = self.state["pending"]
        self.assertEqual(len(messages), 2)
        self.assertIn("ALERT", messages[0]["subject"])
        self.assertIn("RECOVERED", messages[1]["subject"])

    def test_related_outages_coalesced(self):
        for at in (self.now, self.now+60):
            m.record(self.state, {"api": False, "public": False, "calls": True}, at)
        self.assertEqual(len(self.state["pending"]), 1)
        self.assertIn("Neon", self.state["pending"][0]["text"])

    def test_interrupted_host_check(self):
        self.tick(True)
        self.now += 300
        self.assertIn("No monitoring samples", self.tick(True)[0])
        self.assertFalse(self.tick(True))

    def test_retry_same_id_and_recover_in_order(self):
        self.tick(False)
        self.tick(False)
        sender = Mock(side_effect=[TimeoutError(), None, None])
        with self.assertRaises(TimeoutError):
            m.deliver(self.state, self.now, sender, lambda _: None)
        self.tick(True)
        m.deliver(self.state, self.now, sender, lambda _: None)
        self.assertEqual(sender.call_count, 1)
        self.tick(True)
        for _ in range(2):
            m.deliver(self.state, self.now, sender, lambda _: None)
        self.assertEqual(sender.call_count, 3)
        self.assertEqual(sender.call_args_list[0], sender.call_args_list[1])
        self.assertIn("RECOVERED", sender.call_args.args[0]["subject"])
        self.assertFalse(self.state["pending"])

    def test_sending_limit(self):
        self.tick(False)
        self.tick(False)
        self.state["sent"] = [self.now - 2] * 6
        sender = Mock()
        m.deliver(self.state, self.now, sender, lambda _: None)
        sender.assert_not_called()
        self.assertEqual(len(self.state["pending"]), 1)

    def test_backup_ignores_wrong_paths_and_old_backups(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            p = folder / "ppm-20261222T121352Z.cms"
            p.write_bytes(b"a" * 2048)
            os.utime(p, (self.now, self.now))
            self.assertTrue(m.fresh_backup(folder, self.now))
            self.assertFalse(m.fresh_backup(folder, self.now + 27 * 3600))
            p.rename(folder / "before.dump")
            p.symlink_to(folder / "before.dump")
            self.assertFalse(m.fresh_backup(folder, self.now))

    def test_unhealthy_database_or_bad_response(self):
        for data in ({"ok": True, "db": "down"}, {"ok": False, "db":"up"}, {}):
            self.assertFalse(m.healthy(data))
        self.assertTrue(m.healthy({"ok":True,"db":"up"}))

    @patch("monitor.local_health",return_value=True)
    @patch("monitor.http.client.HTTPSConnection")
    def test_dns_failure_distinguished_from_api(self, connection, local):
        connection.return_value.connect.side_effect = OSError()
        self.assertEqual(m.public_health(), {"public":False,"api":True})

    @patch("monitor.http.client.HTTPSConnection")
    def test_rejected_delivery_does_not_acknowledge(self, connection):
        response = connection.return_value.getresponse.return_value
        response.status = 403
        with patch.dict(os.environ, ALERT_TO="qa@example.invalid", P2P_RESEND_API_KEY="fake", P2P_RESEND_FROM="qa@example.invalid"):
            with self.assertRaises(RuntimeError):
                m.send({"id":"example","subject":"Test","text":"Check"})
            response.status = 200
            response.read.return_value = b'{}'
            with self.assertRaises(RuntimeError):
                m.send({"id":"example","subject":"Test","text":"Check"})

    @patch("monitor.send")
    def test_test_email_is_one_shot(self, send):
        with tempfile.TemporaryDirectory() as temp, patch.object(m, "STATE", Path(temp)), patch.object(m.sys, "argv", ["monitor.py","--test-email"]):
            m.main()
            m.main()
            send.assert_called_once()
            self.assertIn("TEST", send.call_args.args[0]["subject"])
