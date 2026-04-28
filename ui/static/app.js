/* ============================================================
   ShowGrid â€” Ticketing Platform Frontend
   OS Concepts: FCFS scheduling, mutex seat locking, semaphores
   ============================================================ */

// Unique session ID per browser tab (Reader-Writer: each tab = one user)
const SESSION_ID = 'sess-' + Math.random().toString(36).slice(2, 10) + '-' + Date.now();

const state = {
  dashboard: null,
  eventId: null,
  showId: null,
  selectedSeats: [],
  searchTerm: "",
  myBookings: [],
  osOpen: false,
  linkedVpa: null,
  linkedHolder: null,
  bankingApiAvailable: false,
  // seat_id -> { remaining, intervalId }
  seatLockTimers: {},
};

const MY_BOOKINGS_KEY = "tos_my_bookings";

const refs = {
  eventSearch:      document.querySelector("#event-search"),
  bannerCard:       document.querySelector("#banner-card"),
  eventBadge:       document.querySelector("#event-badge"),
  eventTitle:       document.querySelector("#event-title"),
  eventSubtitle:    document.querySelector("#event-subtitle"),
  eventAbout:       document.querySelector("#event-about"),
  eventFormat:      document.querySelector("#event-format"),
  eventLanguage:    document.querySelector("#event-language"),
  eventDuration:    document.querySelector("#event-duration"),
  eventVenue:       document.querySelector("#event-venue"),
  eventPoster:      document.querySelector("#event-poster"),
  posterTitle:      document.querySelector("#poster-title"),
  eventsGrid:       document.querySelector("#events-grid"),
  showtimeList:     document.querySelector("#showtime-list"),
  selectedShowTitle:document.querySelector("#selected-show-title"),
  selectedShowCopy: document.querySelector("#selected-show-copy"),
  seatStats:        document.querySelector("#seat-stats"),
  priceBands:       document.querySelector("#price-bands"),
  legend:           document.querySelector("#legend"),
  seatMap:          document.querySelector("#seat-map"),
  summaryEvent:     document.querySelector("#summary-event"),
  summaryShow:      document.querySelector("#summary-show"),
  summaryPosterMini:document.querySelector("#summary-poster-mini"),
  selectedSeats:    document.querySelector("#selected-seats"),
  seatCountBadge:   document.querySelector("#seat-count-badge"),
  summaryTotal:     document.querySelector("#summary-total"),
  bookingForm:      document.querySelector("#booking-form"),
  bookButton:       document.querySelector("#book-button"),
  formFeedback:     document.querySelector("#form-feedback"),
  recentBookings:   document.querySelector("#recent-bookings"),
  // OS panel
  osPanelToggle:    document.querySelector("#os-panel-toggle"),
  osPanelSection:   document.querySelector(".os-panel-section"),
  osScheduler:      document.querySelector("#os-scheduler"),
  osWorkers:        document.querySelector("#os-workers"),
  osLoad:           document.querySelector("#os-load"),
  // Modal
  myBookingsBtn:    document.querySelector("#my-bookings-btn"),
  bookingsModal:    document.querySelector("#bookings-modal"),
  modalCloseBtn:    document.querySelector("#modal-close-btn"),
  modalBookingsList:document.querySelector("#modal-bookings-list"),
  // Toast
  successToast:     document.querySelector("#success-toast"),
  toastMessage:     document.querySelector("#toast-message"),
  // UPI
  upiVpaInput:      document.querySelector("#upi-vpa-input"),
  upiLinkBtn:       document.querySelector("#upi-link-btn"),
  upiLinkFeedback:  document.querySelector("#upi-link-feedback"),
  upiStatusBadge:   document.querySelector("#upi-status-badge"),
  upiPinField:      document.querySelector("#upi-pin-field"),
  // Payment overlay
  paymentOverlay:   document.querySelector("#payment-overlay"),
  paymentStatusIcon:document.querySelector("#payment-status-icon"),
  paymentStatusTitle:document.querySelector("#payment-status-title"),
  paymentStatusSub: document.querySelector("#payment-status-sub"),
  paymentStatusDetails:document.querySelector("#payment-status-details"),
};

/* ============================================================
   UTILITIES
   ============================================================ */
const esc = (v) =>
  String(v).replaceAll("&","&amp;").replaceAll("<","&lt;")
           .replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");

function sortSeatIds(ids) {
  return [...ids].sort((a, b) => {
    const ra = a[0], rb = b[0];
    if (ra !== rb) return ra.localeCompare(rb);
    return Number(a.slice(1)) - Number(b.slice(1));
  });
}

function getSeatLookup() {
  const show = state.dashboard?.selected_show;
  const map = new Map();
  for (const row of (show?.rows || [])) {
    for (const seat of (row.seats || [])) map.set(seat.seat_id, seat);
  }
  return map;
}

