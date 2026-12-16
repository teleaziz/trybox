"""Run the launcher against a temporary directory without executing uvicorn."""

import os
from pathlib import Path
import secrets
import tempfile
import unittest
from unittest.mock import patch

from flatnotes.start import main


class LauncherTests(unittest.TestCase):
    def test_rejects_missing_credentials(self):
        with patch.dict(os.environ, {}, clear=True):
            with self.assertRaisesRegex(SystemExit, "invalid trial credentials"):
                main()

    def test_enforces_authentication_and_rotates_signing_key(self):
        credentials = {
            "PATH": os.environ["PATH"],
            "TRYBOX_USERNAME": "trial-" + secrets.token_hex(6),
            "TRYBOX_PASSWORD": secrets.token_urlsafe(24),
            "FLATNOTES_AUTH_TYPE": "none",
        }

        def launch():
            with tempfile.TemporaryDirectory() as directory:
                with patch.dict(os.environ, credentials, clear=True), patch(
                    "flatnotes.start.Path", return_value=Path(directory)
                ), patch("os.execve") as execute:
                    main()
                    command, env = execute.call_args.args[1:]
                    self.assertIn("8080", command)
                    self.assertEqual(env["FLATNOTES_AUTH_TYPE"], "password")
                    self.assertTrue(env["FLATNOTES_PASSWORD"] == credentials["TRYBOX_PASSWORD"])
                    self.assertNotIn("TRYBOX_PASSWORD", env)
                    self.assertEqual(len(env["FLATNOTES_SECRET_KEY"]), 64)
                    return env["FLATNOTES_SECRET_KEY"]

        self.assertTrue(launch() != launch())


if __name__ == "__main__":
    unittest.main()
