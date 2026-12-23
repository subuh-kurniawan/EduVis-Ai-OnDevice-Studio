import hashlib
import importlib.util
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch


SCRIPT_PATH = Path(__file__).resolve().parents[1] / "scripts" / "setup_local_tts.py"
SPEC = importlib.util.spec_from_file_location("setup_local_tts", SCRIPT_PATH)
assert SPEC and SPEC.loader
setup_local_tts = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(setup_local_tts)


class PayloadHandler(BaseHTTPRequestHandler):
    payload = b""

    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Length", str(len(self.payload)))
        self.end_headers()
        self.wfile.write(self.payload)

    def log_message(self, _format, *_args):
        pass


class VerifiedDownloadTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), PayloadHandler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.url = f"http://127.0.0.1:{cls.server.server_port}/asset"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()

    def test_verified_download_is_atomically_installed(self):
        PayloadHandler.payload = b"verified model bytes"
        with tempfile.TemporaryDirectory() as temp_dir:
            destination = Path(temp_dir) / "asset.bin"
            setup_local_tts.download_verified_file(
                self.url,
                destination,
                hashlib.sha256(PayloadHandler.payload).hexdigest(),
                expected_size=len(PayloadHandler.payload),
            )
            self.assertEqual(destination.read_bytes(), PayloadHandler.payload)
            self.assertFalse(destination.with_name("asset.bin.part").exists())

    def test_invalid_hash_does_not_leave_a_partial_asset(self):
        PayloadHandler.payload = b"untrusted bytes"
        with tempfile.TemporaryDirectory() as temp_dir:
            destination = Path(temp_dir) / "asset.bin"
            with self.assertRaisesRegex(RuntimeError, "SHA-256"):
                setup_local_tts.download_verified_file(
                    self.url,
                    destination,
                    "0" * 64,
                )
            self.assertFalse(destination.exists())
            self.assertFalse(destination.with_name("asset.bin.part").exists())

    def test_virtualenv_commands_ignore_inherited_python_paths(self):
        with patch.dict(os.environ, {"PYTHONHOME": "/bundle/python", "PYTHONPATH": "/bundle/site-packages"}):
            environment = setup_local_tts.venv_environment()
        self.assertNotIn("PYTHONHOME", environment)
        self.assertNotIn("PYTHONPATH", environment)


if __name__ == "__main__":
    unittest.main()