function reconcileSelectedSeats() {
  const lookup = getSeatLookup();
  state.selectedSeats = state.selectedSeats.filter(id => {
    const seat = lookup.get(id);
    if (!seat) return false;
    // Keep if available, OR if this tab's lock timer is still active (handles brief status mismatch)
    return seat.status === "available" || state.seatLockTimers[id];
  });
}

function setFeedback(msg, tone = "") {
  refs.formFeedback.textContent = msg;
  refs.formFeedback.className = "form-feedback" + (tone ? ` is-${tone}` : "");
}

function showToast(msg) {
  refs.toastMessage.textContent = msg;
  refs.successToast.classList.remove("hidden");
  setTimeout(() => refs.successToast.classList.add("hidden"), 5000);
}

function loadStoredBookings() {
  try {
    return JSON.parse(sessionStorage.getItem(MY_BOOKINGS_KEY) || "[]");
  } catch {
    return [];
  }
}

function saveStoredBookings(bookings) {
  sessionStorage.setItem(MY_BOOKINGS_KEY, JSON.stringify(bookings));
}

function rememberBooking(order) {
  const bookings = loadStoredBookings();
  const nextBookings = [order, ...bookings.filter(item => item.order_id !== order.order_id)].slice(0, 12);
  state.myBookings = nextBookings;
  saveStoredBookings(nextBookings);
}

function syncStoredBookings() {
  const lru = state.dashboard?.lru_meta || { evicted_ids: [] };
  const evictedSet = new Set(lru.evicted_ids || []);
  const knownOrders = new Map(loadStoredBookings().map(order => [order.order_id, order]));
  const recentBookings = state.dashboard?.recent_bookings || [];
  for (const booking of recentBookings) {
    if (knownOrders.has(booking.order_id)) {
      knownOrders.set(booking.order_id, booking);
    }
  }
  // Remove evicted orders from My Bookings (LRU eviction)
  state.myBookings = [...knownOrders.values()]
    .filter(b => !evictedSet.has(b.order_id))
    .sort((a, b) => (b.created_at_value || 0) - (a.created_at_value || 0))
    .slice(0, 12);
  saveStoredBookings(state.myBookings);
}

state.myBookings = loadStoredBookings();

/* ============================================================
   RENDER: BANNER
   ============================================================ */
function renderBanner() {
  const ev = state.dashboard.selected_event;
  refs.bannerCard.className  = `banner-card ${esc(ev.theme)}`;
  refs.eventPoster.className = `poster-card ${esc(ev.theme)}`;
  refs.eventBadge.textContent    = ev.badge;
  refs.eventTitle.textContent    = ev.title;
  refs.eventSubtitle.textContent = ev.subtitle;
  refs.eventAbout.textContent    = ev.about;
  refs.eventFormat.textContent   = ev.format;
  refs.eventLanguage.textContent = ev.language;
  refs.eventDuration.textContent = ev.duration;
  refs.eventVenue.textContent    = ev.venue;
  refs.posterTitle.textContent   = ev.title;
}

/* ============================================================
   RENDER: EVENTS GRID
   ============================================================ */
function renderEvents() {
  const term = state.searchTerm.trim().toLowerCase();
  const events = (state.dashboard.events || []).filter(ev => {
    if (!term) return true;
    return [ev.title, ev.subtitle, ev.venue, ev.format, ev.language]
      .join(" ").toLowerCase().includes(term);
  });

  if (!events.length) {
    refs.eventsGrid.innerHTML = `<div class="empty-state">No events matched that search. Try another title, venue, or genre.</div>`;
    return;
  }

  refs.eventsGrid.innerHTML = events.map(ev => `
    <article class="event-card ${esc(ev.theme)} ${ev.selected ? "is-selected" : ""}" data-event-id="${esc(ev.event_id)}" role="button" tabindex="0" aria-label="Select ${esc(ev.title)}">
      <div class="poster-thumb">
        <span class="poster-thumb-badge">${esc(ev.badge)}</span>
        <strong class="poster-thumb-title">${esc(ev.title)}</strong>
      </div>
      <div class="event-body">
        <div>
          <h3 class="event-card-title">${esc(ev.title)}</h3>
          <p class="event-card-sub">${esc(ev.subtitle)}</p>
        </div>
        <div class="event-card-meta">
          <span class="event-card-chip">${esc(ev.format)}</span>
          <span class="event-card-chip">${esc(ev.language)}</span>
          <span class="event-card-chip">${esc(ev.venue)}</span>
        </div>
        <p class="event-card-price">${esc(ev.starting_price_label)}</p>
        <p class="event-card-sub">${esc(ev.available_label)}</p>
      </div>
    </article>
  `).join("");
}

/* ============================================================
   RENDER: SHOWTIMES
   ============================================================ */
