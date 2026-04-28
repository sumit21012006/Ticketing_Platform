/* TOS Bank — Dashboard Polling & Test Panel */

const API = "";
let pollInterval = null;

// ── Dashboard Polling ──────────────────────────────────────────────

async function fetchDashboard() {
    try {
        const res = await fetch(API + "/api/dashboard");
        if (!res.ok) throw new Error("Dashboard fetch failed");
        const data = await res.json();
        updateOSMetrics(data.os_metrics || {});
        updateAccounts(data.accounts || []);
        updateProcesses(data.transactions || {});
        updateResourceAllocator(data.resource_allocator || {});
        updateDeadlock(data.deadlock_detector || {});
        updateAuditLog(data.audit_log_recent || []);
        setServerStatus(true);
    } catch (e) {
        setServerStatus(false);
    }
}

function setServerStatus(online) {
    const dot = document.getElementById("server-status");
    dot.className = online ? "status-dot" : "status-dot offline";
}

function updateOSMetrics(m) {
    setText("m-pid", m.server_pid ?? "—");
    setText("m-ppid", m.parent_pid ?? "—");
    setText("m-cpu", m.cpu_count ?? "—");
    setText("m-mem", m.memory_load_percent != null ? m.memory_load_percent + "%" : "—");
    setText("m-uptime", m.os_uptime_seconds != null ? formatUptime(m.os_uptime_seconds) : "—");
    setText("m-tid", m.win_current_tid ?? "—");
    setText("server-pid", "PID: " + (m.server_pid ?? "—"));
}

function updateAccounts(accounts) {
    const tbody = document.getElementById("accounts-tbody");
    if (!accounts.length) {
        tbody.innerHTML = '<tr><td colspan="3" class="empty-row">No accounts</td></tr>';
        return;
    }
    tbody.innerHTML = accounts.map(a => `
        <tr>
            <td>${esc(a.vpa)}</td>
            <td>${esc(a.holder_name)}</td>
            <td style="font-weight:600">Rs. ${Number(a.balance).toLocaleString("en-IN")}</td>
        </tr>
    `).join("");
}

function updateProcesses(txns) {
    const active = txns.active_transactions || [];
    const completed = txns.completed_recent || [];
    const semMax = txns.semaphore_max || 4;

    // Active
    const aTbody = document.getElementById("process-tbody");
    if (!active.length) {
        aTbody.innerHTML = '<tr><td colspan="6" class="empty-row">No active transactions</td></tr>';
    } else {
        aTbody.innerHTML = active.map(t => `
            <tr>
                <td>${esc(t.txn_id)}</td>
                <td><span class="tag tag-processing">${esc(t.status)}</span></td>
                <td>${t.worker_pid ?? "—"}</td>
                <td>${esc(t.sender_vpa)}</td>
                <td>${esc(t.receiver_vpa)}</td>
                <td>Rs. ${Number(t.amount).toLocaleString("en-IN")}</td>
            </tr>
        `).join("");
    }

    // Completed
    const cTbody = document.getElementById("completed-tbody");
    if (!completed.length) {
        cTbody.innerHTML = '<tr><td colspan="7" class="empty-row">No completed transactions yet</td></tr>';
    } else {
        cTbody.innerHTML = completed.slice().reverse().map(t => {
            const tagClass = t.status === "completed" ? "tag-ok" : "tag-err";
            return `
            <tr>
                <td>${esc(t.txn_id || t.transaction_id || "—")}</td>
                <td><span class="tag ${tagClass}">${esc(t.status)}</span></td>
                <td>${t.worker_pid ?? "—"}</td>
                <td>${esc(t.sender_vpa || "—")}</td>
                <td>${esc(t.receiver_vpa || "—")}</td>
                <td>Rs. ${Number(t.amount || 0).toLocaleString("en-IN")}</td>
                <td>${t.latency_ms != null ? t.latency_ms + " ms" : "—"}</td>
            </tr>`;
        }).join("");
    }

    setText("r-sem", semMax);
}

function updateResourceAllocator(ra) {
    setText("r-inflight", ra.in_flight_count ?? 0);
    setText("r-total", "Rs. " + Number(ra.in_flight_total || 0).toLocaleString("en-IN"));
}

function updateDeadlock(dd) {
    setText("d-count", dd.transaction_count ?? 0);
    const hasDeadlock = dd.has_deadlock || false;
    const statusEl = document.getElementById("d-status");
    statusEl.textContent = hasDeadlock ? "YES" : "No";
    statusEl.className = hasDeadlock ? "tag tag-err" : "tag tag-ok";
    const cycle = dd.cycle_path || [];
    setText("d-cycle", cycle.length ? cycle.join(" -> ") : "—");
}

