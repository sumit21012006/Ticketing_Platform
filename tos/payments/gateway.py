from __future__ import annotations

import hashlib
import threading
import time
from dataclasses import dataclass, field


class PaymentGatewayError(Exception):
    def __init__(self, message: str, error_code: str) -> None:
        super().__init__(message)
        self.error_code = error_code


class PaymentDeclinedError(PaymentGatewayError):
    pass


class PaymentTimeoutError(PaymentGatewayError):
    pass


@dataclass(slots=True)
class PaymentRequest:
    order_id: str
    customer_email: str
    amount: int
    currency: str
    seat_ids: list[str]
    idempotency_key: str


@dataclass(slots=True)
class PaymentReceipt:
    intent_id: str
    transaction_id: str
    status: str
    amount: int
    captured_amount: int
    currency: str
    authorized_at: float
    captured_at: float | None
    latency_ms: float
    gateway: str
    idempotency_key: str
    message: str


@dataclass(slots=True)
class PaymentIntent:
    intent_id: str
    order_id: str
    amount: int
    currency: str
    status: str
    created_at: float
    idempotency_key: str
    transaction_id: str | None = None
    latency_ms: float = 0.0
    captured_amount: int = 0
    authorized_at: float | None = None
    captured_at: float | None = None
    last_error: str | None = None
    metadata: dict[str, str] = field(default_factory=dict)