function renderShowtimes() {
  const shows = state.dashboard.selected_event.shows || [];
  refs.showtimeList.innerHTML = shows.map(show => `
    <button type="button"
      class="show-chip ${show.selected ? "is-selected" : ""} ${show.sold_out ? "is-sold-out" : ""}"
      data-show-id="${esc(show.show_id)}"
      ${show.sold_out ? "disabled" : ""}
      aria-pressed="${show.selected}"
    >
      <div class="show-chip-time">${esc(show.label)}</div>
      <div class="show-chip-date">${esc(show.date_label)}</div>
      <div class="show-chip-venue">${esc(show.auditorium)}</div>
      <div class="show-chip-avail">${esc(show.available_label)}</div>
    </button>
  `).join("");
}

/* ============================================================
   RENDER: PRICE BANDS
   ============================================================ */
function renderPriceBands(show) {
  refs.priceBands.innerHTML = (show.price_bands || []).map(band => `
    <div class="price-band">
      <span class="price-band-zone">${esc(band.zone)}</span>
      <span class="price-band-price">${esc(band.price_label)}</span>
      <span class="price-band-avail">${esc(band.available_label)}</span>
    </div>
  `).join("");
}

/* ============================================================
   RENDER: LEGEND
   ============================================================ */
function renderLegend(show) {
  const items = [
    ...(show.legend || []),
    { status: "selected", label: "Your selection" },
  ];
  refs.legend.innerHTML = items.map(item => `
    <div class="legend-item">
      <span class="legend-swatch ${esc(item.status)}"></span>
      <span>${esc(item.label)}</span>
    </div>
  `).join("");
}

/* ============================================================
   RENDER: SEAT MAP
   ============================================================ */
function renderSeatMap(show) {
  refs.selectedShowTitle.textContent = `${show.label} — ${show.auditorium}`;
  refs.selectedShowCopy.textContent  = `${show.date_label} · ${show.experience}`;

  const { available, sold, processing } = show.stats;
  refs.seatStats.innerHTML = `
    <div class="seat-stats-main">${esc(String(available))} available</div>
    <div class="seat-stats-sub">${esc(String(sold))} sold · ${esc(String(processing))} being booked</div>
  `;

  // Build a map of locked seats from dashboard (status=="locked") or from active lock timers
  refs.seatMap.innerHTML = (show.rows || []).map(row => `
    <div class="seat-row">
      <div class="row-label">${esc(row.row_label)}</div>
      <div class="row-seats">
        ${row.seats.map(seat => {
          const isSel = state.selectedSeats.includes(seat.seat_id);
          const lockTimer = state.seatLockTimers[seat.seat_id];
          const isMyLock = isSel && lockTimer;
          // Seat is locked by another user if status is 'locked'
          const isLockedByOther = seat.status === 'locked';
          const disabled = seat.status !== 'available' && !isSel;
          let label = seat.label;
          let extraClass = '';
          if (isMyLock) {
            label = `${seat.label}<br><small>${lockTimer.remaining}s</small>`;
            extraClass = 'is-my-lock';
          } else if (isLockedByOther) {
            label = `${seat.label}<br><small>${seat.lock_remaining ?? ''}s</small>`;
            extraClass = 'is-locked';
          }
          return `<button
            type="button"
            class="seat-button ${esc(seat.status)} ${isSel ? 'is-selected' : ''} ${extraClass} ${seat.gap_after ? 'gap-after' : ''}"
            data-seat-id="${esc(seat.seat_id)}"
            ${disabled ? 'disabled' : ''}
            title="${esc(seat.seat_id)} · ${esc(seat.zone)} · Rs. ${esc(seat.price)}${isLockedByOther ? ` · Held for ${seat.lock_remaining ?? '?'}s` : ''}"
            aria-label="Seat ${esc(seat.seat_id)}, ${esc(seat.zone)}, Rs. ${esc(seat.price)}, ${esc(seat.status)}"
            aria-pressed="${isSel}"
          >${label}</button>`;
        }).join('')}
      </div>
    </div>
  `).join('');
}

/* ============================================================
   RENDER: SUMMARY
   ============================================================ */