function updateAuditLog(entries) {
    const container = document.getElementById("audit-log");
    if (!entries.length) {
        container.innerHTML = '<div class="empty-row">Waiting for events...</div>';
        return;
    }
    container.innerHTML = entries.slice().reverse().map(e => {
        const time = e.timestamp ? new Date(e.timestamp * 1000).toLocaleTimeString() : "";
        const details = e.details ? JSON.stringify(e.details) : "";
        return `
            <div class="log-entry">
                <span class="log-time">${time}</span>
                <span class="log-event">${esc(e.event || "")}</span>
                <span class="log-details">[PID:${e.pid || "—"}] ${esc(details)}</span>
            </div>
        `;
    }).join("");
}

// ── Test Panel ─────────────────────────────────────────────────────

function initTestPanel() {
    // Tab switching
    document.querySelectorAll(".test-tab").forEach(tab => {
        tab.addEventListener("click", () => {
            document.querySelectorAll(".test-tab").forEach(t => t.classList.remove("active"));
            document.querySelectorAll(".test-content").forEach(c => c.classList.remove("active"));
            tab.classList.add("active");
            document.getElementById(tab.dataset.tab).classList.add("active");
        });
    });

    // Register
    document.getElementById("form-register").addEventListener("submit", async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        await apiPost("/api/accounts/register", {
            vpa: fd.get("vpa"),
            holder_name: fd.get("holder_name"),
            balance: Number(fd.get("balance")),
            pin: fd.get("pin"),
        }, "result-register");
    });

    // Balance
    document.getElementById("form-balance").addEventListener("submit", async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const vpa = fd.get("vpa");
        const pin = fd.get("pin");
        await apiGet(`/api/accounts/balance?vpa=${encodeURIComponent(vpa)}`, "result-balance", { "X-UPI-PIN": pin });
    });

    // Pay
    document.getElementById("form-pay").addEventListener("submit", async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        await apiPost("/api/upi/pay", {
            sender_vpa: fd.get("sender_vpa"),
            receiver_vpa: fd.get("receiver_vpa"),
            amount: Number(fd.get("amount")),
            pin: fd.get("pin"),
        }, "result-pay");
    });

    // History
    document.getElementById("form-history").addEventListener("submit", async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const vpa = fd.get("vpa");
        await apiGet(`/api/transactions?vpa=${encodeURIComponent(vpa)}`, "result-history");
    });

    // Set PIN
    document.getElementById("form-pin").addEventListener("submit", async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        await apiPost("/api/accounts/set-pin", {
            vpa: fd.get("vpa"),
            old_pin: fd.get("old_pin"),
            new_pin: fd.get("new_pin"),
        }, "result-pin");
    });
}

async function apiPost(path, body, resultId) {
    const el = document.getElementById(resultId);
    el.className = "test-result visible";
    el.textContent = "Processing...";
    try {
        const res = await fetch(API + path, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
        });
        const data = await res.json();
        el.className = "test-result visible " + (res.ok ? "success" : "error");
        el.textContent = JSON.stringify(data, null, 2);
        fetchDashboard();
    } catch (err) {
        el.className = "test-result visible error";
        el.textContent = "Request failed: " + err.message;
    }
}

async function apiGet(path, resultId, headers = {}) {
    const el = document.getElementById(resultId);
    el.className = "test-result visible";
    el.textContent = "Loading...";
    try {
        const res = await fetch(API + path, { headers });
        const data = await res.json();
        el.className = "test-result visible " + (res.ok ? "success" : "error");
        el.textContent = JSON.stringify(data, null, 2);
    } catch (err) {
        el.className = "test-result visible error";
        el.textContent = "Request failed: " + err.message;
    }
}

// ── Helpers ────────────────────────────────────────────────────────

function setText(id, value) {
    const el = document.getElementById(id);
    if (el) el.textContent = String(value);
}

function esc(str) {
    const d = document.createElement("div");
    d.textContent = str || "";
    return d.innerHTML;
}

function formatUptime(seconds) {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    return h + "h " + m + "m";
}

// ── Deadlock Demo ─────────────────────────────────────────────────

function ragShow(...ids) {
    ids.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.setAttribute("opacity", "1");
    });
}

function ragHide(...ids) {
    ids.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.setAttribute("opacity", "0");
    });
}

function activateStep(id, cls = "") {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.add("active");
    if (cls) el.classList.add(cls);
}