class SimulatedPaymentGateway:
    """Checkout gateway simulator with intents, idempotency and deterministic latency."""

    def __init__(self, min_delay_seconds: float = 1.0, max_delay_seconds: float = 1.8, timeout_seconds: float = 2.4) -> None:
        self._min_delay_seconds = min_delay_seconds
        self._max_delay_seconds = max_delay_seconds
        self._timeout_seconds = timeout_seconds
        self._lock = threading.Lock()
        self._idempotent_results: dict[str, PaymentReceipt] = {}
        self._intents: dict[str, PaymentIntent] = {}
        self._intent_seq = 1

    def create_intent(self, request: PaymentRequest) -> PaymentIntent:
        with self._lock:
            intent_id = f"pi_{self._intent_seq:08d}"
            self._intent_seq += 1
            intent = PaymentIntent(
                intent_id=intent_id,
                order_id=request.order_id,
                amount=request.amount,
                currency=request.currency,
                status="created",
                created_at=time.time(),
                idempotency_key=request.idempotency_key,
                metadata={"customer_email": request.customer_email},
            )
            self._intents[intent_id] = intent
            return intent

    def authorize(self, intent_id: str, request: PaymentRequest) -> PaymentReceipt:
        with self._lock:
            cached = self._idempotent_results.get(request.idempotency_key)
            if cached is not None:
                return cached
            intent = self._intents.get(intent_id)
            if intent is None:
                raise PaymentGatewayError("Payment intent not found.", error_code="intent_not_found")
            if intent.status not in {"created", "failed"}:
                raise PaymentGatewayError("Payment intent is not in an authorizable state.", error_code="invalid_intent_state")

        delay_seconds = self._compute_delay(request.idempotency_key, len(request.seat_ids))
        if delay_seconds > self._timeout_seconds:
            with self._lock:
                intent = self._intents[intent_id]
                intent.status = "failed"
                intent.last_error = "gateway_timeout"
            raise PaymentTimeoutError(
                "Payment gateway timed out. No amount was charged.",
                error_code="gateway_timeout",
            )

        time.sleep(delay_seconds)
        self._maybe_decline(request, intent_id)
        authorized_at = time.time()
        transaction_id = self._transaction_id(request.idempotency_key)

        receipt = PaymentReceipt(
            intent_id=intent_id,
            transaction_id=transaction_id,
            status="authorized",
            amount=request.amount,
            captured_amount=0,
            currency=request.currency,
            authorized_at=authorized_at,
            captured_at=None,
            latency_ms=round(delay_seconds * 1000, 2),
            gateway="TOSPay",
            idempotency_key=request.idempotency_key,
            message="Payment authorized successfully.",
        )
        with self._lock:
            intent = self._intents[intent_id]
            intent.status = "authorized"
            intent.transaction_id = transaction_id
            intent.latency_ms = receipt.latency_ms
            intent.authorized_at = authorized_at
            intent.last_error = None
            self._idempotent_results[request.idempotency_key] = receipt
        return receipt

    def capture(self, intent_id: str, amount: int) -> PaymentIntent:
        with self._lock:
            intent = self._intents.get(intent_id)
            if intent is None:
                raise PaymentGatewayError("Payment intent not found.", error_code="intent_not_found")
            if intent.status not in {"authorized", "captured"}:
                raise PaymentGatewayError("Only authorized payments can be captured.", error_code="invalid_capture_state")
            if amount < 0 or amount > intent.amount:
                raise PaymentGatewayError("Capture amount is outside authorized range.", error_code="invalid_capture_amount")
            intent.captured_amount = amount
            intent.captured_at = time.time()
            intent.status = "captured" if amount == intent.amount else "partially_captured"
            return intent

    def void(self, intent_id: str) -> PaymentIntent:
        with self._lock:
            intent = self._intents.get(intent_id)
            if intent is None:
                raise PaymentGatewayError("Payment intent not found.", error_code="intent_not_found")
            if intent.status in {"captured", "partially_captured"}:
                raise PaymentGatewayError("Captured payments cannot be voided.", error_code="invalid_void_state")
            intent.status = "voided"
            intent.captured_amount = 0
            intent.captured_at = time.time()
            return intent

    def get_intent(self, intent_id: str) -> PaymentIntent:
        with self._lock:
            intent = self._intents.get(intent_id)
            if intent is None:
                raise PaymentGatewayError("Payment intent not found.", error_code="intent_not_found")
            return PaymentIntent(
                intent_id=intent.intent_id,
                order_id=intent.order_id,
                amount=intent.amount,
                currency=intent.currency,
                status=intent.status,
                created_at=intent.created_at,
                idempotency_key=intent.idempotency_key,
                transaction_id=intent.transaction_id,
                latency_ms=intent.latency_ms,
                captured_amount=intent.captured_amount,
                authorized_at=intent.authorized_at,
                captured_at=intent.captured_at,
                last_error=intent.last_error,
                metadata=dict(intent.metadata),
            )

    def _compute_delay(self, key: str, seat_count: int) -> float:
        span = max(self._max_delay_seconds - self._min_delay_seconds, 0.0)
        digest = hashlib.sha256(key.encode("utf-8")).digest()
        jitter = int.from_bytes(digest[:2], "big") / 65535
        seat_weight = min(max(seat_count, 1), 8) / 8
        return self._min_delay_seconds + (span * ((0.65 * seat_weight) + (0.35 * jitter)))

    def _maybe_decline(self, request: PaymentRequest, intent_id: str) -> None:
        # Deterministic low-rate decline to demonstrate rollback behavior.
        digest = hashlib.sha256(f"{request.idempotency_key}:{request.amount}".encode("utf-8")).digest()
        signal = int.from_bytes(digest[-2:], "big") % 100
        if signal < 4:
            with self._lock:
                intent = self._intents[intent_id]
                intent.status = "failed"
                intent.last_error = "payment_declined"
            raise PaymentDeclinedError(
                "Payment was declined by issuing bank. Please retry with another payment method.",
                error_code="payment_declined",
            )

    def _transaction_id(self, key: str) -> str:
        token = hashlib.sha1(key.encode("utf-8")).hexdigest()[:12].upper()
        return f"TXN-{token}"


# ======================================================================
# Banking API Gateway — HTTP bridge to the external Banking System API
# ======================================================================

import json as _json
import urllib.request
import urllib.error