function renderSummary() {
  const ev   = state.dashboard.selected_event;
  const show = state.dashboard.selected_show;
  const lookup = getSeatLookup();

  const details = state.selectedSeats
    .map(id => lookup.get(id)).filter(Boolean)
    .sort((a, b) => a.seat_id.localeCompare(b.seat_id));

  const total = details.reduce((s, seat) => s + seat.price, 0);

  refs.summaryEvent.textContent = ev.title;
  refs.summaryShow.textContent  = `${show.date_label} · ${show.label}`;
  refs.summaryTotal.textContent = `Rs. ${total.toLocaleString("en-IN")}`;
  refs.seatCountBadge.textContent = `${details.length} seat${details.length !== 1 ? "s" : ""}`;

  // Mini poster
  refs.summaryPosterMini.className = `summary-event-poster ${esc(ev.theme)}`;

  if (!details.length) {
    refs.selectedSeats.innerHTML = `
      <div class="empty-seat-prompt">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M20 9V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v2"/><path d="M2 11v5a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-5a2 2 0 0 0-4 0v1H6v-1a2 2 0 0 0-4 0z"/></svg>
        No seats selected yet
      </div>`;
    return;
  }

  refs.selectedSeats.innerHTML = details.map(seat => `
    <span class="selected-seat-pill">
      <strong>${esc(seat.seat_id)}</strong>
      <span>${esc(seat.zone)} · Rs. ${esc(seat.price)}</span>
      <button class="seat-pill-remove" data-remove-seat="${esc(seat.seat_id)}" title="Remove seat ${esc(seat.seat_id)}" aria-label="Remove seat ${esc(seat.seat_id)}">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M18 6 6 18M6 6l12 12"/></svg>
      </button>
    </span>
  `).join("");
}

/* ============================================================
   RENDER: RECENT BOOKINGS  (LRU Page Replacement)
   ============================================================ */
function renderRecentBookings() {
  const bookings = state.dashboard.recent_bookings || [];
  const lru = state.dashboard.lru_meta || { frames: 5, last_evicted: null, buffer: [] };

  // Build eviction notice
  const evictionHtml = lru.last_evicted
    ? `<div class="lru-eviction-notice">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>
        <span><strong>${esc(lru.last_evicted)}</strong> evicted (LRU frame reclaimed)</span>
       </div>`
    : '';

  // Frame slots
  const frameSlots = Array.from({ length: lru.frames }, (_, i) => {
    const b = bookings[i];
    return b
      ? `<span class="lru-frame lru-frame-used" title="Frame ${i + 1}: ${b.order_id}">${esc(b.order_id)}</span>`
      : `<span class="lru-frame lru-frame-empty" title="Frame ${i + 1}: empty">—</span>`;
  }).join('');

  const headerHtml = `
    <div class="lru-header">
      <div class="lru-header-left">
        <span class="lru-badge">LRU</span>
        <span class="lru-title">Recent Bookings &mdash; ${lru.frames} frames, LRU policy</span>
      </div>
      <div class="lru-frames-row">${frameSlots}</div>
    </div>
    ${evictionHtml}`;

  if (!bookings.length) {
    refs.recentBookings.innerHTML = headerHtml + `<div class="empty-state" style="margin-top:12px">New confirmations will appear here after the first booking.</div>`;
    return;
  }

  refs.recentBookings.innerHTML = headerHtml + bookings.map((b, idx) => `
    <article class="recent-card ${idx === 0 ? 'lru-mru' : ''}">
      <div class="recent-head">
        <div>
          <p class="recent-order-id">${esc(b.order_id)} ${idx === 0 ? '<span class="lru-tag">MRU</span>' : ''}</p>
          <h3 class="recent-event-title">${esc(b.event_title)}</h3>
        </div>
        <span class="status-pill ${esc(b.status_tone)}">${esc(b.status)}</span>
      </div>
      <p class="recent-meta">${esc(b.show_label)} &middot; ${esc(b.date_label)}</p>
      <p class="recent-meta">${esc(b.auditorium)}</p>
      <p class="recent-body"><strong>Seats:</strong> ${esc(b.seat_summary)}</p>
      <p class="recent-body"><strong>Total:</strong> ${esc(b.amount_label)}</p>
      <p class="recent-meta">${esc(b.customer_name)} &middot; ${esc(b.created_label)}</p>
    </article>
  `).join('');
}

/* ============================================================
   RENDER: OS METRICS
   ============================================================ */
function renderOSMetrics() {
  const meta = state.dashboard?.meta;
  if (!meta) return;
  if (refs.osWorkers) refs.osWorkers.textContent = meta.workers > 0 ? String(meta.workers) : "---";
  if (refs.osLoad)    refs.osLoad.textContent    = meta.load_sample > 0 ? `${meta.load_sample}ms` : "---";
  // Banking API status
  const bankApi = meta.banking_api;
  if (bankApi) {
    state.bankingApiAvailable = bankApi.available;
    if (bankApi.available && refs.upiPinField) {
      refs.upiPinField.style.display = state.linkedVpa ? "" : "none";
    }
  }
}

/* ============================================================
   RENDER: MY BOOKINGS MODAL
   ============================================================ */
