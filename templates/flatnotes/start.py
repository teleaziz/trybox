"""Start the fixed trial configuration without writing credentials to disk."""

import os
import re
import secrets
import sys
from pathlib import Path
from tempfile import TemporaryFile


def main():
    user = os.environ.pop("TRYBOX_USERNAME", "")
    password = os.environ.pop("TRYBOX_PASSWORD", "")
    if not re.fullmatch(r"trial-[0-9a-f]{12}", user) or not re.fullmatch(
        r"[A-Za-z0-9_-]{32}", password
    ):
        sys.exit("Missing or invalid trial credentials")

    path = Path("/trial/notes")
    with TemporaryFile(dir=path) as check:
        check.write(b"ok")

    # Leave out inherited settings that can weaken authentication or change paths.
    env = {
        "PATH": os.environ["PATH"],
        "HOME": "/tmp",
        "FLATNOTES_PATH": str(path),
        "FLATNOTES_AUTH_TYPE": "password",
        "FLATNOTES_USERNAME": user,
        "FLATNOTES_PASSWORD": password,
        "FLATNOTES_SECRET_KEY": secrets.token_hex(32),
    }
    os.execve(
        sys.executable,
        [sys.executable, "-m", "uvicorn", "main:app", "--app-dir", "server",
         "--host", "0.0.0.0", "--port", "8080", "--no-access-log"],
        env,
    )


if __name__ == "__main__":
    main()