function resetDemo() {
    ragHide("node-txna","lbl-txna","lbl-txna2","node-txnb","lbl-txnb","lbl-txnb2",
            "node-nihar","lbl-nihar","node-sumit","lbl-sumit",
            "edge-nihar-txna","edge-sumit-txnb","edge-txna-sumit","edge-txnb-nihar",
            "cycle-arc","rag-legend");
    ragShow("rag-idle");
    ["step-1","step-2","step-3","step-4","step-5","step-6"].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.className = "step";
    });
    const status = document.getElementById("deadlock-demo-status");
    status.className = "deadlock-status-box";
    status.textContent = 'Click "Simulate Deadlock" to begin.';
    document.getElementById("btn-resolve-deadlock").disabled = true;
    document.getElementById("btn-trigger-deadlock").disabled = false;
}

function runDeadlockAnimation() {
    ragHide("rag-idle");
    const delay = (ms) => new Promise(r => setTimeout(r, ms));
    (async () => {
        // Step 1 — TXN-A node + nihar account + holds edge
        await delay(300);
        ragShow("node-txna","lbl-txna","lbl-txna2","node-nihar","lbl-nihar","edge-nihar-txna","rag-legend");
        activateStep("step-1");

        // Step 2 — TXN-B node + sumit account + holds edge
        await delay(800);
        ragShow("node-txnb","lbl-txnb","lbl-txnb2","node-sumit","lbl-sumit","edge-sumit-txnb");
        activateStep("step-2");

        // Step 3 — TXN-A waits for sumit
        await delay(800);
        ragShow("edge-txna-sumit");
        activateStep("step-3");

        // Step 4 — TXN-B waits for nihar
        await delay(800);
        ragShow("edge-txnb-nihar");
        activateStep("step-4");

        // Step 5 — Cycle detected
        await delay(800);
        ragShow("cycle-arc");
        // Highlight cycle nodes red
        ["node-txna","node-txnb"].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.setAttribute("stroke", "#ef4444");
        });
        activateStep("step-5", "danger");
        const status = document.getElementById("deadlock-demo-status");
        status.className = "deadlock-status-box detected";
        status.textContent = "🔴 DEADLOCK DETECTED — Circular wait: TXN-A ⇄ TXN-B";
        document.getElementById("btn-resolve-deadlock").disabled = false;
    })();
}

function initDeadlockDemo() {
    document.getElementById("btn-trigger-deadlock").addEventListener("click", async () => {
        document.getElementById("btn-trigger-deadlock").disabled = true;
        const status = document.getElementById("deadlock-demo-status");
        status.textContent = "Injecting deadlock...";
        try {
            const res = await fetch("/api/trigger-deadlock");
            const data = await res.json();
            if (data.detected) {
                runDeadlockAnimation();
            } else {
                status.textContent = "Deadlock injected — waiting for detection...";
                runDeadlockAnimation();
            }
        } catch (e) {
            status.textContent = "Error: " + e.message;
            document.getElementById("btn-trigger-deadlock").disabled = false;
        }
    });

    document.getElementById("btn-resolve-deadlock").addEventListener("click", async () => {
        document.getElementById("btn-resolve-deadlock").disabled = true;
        const status = document.getElementById("deadlock-demo-status");
        status.textContent = "Resolving...";
        try {
            const res = await fetch("/api/resolve-deadlock");
            const data = await res.json();
            // Animate resolution — victim node fades
            const victimNode = data.victim === "TXN-DEMO-B" ? "node-txnb" : "node-txna";
            const victimLbl  = data.victim === "TXN-DEMO-B" ? "lbl-txnb"  : "lbl-txna";
            const victimLbl2 = data.victim === "TXN-DEMO-B" ? "lbl-txnb2" : "lbl-txna2";
            [victimNode, victimLbl, victimLbl2, "cycle-arc", "edge-txna-sumit", "edge-txnb-nihar"].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.setAttribute("opacity", "0.15");
            });
            ["node-txna","node-txnb"].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.setAttribute("stroke", "#22c55e");
            });
            activateStep("step-6", "success");
            status.className = "deadlock-status-box resolved";
            status.textContent = `✅ Resolved — ${data.victim} terminated (lowest amount = victim)`;
            setTimeout(resetDemo, 4000);
        } catch (e) {
            status.textContent = "Error: " + e.message;
        }
    });
}

// ── Init ───────────────────────────────────────────────────────────

document.addEventListener("DOMContentLoaded", () => {
    initTestPanel();
    initDeadlockDemo();
    fetchDashboard();
    pollInterval = setInterval(fetchDashboard, 2000);
});