function renderModalBookings() {
  const bookings = state.myBookings || [];
  if (!bookings.length) {
    refs.modalBookingsList.innerHTML = `<p class="modal-empty">No bookings yet. Book some seats to see them here!</p>`;
    return;
  }
  refs.modalBookingsList.innerHTML = bookings.map(b => `
    <div class="modal-booking-row">
      <div class="recent-head">
        <div>
          <p class="recent-order-id">${esc(b.order_id)}</p>
          <h3 class="recent-event-title">${esc(b.event_title)}</h3>
        </div>
        <span class="status-pill ${esc(b.status_tone)}">${esc(b.status)}</span>
      </div>
      <p class="recent-meta">${esc(b.show_label)} Â· ${esc(b.date_label)} Â· ${esc(b.auditorium)}</p>
      <p class="recent-body"><strong>Seats:</strong> ${esc(b.seat_summary)} &nbsp;|&nbsp; <strong>Total:</strong> ${esc(b.amount_label)}</p>
      <p class="recent-meta">Booked by ${esc(b.customer_name)} Â· ${esc(b.created_label)}</p>
    </div>
  `).join("");
}

/* ============================================================
   MASTER RENDER
   ============================================================ */
function render() {
  if (!state.dashboard) return;
  renderBanner();
  renderEvents();
  renderShowtimes();
  renderPriceBands(state.dashboard.selected_show);
  renderLegend(state.dashboard.selected_show);
  renderSeatMap(state.dashboard.selected_show);
  renderSummary();
  renderRecentBookings();
  renderOSMetrics();
}

/* ============================================================
   DATA LOADING
   ============================================================ */
async function loadDashboard(silent = false) {
  const params = new URLSearchParams();
  if (state.eventId) params.set("event", state.eventId);
  if (state.showId)  params.set("show", state.showId);
  params.set("session", SESSION_ID);

  try {
    const res = await fetch(`/api/dashboard${params.toString() ? `?${params}` : ""}`, {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) throw new Error("Unable to load ticketing data right now.");

    state.dashboard = await res.json();
    state.eventId   = state.dashboard.selected_event.event_id;
    state.showId    = state.dashboard.selected_show.show_id;
    syncStoredBookings();
    reconcileSelectedSeats();
    render();
  } catch (err) {
    if (!silent) setFeedback(err.message || "Unable to load the booking page.", "error");
  }
}

/* ============================================================
   SEAT LOCK TIMERS
   ============================================================ */
function startLockTimer(seatId, seconds) {
  clearLockTimer(seatId);
  const expiresAt = Date.now() + seconds * 1000;
  state.seatLockTimers[seatId] = { remaining: seconds, expiresAt };
  state.seatLockTimers[seatId].intervalId = setInterval(() => {
    const remaining = Math.ceil((expiresAt - Date.now()) / 1000);
    if (remaining <= 0) {
      clearLockTimer(seatId);
      state.selectedSeats = state.selectedSeats.filter(id => id !== seatId);
    } else {
      state.seatLockTimers[seatId].remaining = remaining;
    }
    if (state.dashboard) renderSeatMap(state.dashboard.selected_show);
  }, 1000);
}

function clearLockTimer(seatId) {
  if (state.seatLockTimers[seatId]) {
    clearInterval(state.seatLockTimers[seatId].intervalId);
    delete state.seatLockTimers[seatId];
  }
}

/* ============================================================
   SEAT TOGGLE
   ============================================================ */
async function toggleSeat(seatId) {
  if (state.selectedSeats.includes(seatId)) {
    // Deselect: release the lock
    state.selectedSeats = state.selectedSeats.filter(id => id !== seatId);
    clearLockTimer(seatId);
    fetch('/api/seat-lock', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seat_id: seatId, session_id: SESSION_ID }),
    }).catch(() => {});
    renderSummary();
    renderSeatMap(state.dashboard.selected_show);
    return;
  }

  if (state.selectedSeats.length >= 8) {
    setFeedback("You can select up to 8 seats per booking.", "error");
    setTimeout(() => setFeedback(""), 3000);
    return;
  }

  // Try to acquire writer lock on this seat
  try {
    const res = await fetch('/api/seat-lock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seat_id: seatId, session_id: SESSION_ID }),
    });
    const data = await res.json();
    if (data.granted) {
      state.selectedSeats = sortSeatIds([...state.selectedSeats, seatId]);
      startLockTimer(seatId, data.remaining_seconds);
      showRwPopup();
      renderSummary();
      renderSeatMap(state.dashboard.selected_show);
    } else {
      // Another user holds the lock — show countdown on that seat
      setFeedback(`Seat ${seatId} is being held by another user (${data.remaining_seconds}s remaining).`, "error");
      setTimeout(() => setFeedback(""), 4000);
      renderSeatMap(state.dashboard.selected_show);
    }
  } catch {
    // Fallback: allow selection without lock if server unreachable
    state.selectedSeats = sortSeatIds([...state.selectedSeats, seatId]);
    renderSummary();
    renderSeatMap(state.dashboard.selected_show);
  }
}

