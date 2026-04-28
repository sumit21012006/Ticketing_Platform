from __future__ import annotations

import argparse
import multiprocessing
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from banking_api.server import run_bank_server


def main() -> None:
    multiprocessing.freeze_support()
    parser = argparse.ArgumentParser(description="Launch the Banking System API server.")
    parser.add_argument("--host", default="127.0.0.1", help="Host interface to bind to.")
    parser.add_argument("--port", default=9000, type=int, help="Port for the banking API server.")
    parser.add_argument("--no-browser", action="store_true", help="Start without opening a browser tab.")
    args = parser.parse_args()
    run_bank_server(host=args.host, port=args.port, open_browser=not args.no_browser)


if __name__ == "__main__":
    main()
