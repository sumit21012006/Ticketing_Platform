from __future__ import annotations

import json
import mimetypes
import threading
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from banking_api.bank_kernel import BankKernel


def _make_handler(kernel: BankKernel, ui_dir: Path) -> type[BaseHTTPRequestHandler]:

    class BankingHandler(BaseHTTPRequestHandler):
        server_version = "BankingAPI/1.0"

        def do_GET(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path

            if path == "/":
                self._serve_static(ui_dir / "index.html")
                return
            if path in {"/styles.css", "/app.js"}:
                self._serve_static(ui_dir / path.lstrip("/"))
                return
            if path == "/favicon.ico":
                self.send_response(HTTPStatus.NO_CONTENT)
                self.end_headers()
                return

            if path == "/api/health":
                from banking_api.utils.os_info import get_os_metrics
                self._json_response({"status": "ok", "os_metrics": get_os_metrics()})
                return

            if path == "/api/dashboard":
                self._json_response(kernel.get_dashboard())
                return

            if path == "/api/accounts/balance":
                query = parse_qs(parsed.query)
                vpa = query.get("vpa", [None])[0]
                pin = self.headers.get("X-UPI-PIN", "")
                if not vpa:
                    self._json_response({"error": "Missing vpa parameter"}, HTTPStatus.BAD_REQUEST)
                    return
                if not kernel.sys_authenticate(vpa, pin):
                    self._json_response({"error": "PIN verification failed"}, HTTPStatus.UNAUTHORIZED)
                    return
                balance = kernel.sys_get_balance(vpa)
                if balance is None:
                    self._json_response({"error": "Account not found"}, HTTPStatus.NOT_FOUND)
                    return
                self._json_response({"vpa": vpa, "balance": balance})
                return

            if path == "/api/transactions":
                query = parse_qs(parsed.query)
                vpa = query.get("vpa", [None])[0]
                if not vpa:
                    self._json_response({"error": "Missing vpa parameter"}, HTTPStatus.BAD_REQUEST)
                    return
                txns = kernel.sys_get_transaction_history(vpa)
                self._json_response({"vpa": vpa, "transactions": txns})
                return

            if path == "/api/upi/status":
                query = parse_qs(parsed.query)
                txn_id = query.get("txn_id", [None])[0]
                if not txn_id:
                    self._json_response({"error": "Missing txn_id parameter"}, HTTPStatus.BAD_REQUEST)
                    return
                status = kernel.sys_get_transaction_status(txn_id)
                if status is None:
                    self._json_response({"error": "Transaction not found"}, HTTPStatus.NOT_FOUND)
                    return
                self._json_response(status)
                return

            if path == "/api/accounts/list":
                self._json_response({"accounts": kernel.account_manager.list_accounts()})
                return

            if path == "/api/deadlock-status":
                self._json_response(kernel.get_deadlock_status())
                return

            if path == "/api/deadlock-graph":
                self._json_response(kernel.get_deadlock_graph())
                return

            if path == "/api/trigger-deadlock":
                dd = kernel.deadlock_detector
                # Circular wait: TXN-A holds nihar, waits for sumit
                #                TXN-B holds sumit,  waits for nihar
                dd.add_hold("TXN-DEMO-A", "nihar@tospay")
                dd.add_hold("TXN-DEMO-B", "sumit@tospay")
                dd.add_wait("TXN-DEMO-A", "sumit@tospay", 5000)
                dd.add_wait("TXN-DEMO-B", "nihar@tospay", 3000)
                has_cycle, cycle = dd.detect_cycle()
                self._json_response({"message": "Deadlock injected", "detected": has_cycle, "cycle": cycle})
                return

            if path == "/api/resolve-deadlock":
                dd = kernel.deadlock_detector
                has_cycle, cycle = dd.detect_cycle()
                victim = dd.select_victim()
                if victim:
                    dd.release_all(victim)
                    kernel.resource_allocator.release_inflight(victim)
                    kernel.logger.log("deadlock_recovered", details={"victim_txn": victim, "cycle": cycle})
                self._json_response({"message": f"Victim {victim} terminated — deadlock resolved", "victim": victim, "cycle": cycle})
                return

            self._json_response({"error": "Not found"}, HTTPStatus.NOT_FOUND)

        def do_POST(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path

            try:
                body = self._read_json()
            except (json.JSONDecodeError, ValueError):
                self._json_response({"error": "Invalid JSON body"}, HTTPStatus.BAD_REQUEST)
                return

            if path == "/api/accounts/register":
                vpa = str(body.get("vpa", "")).strip()
                holder = str(body.get("holder_name", "")).strip()
                balance = int(body.get("balance", 0))
                pin = str(body.get("pin", "1234"))
                if not vpa or not holder:
                    self._json_response({"error": "vpa and holder_name are required"}, HTTPStatus.BAD_REQUEST)
                    return
                try:
                    account = kernel.sys_register_account(vpa, holder, balance, pin)
                    self._json_response({"message": "Account registered", "account": account}, HTTPStatus.CREATED)
                except ValueError as exc:
                    self._json_response({"error": str(exc)}, HTTPStatus.CONFLICT)
                return

            if path == "/api/accounts/set-pin":
                vpa = str(body.get("vpa", "")).strip()
                old_pin = str(body.get("old_pin", ""))
                new_pin = str(body.get("new_pin", ""))
                if not vpa or not old_pin or not new_pin:
                    self._json_response({"error": "vpa, old_pin, and new_pin are required"}, HTTPStatus.BAD_REQUEST)
                    return
                if len(new_pin) < 4 or len(new_pin) > 6:
                    self._json_response({"error": "PIN must be 4-6 digits"}, HTTPStatus.BAD_REQUEST)
                    return
                ok = kernel.sys_set_pin(vpa, old_pin, new_pin)
                if ok:
                    self._json_response({"message": "PIN updated successfully"})
                else:
                    self._json_response({"error": "Old PIN is incorrect or account not found"}, HTTPStatus.UNAUTHORIZED)
                return

            if path == "/api/accounts/validate-vpa":
                vpa = str(body.get("vpa", "")).strip()
                if not vpa:
                    self._json_response({"error": "vpa is required"}, HTTPStatus.BAD_REQUEST)
                    return
                result = kernel.sys_validate_vpa(vpa)
                if result:
                    self._json_response({"valid": True, **result})
                else:
                    self._json_response({"valid": False, "error": "VPA not found"}, HTTPStatus.NOT_FOUND)
                return

            if path == "/api/upi/pay":
                sender = str(body.get("sender_vpa", "")).strip()
                receiver = str(body.get("receiver_vpa", "")).strip()
                amount = int(body.get("amount", 0))
                pin = str(body.get("pin", ""))
                if not sender or not receiver or amount <= 0 or not pin:
                    self._json_response(
                        {"error": "sender_vpa, receiver_vpa, amount (>0), and pin are required"},
                        HTTPStatus.BAD_REQUEST,
                    )
                    return
                result = kernel.sys_pay(sender, receiver, amount, pin)
                status_code = HTTPStatus.OK if result.get("status") == "completed" else HTTPStatus.PAYMENT_REQUIRED
                self._json_response(result, status_code)
                return

            self._json_response({"error": "Not found"}, HTTPStatus.NOT_FOUND)

        def do_OPTIONS(self) -> None:
            self.send_response(HTTPStatus.NO_CONTENT)
            self.end_headers()

        def end_headers(self) -> None:
            self._set_cors_headers()
            super().end_headers()

        def _set_cors_headers(self) -> None:
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, X-UPI-PIN")

        def _read_json(self) -> dict[str, object]:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length) if length else b"{}"
            return json.loads(raw.decode("utf-8"))

        def _json_response(self, payload: dict | list, status: HTTPStatus = HTTPStatus.OK) -> None:
            body = json.dumps(payload, default=str).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _serve_static(self, path: Path) -> None:
            if not path.exists():
                self._json_response({"error": "Not found"}, HTTPStatus.NOT_FOUND)
                return
            mime, _ = mimetypes.guess_type(path.name)
            if mime and (mime.startswith("text/") or mime in {"application/javascript", "application/json"}):
                mime = f"{mime}; charset=utf-8"
            body = path.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", mime or "application/octet-stream")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, format: str, *args: object) -> None:
            return

    return BankingHandler


def run_bank_server(host: str = "127.0.0.1", port: int = 9000, open_browser: bool = True) -> None:
    kernel = BankKernel()
    kernel.boot()

    ui_dir = Path(__file__).resolve().parent / "ui"
    handler = _make_handler(kernel, ui_dir)

    try:
        try:
            httpd = ThreadingHTTPServer((host, port), handler)
        except OSError:
            httpd = ThreadingHTTPServer((host, 0), handler)

        actual_port = int(httpd.server_address[1])
        browser_host = "127.0.0.1" if host in {"0.0.0.0", ""} else host
        url = f"http://{browser_host}:{actual_port}"
        print(f"Banking API running at {url}")
        print(f"Dashboard UI: {url}")
        print("Press Ctrl+C to stop.")

        if open_browser:
            threading.Timer(0.6, lambda: webbrowser.open(url)).start()

        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            httpd.shutdown()
            httpd.server_close()
    finally:
        kernel.shutdown()