class BankingAPIGateway:
    """Payment gateway that delegates to the Banking System API over HTTP.

    Implements the same interface as SimulatedPaymentGateway so the platform
    can swap between them transparently.  Falls back gracefully if the
    banking API is unreachable.
    """

    def __init__(
        self,
        bank_api_url: str = "http://127.0.0.1:9000",
        receiver_vpa: str = "merchant@tospay",
        timeout_seconds: float = 15.0,
    ) -> None:
        self._bank_url = bank_api_url.rstrip("/")
        self._receiver_vpa = receiver_vpa
        self._timeout = timeout_seconds
        self._lock = threading.Lock()
        self._intents: dict[str, PaymentIntent] = {}
        self._intent_seq = 1

        # Linked VPAs — email -> vpa mapping (set during payment method linking).
        self._linked_vpas: dict[str, str] = {}
        # Stored PINs for the current session (submitted at checkout).
        self._checkout_pins: dict[str, str] = {}

    # ── Health check ─────────────────────────────────────────────

    def is_available(self) -> bool:
        """Check if the Banking API server is reachable."""
        try:
            req = urllib.request.Request(f"{self._bank_url}/api/health", method="GET")
            with urllib.request.urlopen(req, timeout=2) as resp:
                return resp.status == 200
        except Exception:
            return False

    # ── VPA linking (called before checkout) ─────────────────────

    def validate_vpa(self, vpa: str) -> dict[str, str] | None:
        """Validate a VPA exists on the banking API."""
        try:
            body = _json.dumps({"vpa": vpa}).encode("utf-8")
            req = urllib.request.Request(
                f"{self._bank_url}/api/accounts/validate-vpa",
                data=body,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=5) as resp:
                data = _json.loads(resp.read().decode("utf-8"))
                if data.get("valid"):
                    return {"vpa": data["vpa"], "holder_name": data["holder_name"]}
        except Exception:
            pass
        return None

    def link_vpa(self, email: str, vpa: str) -> None:
        """Link a VPA to a customer email for the current session."""
        with self._lock:
            self._linked_vpas[email.strip().lower()] = vpa.strip().lower()

    def get_linked_vpa(self, email: str) -> str | None:
        with self._lock:
            return self._linked_vpas.get(email.strip().lower())

    def set_checkout_pin(self, email: str, pin: str) -> None:
        """Store the PIN submitted at checkout (ephemeral, session only)."""
        with self._lock:
            self._checkout_pins[email.strip().lower()] = pin

    def get_checkout_pin(self, email: str) -> str | None:
        with self._lock:
            return self._checkout_pins.pop(email.strip().lower(), None)

    # ── Payment intent lifecycle ─────────────────────────────────

    def create_intent(self, request: PaymentRequest) -> PaymentIntent:
        with self._lock:
            intent_id = f"pi_{self._intent_seq:08d}"
            self._intent_seq += 1
            intent = PaymentIntent(
                intent_id=intent_id,
                order_id=request.order_id,
                amount=request.amount,
                currency=request.currency,
                status="created",
                created_at=time.time(),
                idempotency_key=request.idempotency_key,
                metadata={"customer_email": request.customer_email},
            )
            self._intents[intent_id] = intent
            return intent

    def authorize(self, intent_id: str, request: PaymentRequest) -> PaymentReceipt:
        """Authorize payment via the Banking API (UPI pay endpoint)."""
        with self._lock:
            intent = self._intents.get(intent_id)
            if intent is None:
                raise PaymentGatewayError("Payment intent not found.", error_code="intent_not_found")

        # Resolve linked VPA and PIN.
        email = request.customer_email.strip().lower()
        sender_vpa = self.get_linked_vpa(email)
        pin = self.get_checkout_pin(email)

        if not sender_vpa:
            with self._lock:
                intent = self._intents[intent_id]
                intent.status = "failed"
                intent.last_error = "no_linked_vpa"
            raise PaymentGatewayError(
                "No payment method linked. Please link your UPI VPA first.",
                error_code="no_linked_vpa",
            )

        if not pin:
            with self._lock:
                intent = self._intents[intent_id]
                intent.status = "failed"
                intent.last_error = "no_pin"
            raise PaymentGatewayError(
                "UPI PIN is required for payment authorization.",
                error_code="no_pin",
            )

        # Call Banking API.
        start_time = time.time()
        try:
            body = _json.dumps({
                "sender_vpa": sender_vpa,
                "receiver_vpa": self._receiver_vpa,
                "amount": request.amount,
                "pin": pin,
            }).encode("utf-8")
            req = urllib.request.Request(
                f"{self._bank_url}/api/upi/pay",
                data=body,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            # Banking API returns 402 for non-completed payments, so we need
            # to handle HTTPError to read the response body.
            try:
                resp = urllib.request.urlopen(req, timeout=self._timeout)
                data = _json.loads(resp.read().decode("utf-8"))
            except urllib.error.HTTPError as http_err:
                # Read the JSON body from the error response (402, etc).
                data = _json.loads(http_err.read().decode("utf-8"))

            latency = round((time.time() - start_time) * 1000, 2)

            if data.get("status") == "completed":
                txn_id = data.get("transaction_id") or data.get("txn_id", "")
                receipt = PaymentReceipt(
                    intent_id=intent_id,
                    transaction_id=txn_id,
                    status="authorized",
                    amount=request.amount,
                    captured_amount=0,
                    currency=request.currency,
                    authorized_at=time.time(),
                    captured_at=None,
                    latency_ms=latency,
                    gateway="TOSBank-UPI",
                    idempotency_key=request.idempotency_key,
                    message="Payment authorized via UPI.",
                )
                with self._lock:
                    intent = self._intents[intent_id]
                    intent.status = "authorized"
                    intent.transaction_id = txn_id
                    intent.latency_ms = latency
                    intent.authorized_at = receipt.authorized_at
                return receipt
            else:
                error_msg = data.get("error", "Payment failed")
                with self._lock:
                    intent = self._intents[intent_id]
                    intent.status = "failed"
                    intent.last_error = "payment_declined"
                raise PaymentDeclinedError(error_msg, error_code="payment_declined")

        except urllib.error.URLError as exc:
            latency = round((time.time() - start_time) * 1000, 2)
            with self._lock:
                intent = self._intents[intent_id]
                intent.status = "failed"
                intent.last_error = "gateway_timeout"
            raise PaymentTimeoutError(
                "Banking API is unreachable. No amount was charged.",
                error_code="gateway_timeout",
            )
        except (PaymentDeclinedError, PaymentTimeoutError):
            raise
        except Exception as exc:
            with self._lock:
                intent = self._intents[intent_id]
                intent.status = "failed"
                intent.last_error = "gateway_error"
            raise PaymentGatewayError(
                f"Payment gateway error: {exc}",
                error_code="gateway_error",
            )

    def capture(self, intent_id: str, amount: int) -> PaymentIntent:
        with self._lock:
            intent = self._intents.get(intent_id)
            if intent is None:
                raise PaymentGatewayError("Payment intent not found.", error_code="intent_not_found")
            if intent.status not in {"authorized", "captured"}:
                raise PaymentGatewayError("Only authorized payments can be captured.", error_code="invalid_capture_state")
            intent.captured_amount = amount
            intent.captured_at = time.time()
            intent.status = "captured" if amount == intent.amount else "partially_captured"
            return intent

    def void(self, intent_id: str) -> PaymentIntent:
        with self._lock:
            intent = self._intents.get(intent_id)
            if intent is None:
                raise PaymentGatewayError("Payment intent not found.", error_code="intent_not_found")
            intent.status = "voided"
            intent.captured_amount = 0
            intent.captured_at = time.time()
            return intent

    def get_intent(self, intent_id: str) -> PaymentIntent:
        with self._lock:
            intent = self._intents.get(intent_id)
            if intent is None:
                raise PaymentGatewayError("Payment intent not found.", error_code="intent_not_found")
            return PaymentIntent(
                intent_id=intent.intent_id,
                order_id=intent.order_id,
                amount=intent.amount,
                currency=intent.currency,
                status=intent.status,
                created_at=intent.created_at,
                idempotency_key=intent.idempotency_key,
                transaction_id=intent.transaction_id,
                latency_ms=intent.latency_ms,
                captured_amount=intent.captured_amount,
                authorized_at=intent.authorized_at,
                captured_at=intent.captured_at,
                last_error=intent.last_error,
                metadata=dict(intent.metadata),
            )
