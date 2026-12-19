"""Exercise real native messaging pipes without touching a mail profile."""

import json
import os
from pathlib import Path
import select
import struct
import subprocess
import sys
import tempfile
import time
import unittest


HOST = Path(__file__).resolve().parents[1] / "native-host" / "host.py"
HELLO = {"type": "hello", "bridgeProtocol": 2}


def send(process, message):
    data = json.dumps(message).encode()
    process.stdin.write(struct.pack("@I", len(data)) + data)
    process.stdin.flush()


def receive(process):
    if not select.select([process.stdout], [], [], 4)[0]:
        raise TimeoutError("No reply from the native host")
    size, = struct.unpack("@I", process.stdout.read(4))
    return json.loads(process.stdout.read(size))


class HostTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.home = Path(temporary.name)
        self.legacy = self.home / "noctalia" / "thunderbird-companion"
        self.state = self.legacy / "v2"

    def start(self, hello=HELLO):
        process = subprocess.Popen(
            [sys.executable, HOST],
            env=dict(os.environ, XDG_STATE_HOME=str(self.home)),
            stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        )
        self.addCleanup(process.__exit__, None, None, None)
        self.addCleanup(process.kill)
        send(process, hello)
        return process

    def session(self):
        return json.loads((self.state / "connection.json").read_text())["session"]

    def test_upgrade_and_exclusive_owner(self):
        legacy = self.legacy / "commands" / "command-old.json"
        legacy.parent.mkdir(parents=True)
        legacy.write_text('{"op":"archive","id":22}')
        self.assertEqual(self.start({"type": "hello"}).wait(timeout=4), 0)
        owner = self.start()
        self.assertEqual(receive(owner)["bridgeProtocol"], 2)
        session = self.session()
        self.assertEqual(self.start().wait(timeout=4), 0)
        self.assertEqual(self.session(), session)
        send(owner, {"type": "poll"})
        self.assertEqual(receive(owner)["commands"], [])
        self.assertTrue(legacy.exists())

    def test_restart_and_deadline(self):
        owner = self.start()
        receive(owner)
        old = self.session()
        owner.kill()
        owner.wait(timeout=4)
        owner = self.start()
        receive(owner)
        now = int(time.time() * 1000)
        for name, session, stamp in [
            ("old", old, now), ("expired", self.session(), now - 16000),
            ("current", self.session(), now),
        ]:
            path = self.state / "commands" / f"command-{name}.json"
            path.write_text(json.dumps(dict(op="archive", id=22, session=session, queuedAt=stamp)))
        send(owner, {"type": "poll"})
        self.assertEqual(receive(owner)["commands"], [
            dict(op="archive", id=22, seq=None, expiresAt=now + 15000)
        ])

    def test_silent_owner_releases_lock(self):
        owner = self.start()
        receive(owner)
        self.assertEqual(owner.wait(timeout=20), 0)
        self.assertFalse((self.state / "connection.json").exists())
        self.assertEqual(receive(self.start())["type"], "hello_ack")


if __name__ == "__main__":
    unittest.main()