/* ============================================================
   BOOKING SUBMISSION
   ============================================================ */
async function submitBooking(event) {
  event.preventDefault();
  if (!state.selectedSeats.length) {
    setFeedback("Select one or more seats before continuing.", "error");
    return;
  }

  refs.bookButton.disabled = true;
  refs.bookButton.querySelector(".btn-text").textContent = "Processing Payment...";
  setFeedback("Authorizing payment and holding seat locks...");

  // Show payment status overlay
  showPaymentOverlay("processing");

  const fd = new FormData(refs.bookingForm);
  const payload = {
    customer_name: fd.get("customer_name"),
    email:         fd.get("email"),
    event_id:      state.eventId,
    show_id:       state.showId,
    seat_ids:      state.selectedSeats,
    upi_pin:       fd.get("upi_pin") || "",
  };

  try {
    const res = await fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || data.message || "Booking could not be completed.");

    if ((data.order?.confirmed_seats || []).length > 0) {
      rememberBooking(data.order);
    }

    showPaymentOverlay("success", data.message);
    setFeedback(data.message, "success");
    showToast(data.message);
    await loadDashboard();
    // Show LRU popup only if an eviction just happened
    const lru = state.dashboard?.lru_meta;
    if (lru && lru.last_evicted) showLruPopup(data.order);
    state.selectedSeats = [];
    refs.bookingForm.reset();
  } catch (err) {
    showPaymentOverlay("failed", err.message);
    setFeedback(err.message || "Booking could not be completed.", "error");
  } finally {
    refs.bookButton.disabled = false;
    refs.bookButton.querySelector(".btn-text").textContent = "Confirm Booking";
    // Auto-hide overlay after delay
    setTimeout(() => hidePaymentOverlay(), 3000);
  }
}

/* ============================================================
   UPI PAYMENT OVERLAY
   ============================================================ */
function showPaymentOverlay(status, message) {
  if (!refs.paymentOverlay) return;
  refs.paymentOverlay.classList.remove("hidden");

  if (status === "processing") {
    refs.paymentStatusIcon.className = "payment-status-icon";
    refs.paymentStatusIcon.innerHTML = `
      <svg class="payment-spinner" width="48" height="48" viewBox="0 0 48 48" fill="none">
        <circle cx="24" cy="24" r="20" stroke="rgba(0,0,0,0.08)" stroke-width="4"/>
        <path d="M24 4a20 20 0 0 1 20 20" stroke="var(--brand)" stroke-width="4" stroke-linecap="round">
          <animateTransform attributeName="transform" type="rotate" from="0 24 24" to="360 24 24" dur="0.8s" repeatCount="indefinite"/>
        </path>
      </svg>`;
    refs.paymentStatusTitle.textContent = "Processing Payment";
    refs.paymentStatusSub.textContent = "Authorizing UPI transaction...";
    refs.paymentStatusDetails.textContent = "";
  } else if (status === "success") {
    refs.paymentStatusIcon.className = "payment-status-icon success";
    refs.paymentStatusIcon.innerHTML = `
      <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="var(--success)" stroke-width="2.5">
        <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>
      </svg>`;
    refs.paymentStatusTitle.textContent = "Payment Successful";
    refs.paymentStatusSub.textContent = message || "Transaction completed";
    refs.paymentStatusDetails.textContent = "";
  } else if (status === "failed") {
    refs.paymentStatusIcon.className = "payment-status-icon failed";
    refs.paymentStatusIcon.innerHTML = `
      <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="var(--brand)" stroke-width="2.5">
        <circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>
      </svg>`;
    refs.paymentStatusTitle.textContent = "Payment Failed";
    refs.paymentStatusSub.textContent = message || "Transaction could not be completed";
    refs.paymentStatusDetails.textContent = "";
  }
}

function hidePaymentOverlay() {
  if (refs.paymentOverlay) refs.paymentOverlay.classList.add("hidden");
}
/* ============================================================
   EVENT LISTENERS
   ============================================================ */

// Event card click + keyboard
refs.eventsGrid.addEventListener("click", async (e) => {
  const card = e.target.closest("[data-event-id]");
  if (!card) return;
  state.eventId = card.dataset.eventId;
  state.showId  = null;
  state.selectedSeats = [];
  await loadDashboard();
  document.querySelector(".booking-shell").scrollIntoView({ behavior: "smooth" });
});

refs.eventsGrid.addEventListener("keydown", async (e) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  const card = e.target.closest("[data-event-id]");
  if (!card) return;
  e.preventDefault();
  state.eventId = card.dataset.eventId;
  state.showId  = null;
  state.selectedSeats = [];
  await loadDashboard();
});

