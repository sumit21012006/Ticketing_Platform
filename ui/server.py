from __future__ import annotations

import json
import mimetypes
import threading
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from ui.platform import TicketingPlatform


def _make_handler(platform: TicketingPlatform, static_dir: Path) -> type[BaseHTTPRequestHandler]:
    class TicketingHandler(BaseHTTPRequestHandler):
        server_version = "TicketingPlatform/1.0"

        def do_GET(self) -> None:
            parsed = urlparse(self.path)
            # TEST ENDPOINT - MUST BE FIRST
            if parsed.path == "/api/test-endpoint":
                self._send_json({"status": "SUCCESS", "message": "Server code is updated!"})
                return
            # NOTIF BUFFER ENDPOINT
            if parsed.path in {"/notif-buffer", "/api/notif-buffer"}:
                self._send_json(platform.notif_buffer.snapshot())
                return
            if parsed.path == "/":
                self._serve_static_file(static_dir / "index.html")
                return
            # Serve deadlock visualizer page
            if parsed.path == "/deadlock-viz" or parsed.path == "/deadlock-viz/":
                self._serve_static_file(static_dir / "deadlock-viz" / "index.html")
                return
            if parsed.path == "/deadlock-viz/styles.css":
                self._serve_static_file(static_dir / "deadlock-viz" / "styles.css")
                return
            if parsed.path == "/deadlock-viz/app.js":
                self._serve_static_file(static_dir / "deadlock-viz" / "app.js")
                return
            if parsed.path == "/deadlock-viz/integrated-app.js":
                self._serve_static_file(static_dir / "deadlock-viz" / "integrated-app.js")
                return
            if parsed.path == "/api/dashboard":
                query = parse_qs(parsed.query)
                event_id = query.get("event", [None])[0]
                show_id = query.get("show", [None])[0]
                session_id = query.get("session", [None])[0]
                self._send_json(platform.get_dashboard(event_id=event_id, show_id=show_id, session_id=session_id))
                return
            if parsed.path in {"/styles.css", "/app.js"}:
                self._serve_static_file(static_dir / parsed.path.lstrip("/"))
                return
            if parsed.path == "/api/banking-status":
                self._send_json(platform.banking_api_status())
                return
            if parsed.path.startswith("/api/notif"):
                self._send_json(
                    {"error": "Not found", "debug": {"parsed_path": parsed.path, "raw_path": self.path}},
                    status=HTTPStatus.NOT_FOUND,
                )
                return
            # Deadlock visualization API endpoints
            if parsed.path == "/api/deadlock-status":
                self._send_json(platform.get_deadlock_status())
                return
            if parsed.path == "/api/deadlock-graph":
                self._send_json(platform.get_deadlock_graph())
                return
            if parsed.path == "/api/trigger-deadlock":
                # Trigger a synthetic deadlock for demonstration
                result = platform.trigger_synthetic_deadlock()
                self._send_json(result)
                return
            if parsed.path == "/api/deadlock-viz-url":
                self._send_json({"url": "/deadlock-viz"})
                return
            if parsed.path == "/favicon.ico":
                self.send_response(HTTPStatus.NO_CONTENT)
                self.end_headers()
                return
            if parsed.path.startswith("/api/"):
                self._send_json(
                    {"error": "Not found", "debug": {"parsed_path": parsed.path, "raw_path": self.path}},
                    status=HTTPStatus.NOT_FOUND,
                )
                return
            self._send_json({"error": "Not found"}, status=HTTPStatus.NOT_FOUND)

        def do_POST(self) -> None:
            parsed = urlparse(self.path)

            # ── Link Payment Method ──────────────────────────────
            if parsed.path == "/api/link-payment":
                try:
                    payload = self._read_json_body()
                    email = str(payload.get("email", "")).strip()
                    vpa = str(payload.get("vpa", "")).strip()
                    if not email or not vpa:
                        self._send_json(
                            {"error": "Both email and vpa are required."},
                            status=HTTPStatus.BAD_REQUEST,
                        )
                        return
                    result = platform.link_payment_method(email, vpa)
                    if result.get("linked"):
                        self._send_json(result)
                    else:
                        self._send_json(result, status=HTTPStatus.NOT_FOUND)
                except json.JSONDecodeError:
                    self._send_json(
                        {"error": "The request body must be valid JSON."},
                        status=HTTPStatus.BAD_REQUEST,
                    )
                return

            # ── Create Order (with optional UPI PIN) ─────────────
            if parsed.path == "/api/orders":
                try:
                    payload = self._read_json_body()
                    order = platform.create_order(
                        customer_name=str(payload.get("customer_name", "")),
                        email=str(payload.get("email", "")),
                        event_id=str(payload.get("event_id", "")),
                        show_id=str(payload.get("show_id", "")),
                        seat_ids=[str(sid) for sid in payload.get("seat_ids", [])],
                        upi_pin=str(payload.get("upi_pin", "")) or None,
                    )
                except ValueError as exc:
                    self._send_json({"error": str(exc)}, status=HTTPStatus.BAD_REQUEST)
                    return
                except json.JSONDecodeError:
                    self._send_json(
                        {"error": "The request body must be valid JSON."},
                        status=HTTPStatus.BAD_REQUEST,
                    )
                    return

                payment_status = str(order.get("payment_status", ""))
                payment_error_code = str(order.get("payment_error_code", ""))
                payment_message = str(order.get("payment_message", "")).strip()
                confirmed = len(order["confirmed_seats"])
                requested = len(order["requested_seats"])
                if payment_status == "failed":
                    if payment_error_code == "gateway_timeout":
                        status = HTTPStatus.REQUEST_TIMEOUT
                    else:
                        status = HTTPStatus.PAYMENT_REQUIRED
                    message = payment_message or "Payment failed. No amount was charged."
                elif payment_status == "settlement_pending":
                    status = HTTPStatus.ACCEPTED
                    message = payment_message or "Payment is pending reconciliation."
                elif payment_status == "voided":
                    status = HTTPStatus.CONFLICT
                    message = payment_message or "Payment authorization was voided because no seats were confirmed."
                elif confirmed == requested:
                    message = f"{confirmed} seat(s) booked successfully."
                    status = HTTPStatus.CREATED
                elif confirmed > 0:
                    message = f"{confirmed} of {requested} seat(s) were booked. The rest were already taken."
                    status = HTTPStatus.OK
                else:
                    message = "Those seats were taken before checkout completed. Please choose another set."
                    status = HTTPStatus.CONFLICT

                self._send_json({"message": message, "order": order}, status=status)
                return

            # ── Seat Lock (Reader-Writer) ─────────────────────────
            if parsed.path == "/api/seat-lock":
                try:
                    payload = self._read_json_body()
                    seat_id = str(payload.get("seat_id", "")).strip()
                    session_id = str(payload.get("session_id", "")).strip()
                    if not seat_id or not session_id:
                        self._send_json({"error": "seat_id and session_id required"}, status=HTTPStatus.BAD_REQUEST)
                        return
                    result = platform.lock_seat(seat_id, session_id)
                    self._send_json(result, status=HTTPStatus.OK if result["granted"] else HTTPStatus.CONFLICT)
                except json.JSONDecodeError:
                    self._send_json({"error": "Invalid JSON"}, status=HTTPStatus.BAD_REQUEST)
                return

            self._send_json({"error": "Not found"}, status=HTTPStatus.NOT_FOUND)

        def do_DELETE(self) -> None:
            parsed = urlparse(self.path)
            if parsed.path == "/api/seat-lock":
                try:
                    payload = self._read_json_body()
                    seat_id = str(payload.get("seat_id", "")).strip()
                    session_id = str(payload.get("session_id", "")).strip()
                    if not seat_id or not session_id:
                        self._send_json({"error": "seat_id and session_id required"}, status=HTTPStatus.BAD_REQUEST)
                        return
                    result = platform.unlock_seat(seat_id, session_id)
                    self._send_json(result)
                except json.JSONDecodeError:
                    self._send_json({"error": "Invalid JSON"}, status=HTTPStatus.BAD_REQUEST)
                return
            self._send_json({"error": "Not found"}, status=HTTPStatus.NOT_FOUND)

        def log_message(self, format: str, *args: object) -> None:
            # Enable logging to see requests
            print(f"{self.address_string()} - [{self.log_date_time_string()}] {format % args}")

        def _read_json_body(self) -> dict[str, object]:
            content_length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(content_length) if content_length else b"{}"
            return json.loads(raw.decode("utf-8"))

        def _serve_static_file(self, path: Path) -> None:
            if not path.exists():
                self._send_json({"error": "Not found"}, status=HTTPStatus.NOT_FOUND)
                return
            mime_type, _ = mimetypes.guess_type(path.name)
            if mime_type and (mime_type.startswith("text/") or mime_type in {"application/javascript", "application/json"}):
                mime_type = f"{mime_type}; charset=utf-8"
            body = path.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", mime_type or "application/octet-stream")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
            self.end_headers()
            self.wfile.write(body)

        def _send_json(self, payload: dict[str, object] | list[object], status: HTTPStatus = HTTPStatus.OK) -> None:
            body = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    return TicketingHandler


def run_server(host: str = "127.0.0.1", port: int = 8000, open_browser: bool = True) -> None:
    platform = TicketingPlatform()
    platform.start()

    static_dir = Path(__file__).resolve().parent / "static"
    handler = _make_handler(platform, static_dir)
    try:
        try:
            httpd = ThreadingHTTPServer((host, port), handler)
        except OSError:
            httpd = ThreadingHTTPServer((host, 0), handler)

        actual_port = int(httpd.server_address[1])
        browser_host = "127.0.0.1" if host in {"0.0.0.0", ""} else host
        url = f"http://{browser_host}:{actual_port}"
        print(f"Ticketing platform UI running at {url}")
        print("Press Ctrl+C to stop the server.")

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
        platform.stop()