// Showtime click
refs.showtimeList.addEventListener("click", async (e) => {
  const chip = e.target.closest("[data-show-id]");
  if (!chip) return;
  state.showId = chip.dataset.showId;
  state.selectedSeats = [];
  await loadDashboard();
});

// Seat click
refs.seatMap.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-seat-id]");
  if (!btn) return;
  toggleSeat(btn.dataset.seatId);
});

// Remove seat pill
refs.selectedSeats.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-remove-seat]");
  if (!btn) return;
  toggleSeat(btn.dataset.removeSeat);
});

// Search
refs.eventSearch.addEventListener("input", (e) => {
  state.searchTerm = e.target.value || "";
  renderEvents();
});

// Form submit
refs.bookingForm.addEventListener("submit", submitBooking);

// OS panel toggle
refs.osPanelToggle.addEventListener("click", () => {
  state.osOpen = !state.osOpen;
  refs.osPanelSection.classList.toggle("is-open", state.osOpen);
});

// My Bookings modal
refs.myBookingsBtn.addEventListener("click", () => {
  renderModalBookings();
  refs.bookingsModal.classList.remove("hidden");
});

refs.modalCloseBtn.addEventListener("click", () => {
  refs.bookingsModal.classList.add("hidden");
});

refs.bookingsModal.addEventListener("click", (e) => {
  if (e.target === refs.bookingsModal) refs.bookingsModal.classList.add("hidden");
});

// UPI VPA linking
if (refs.upiLinkBtn) {
  refs.upiLinkBtn.addEventListener("click", async () => {
    const vpa = refs.upiVpaInput.value.trim();
    const emailInput = refs.bookingForm.querySelector("[name=email]");
    const email = emailInput ? emailInput.value.trim() : "";
    if (!vpa) {
      refs.upiLinkFeedback.textContent = "Enter a VPA (e.g. nihar@tospay)";
      refs.upiLinkFeedback.className = "upi-link-feedback is-error";
      return;
    }
    if (!email || !email.includes("@")) {
      refs.upiLinkFeedback.textContent = "Enter your email first, then link VPA";
      refs.upiLinkFeedback.className = "upi-link-feedback is-error";
      return;
    }
    refs.upiLinkBtn.disabled = true;
    refs.upiLinkFeedback.textContent = "Verifying...";
    refs.upiLinkFeedback.className = "upi-link-feedback";
    try {
      const res = await fetch("/api/link-payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, vpa }),
      });
      const data = await res.json();
      if (data.linked) {
        state.linkedVpa = data.vpa;
        state.linkedHolder = data.holder_name;
        refs.upiLinkFeedback.textContent = `Linked: ${data.holder_name} (${data.vpa})`;
        refs.upiLinkFeedback.className = "upi-link-feedback is-success";
        refs.upiStatusBadge.textContent = data.vpa;
        if (refs.upiPinField) refs.upiPinField.style.display = "";
      } else {
        refs.upiLinkFeedback.textContent = data.error || "VPA not found";
        refs.upiLinkFeedback.className = "upi-link-feedback is-error";
        state.linkedVpa = null;
        if (refs.upiPinField) refs.upiPinField.style.display = "none";
      }
    } catch (err) {
      refs.upiLinkFeedback.textContent = "Banking API unavailable";
      refs.upiLinkFeedback.className = "upi-link-feedback is-error";
    } finally {
      refs.upiLinkBtn.disabled = false;
    }
  });
}

// Payment overlay click to dismiss
if (refs.paymentOverlay) {
  refs.paymentOverlay.addEventListener("click", (e) => {
    if (e.target === refs.paymentOverlay) hidePaymentOverlay();
  });
}

// Filter chips (client-side only)
document.querySelector(".filter-row")?.addEventListener("click", (e) => {
  const chip = e.target.closest("[data-filter]");
  if (!chip) return;
  document.querySelectorAll(".filter-chip").forEach(c => c.classList.remove("active"));
  chip.classList.add("active");
  const filter = chip.dataset.filter;
  const filterMap = { concert: "concert", comedy: "comedy", theatre: "theatre" };
  if (filter === "all") {
    state.searchTerm = "";
  } else {
    state.searchTerm = filterMap[filter] || "";
  }
  refs.eventSearch.value = state.searchTerm;
  renderEvents();
});

/* ============================================================
   PRODUCER-CONSUMER BUFFER
   ============================================================ */
async function pollNotifBuffer() {
  try {
    const res = await fetch('/api/notif-buffer', { headers: { Accept: 'application/json' } });
    if (!res.ok) return;
    const d = await res.json();
    renderPCBuffer(d);
  } catch {}
}

function renderPCBuffer(d) {
  // Buffer slots
  const slotsEl = document.getElementById('pc-buffer-slots');
  if (!slotsEl) return;
  slotsEl.innerHTML = Array.from({ length: d.buffer_size }, (_, i) => {
    const item = d.buffer[i];
    return item
      ? `<div class="pc-slot filled" title="${esc(item.order_id)}">
           <span class="pc-slot-id">${esc(item.order_id)}</span>
           <span class="pc-slot-sub">${esc(item.seat_summary)}</span>
         </div>`
      : `<div class="pc-slot empty"><span class="pc-slot-empty-label">empty</span></div>`;
  }).join('');

  // Producer status
  const prodEl  = document.getElementById('pc-producer-status');
  const prodBox = document.getElementById('pc-producer');
  prodBox.classList.remove('blocked', 'active');
  if (d.producer_state === 'blocked') {
    prodEl.textContent = 'BLOCKED — buffer full';
    prodBox.classList.add('blocked');
  } else if (d.producer_state === 'producing') {
    prodEl.textContent = 'Producing…';
    prodBox.classList.add('active');
  } else {
    prodEl.textContent = 'Idle';
  }

  // Consumer status
  const consEl  = document.getElementById('pc-consumer-status');
  const consBox = document.getElementById('pc-consumer');
  if (d.consumer_state === 'consuming') {
    consEl.textContent = `Processing ${d.consumer_item || ''}…`;
    consBox.classList.add('active');
  } else {
    consEl.textContent = 'Idle';
    consBox.classList.remove('active');
  }

  // Semaphore values
  const emptyEl = document.getElementById('pc-sem-empty');
  const fullEl  = document.getElementById('pc-sem-full');
  if (emptyEl) emptyEl.textContent = d.empty_slots;
  if (fullEl)  fullEl.textContent  = d.full_slots;

  // Consumed list
  const consumedEl = document.getElementById('pc-consumed');
  if (consumedEl && d.consumed.length) {
    consumedEl.innerHTML = '<p class="pc-consumed-label">Recently consumed:</p>' +
      d.consumed.slice().reverse().map(c =>
        `<span class="pc-consumed-pill">${esc(c.order_id)} — ${esc(c.seat_summary)}</span>`
      ).join('');
  }
}

/* ============================================================
   INIT
   ============================================================ */
loadDashboard().catch(err => {
  setFeedback(err.message || "Unable to load the booking page.", "error");
});

// Show Reader-Writer popup on first seat click
let rwPopupShown = false;
const rwPopup = document.getElementById('rw-popup');
const rwSessionDisplay = document.getElementById('rw-session-display');
if (rwSessionDisplay) rwSessionDisplay.textContent = 'Session: ' + SESSION_ID;
document.getElementById('rw-popup-close').addEventListener('click', () => {
  rwPopup.classList.add('hidden');
});

function showRwPopup() {
  if (rwPopupShown) return;
  rwPopupShown = true;
  rwPopup.classList.remove('hidden');
  setTimeout(() => rwPopup.classList.add('hidden'), 12000);
}

// LRU popup — shown on booking confirmation
const lruPopup = document.getElementById('lru-popup');
document.getElementById('lru-popup-close').addEventListener('click', () => lruPopup.classList.add('hidden'));

function showLruPopup(order) {
  const lru = state.dashboard?.lru_meta || { frames: 5, last_evicted: null, buffer: [] };
  const newId = order?.order_id || '';
  const evicted = lru.last_evicted;

  document.getElementById('lru-new-order').textContent = newId;
  const evictedEl = document.getElementById('lru-evicted-order');
  const evictedRow = document.getElementById('lru-evicted-row');
  if (evicted) {
    evictedEl.textContent = evicted;
    evictedRow.style.display = '';
  } else {
    evictedRow.style.display = 'none';
  }

  // Render frame slots
  const buffer = lru.buffer.slice().reverse(); // MRU first
  document.getElementById('lru-popup-frames').innerHTML = Array.from({ length: lru.frames }, (_, i) => {
    const oid = buffer[i];
    const isMru = i === 0 && oid;
    const isNew = oid === newId;
    return `<div class="lru-pframe ${oid ? 'used' : 'empty'} ${isMru ? 'mru' : ''} ${isNew ? 'new' : ''}"
      title="Frame ${i + 1}">
      <span class="lru-pframe-num">F${i + 1}</span>
      <span class="lru-pframe-val">${oid || '—'}</span>
      ${isMru ? '<span class="lru-ptag">MRU</span>' : ''}
      ${isNew ? '<span class="lru-ptag new">NEW</span>' : ''}
    </div>`;
  }).join('');

  lruPopup.classList.remove('hidden');
  setTimeout(() => lruPopup.classList.add('hidden'), 14000);
}

// Live polling every 5 seconds (simulates real-time seat sync via kernel pulse loop)
setInterval(() => {
  loadDashboard(true).catch(() => {});
}, 5000);

// Poll notification buffer every second for live producer-consumer state
pollNotifBuffer();
setInterval(pollNotifBuffer, 1000);
