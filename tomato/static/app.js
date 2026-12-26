"use strict";

const $ = id => document.getElementById(id);
const storageKey = "tomato-dispatch-studio-v2";
const authStorageKey = "tomato-auth-v1";
const steps = ["PLACED", "ACCEPTED", "READY", "PICKED_UP", "DELIVERED"];
const DEFAULT_NEAR = {lat: 12.9716, lng: 77.5946};
const DEFAULT_DEST = {lat: 12.9780, lng: 77.6000};
const blank = () => ({riders: [], restaurants: [], customers: [], orders: [], active: ""});

let state = blank();
try {
  const saved = JSON.parse(sessionStorage.getItem(storageKey) || sessionStorage.getItem("tomato-dispatch-studio-v1") || "null");
  if (saved && Array.isArray(saved.riders) && Array.isArray(saved.orders)) state = {...state, ...saved};
} catch (_) {}

let authSession = null;
try {
  const savedAuth = JSON.parse(sessionStorage.getItem(authStorageKey) || "null");
  if (savedAuth && typeof savedAuth.token === "string" && savedAuth.user && savedAuth.user.actor_id) authSession = savedAuth;
} catch (_) {}

let trackingController = null;
let trackingData = null;
let eventFeed = [];
let pingTimer = null;
let offersBusy = false;
let offerCounts = new Map();
let selectedRider = "";
let pingFailures = 0;
let activeTab = "tracker";
let demoController = null;
let demoRunning = false;

function save() {
  try { sessionStorage.setItem(storageKey, JSON.stringify(state)); } catch (_) {}
}
function node(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}
function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(svg.namespaceURI, "use");
  use.setAttribute("href", "#i-" + name);
  svg.append(use);
  return svg;
}
const short = id => id ? id.slice(0, 8) : "—";
const label = value => (value || "").toLowerCase().replaceAll("_", " ").replace(/^./, c => c.toUpperCase());
const fmtMoney = minor => "₹" + (Number(minor || 0) / 100).toFixed(2);
const active = () => state.orders.find(o => o.id === state.active);
const actor = (role, id) => state[role].find(a => a.id === id);

function toast(message, kind = "info") {
  const type = kind === true ? "error" : kind === false ? "info" : kind;
  const iconName = type === "success" ? "check" : type === "error" ? "alert" : "info";
  const el = node("div", "toast " + type);
  el.setAttribute("role", type === "error" ? "alert" : "status");
  el.append(icon(iconName), node("span", "", message));
  const stack = $("toast-stack");
  stack.append(el);
  while (stack.children.length > 3) stack.firstElementChild.remove();
  setTimeout(() => el.remove(), type === "error" ? 4800 : 3600);
}
function report(err) {
  if (err && err.name !== "AbortError") toast(err.message || "Request failed", "error");
}
async function withBusy(btn, fn) {
  if (!btn) return fn();
  const prevDisabled = btn.disabled;
  btn.disabled = true;
  btn.classList.add("loading");
  btn.setAttribute("aria-busy", "true");
  try {
    return await fn();
  } finally {
    btn.classList.remove("loading");
    btn.removeAttribute("aria-busy");
    btn.disabled = prevDisabled;
  }
}
function button(text, fn, style = "secondary", iconName = "") {
  const el = node("button", "btn " + style);
  el.type = "button";
  if (iconName) el.append(icon(iconName));
  el.append(node("span", "", text));
  el.addEventListener("click", async () => {
    try { await withBusy(el, fn); } catch (err) { report(err); }
  });
  return el;
}

async function api(path, {method = "GET", body, token, headers = {}, signal} = {}) {
  const h = {...headers};
  if (token) h.Authorization = "Bearer " + token;
  if (body !== undefined) h["Content-Type"] = "application/json";
  const res = await fetch(path, {method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), signal});
  const text = await res.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch (_) {}
  }
  if (!res.ok) {
    if (res.status === 401 && authSession && token && token === authSession.token) {
      clearAuth(false);
    }
    const err = new Error((data && data.error && data.error.message) || "Request failed (" + res.status + ")");
    err.status = res.status;
    throw err;
  }
  if (data === null) throw new Error("Unexpected non-JSON response (" + res.status + ")");
  return data;
}

/* Deterministic coordinate helper matching backend /api/eval/actors spread */
function actorSpawnCoords(near, index) {
  const lat = Math.max(-90, Math.min(90, near.lat + (index % 11 - 5) * 0.0001));
  const lng = ((near.lng + (Math.floor(index / 11) % 11 - 5) * 0.0001 + 180) % 360) - 180;
  return {lat, lng};
}
function haversineMeters(a, b) {
  const rad = x => x * Math.PI / 180;
  const p = rad(a.lat), q = rad(b.lat);
  const h = Math.sin((q - p) / 2) ** 2 + Math.cos(p) * Math.cos(q) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}
function formatDistance(meters) {
  if (!Number.isFinite(meters)) return "Route ready";
  return meters >= 1000 ? (meters / 1000).toFixed(2) + " km away" : Math.round(meters) + " m away";
}

/* Tabs */
function switchTab(name) {
  activeTab = name;
  document.querySelectorAll(".tab-btn").forEach(btn => {
    const on = btn.dataset.tab === name;
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-selected", String(on));
  });
  ["tracker", "order", "rider"].forEach(t => {
    const panel = $("panel-" + t);
    const on = t === name;
    panel.hidden = !on;
    panel.classList.toggle("active", on);
  });
}
document.querySelectorAll(".tab-btn").forEach(btn => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  btn.addEventListener("keydown", e => {
    const tabs = [...document.querySelectorAll(".tab-btn")];
    const i = tabs.indexOf(btn);
    if (e.key === "ArrowRight") { tabs[(i + 1) % tabs.length].focus(); tabs[(i + 1) % tabs.length].click(); }
    if (e.key === "ArrowLeft") { tabs[(i - 1 + tabs.length) % tabs.length].focus(); tabs[(i - 1 + tabs.length) % tabs.length].click(); }
  });
});

/* Health check */
async function health() {
  try {
    const res = await fetch("/health", {cache: "no-store"});
    const text = await res.text();
    const data = text ? JSON.parse(text) : {};
    const ok = res.ok && data.ok;
    $("health").classList.toggle("offline", !ok);
    $("health-text").textContent = ok ? "Live" : "Offline";
  } catch (_) {
    $("health").classList.add("offline");
    $("health-text").textContent = "Offline";
  }
}

/* Actors */
function fillSelect(id, items, prefix, selected, placeholder) {
  const select = $(id);
  select.replaceChildren();
  if (!items.length) {
    const opt = node("option", "", placeholder);
    opt.value = "";
    select.append(opt);
  }
  items.forEach((item, i) => {
    const opt = node("option", "", prefix + " " + (i + 1) + " · " + short(item.id) +
      (id === "rider" && offerCounts.get(item.id) ? " · " + offerCounts.get(item.id) + " offer" + (offerCounts.get(item.id) > 1 ? "s" : "") : ""));
    opt.value = item.id;
    select.append(opt);
  });
  if (items.some(i => i.id === selected)) select.value = selected;
}
function renderActors() {
  const customer = $("customer").value || state.customers.at(-1)?.id;
  const restaurant = $("restaurant").value || state.restaurants.at(-1)?.id;
  fillSelect("customer", state.customers, "Customer", customer, "Spawn actors first");
  fillSelect("restaurant", state.restaurants, "Restaurant", restaurant, "Spawn actors first");
  fillSelect("rider", state.riders, "Rider", selectedRider || state.riders.at(-1)?.id, "Spawn actors first");
  selectedRider = $("rider").value;
  const ready = !!(state.customers.length && state.restaurants.length && state.riders.length);
  $("actor-summary").textContent = ready
    ? state.customers.length + " customer(s) · " + state.restaurants.length + " restaurant(s) · " + state.riders.length + " rider(s) ready in this session."
    : "Spawn test customers, a restaurant, and riders — or launch the automated happy-path demo.";
  $("place").disabled = !ready;
  $("ping").disabled = $("auto-ping").disabled = !state.riders.length;
  $("reset").hidden = !ready;
}
async function spawnActors(near = DEFAULT_NEAR) {
  const data = await api("/api/eval/actors", {
    method: "POST",
    body: {riders: 3, restaurants: 1, customers: 1, near, rider_capacity: 2},
  });
  ["riders", "restaurants", "customers"].forEach(role => {
    data[role].forEach((item, i) => {
      state[role].push({...item, coords: actorSpawnCoords(near, i)});
    });
  });
  selectedRider = data.riders[0].id;
  save();
  renderActors();
  $("customer").value = data.customers[0].id;
  $("restaurant").value = data.restaurants[0].id;
  $("rider-lat").value = String(data.riders[0].coords.lat.toFixed(4));
  $("rider-lng").value = String(data.riders[0].coords.lng.toFixed(4));
  await refreshOffers();
  return data;
}
async function handleSpawnClick(triggerBtn) {
  try {
    await withBusy(triggerBtn, async () => {
      await spawnActors(DEFAULT_NEAR);
      toast("Sandbox actors spawned and online.", "success");
    });
  } catch (err) {
    report(err);
  }
}
$("spawn").addEventListener("click", () => handleSpawnClick($("spawn")));
$("hero-spawn").addEventListener("click", () => handleSpawnClick($("hero-spawn")));
$("reset").addEventListener("click", () => {
  if (!confirm("Clear this browser's sandbox session? Server-side orders will remain.")) return;
  cancelDemo();
  stopTracking();
  state = blank();
  selectedRider = "";
  offerCounts.clear();
  eventFeed = [];
  $("auto-ping").checked = false;
  updateAutoPing();
  save();
  renderActors();
  renderOrders();
  renderOffers([]);
  toast("Browser session cleared.", "info");
});

/* KPIs */
function renderKPIs() {
  const o = active();
  $("kpi-orders").textContent = String(state.orders.length);
  $("tab-badge-tracker").textContent = String(state.orders.length);
  $("kpi-status").textContent = o ? label(o.status) : "—";
  const eta = trackingData && trackingData.eta_seconds;
  $("kpi-eta").textContent = !o ? "—"
    : o.status === "DELIVERED" ? "Delivered"
    : o.status === "CANCELLED" ? "Cancelled"
    : typeof eta === "number" ? Math.max(1, Math.ceil(eta / 60)) + " min"
    : "Pending";
  let totalOffers = 0;
  for (const v of offerCounts.values()) totalOffers += v;
  $("kpi-offers").textContent = String(totalOffers);
  $("tab-badge-offers").textContent = String(totalOffers);
  const chip = $("chat-order-chip");
  if (o) { chip.textContent = "#" + short(o.id); chip.hidden = false; }
  else { chip.hidden = true; }
}

/* Inline SVG Mini-Map */
function getOrderCoords(o) {
  const rest = o.restaurant_location || actor("restaurants", o.restaurant_id)?.coords || actorSpawnCoords(DEFAULT_NEAR, 0);
  const dest = o.delivery_location || DEFAULT_DEST;
  const riderLoc = trackingData && trackingData.location
    ? {lat: Number(trackingData.location.lat), lng: Number(trackingData.location.lng)}
    : null;
  return {rest, dest, riderLoc};
}
function projectMapPoints(rest, dest, riderLoc) {
  const pts = [rest, dest];
  if (riderLoc) pts.push(riderLoc);
  let minLat = Math.min(...pts.map(p => p.lat));
  let maxLat = Math.max(...pts.map(p => p.lat));
  let minLng = Math.min(...pts.map(p => p.lng));
  let maxLng = Math.max(...pts.map(p => p.lng));
  const spanLat = Math.max(0.0028, maxLat - minLat);
  const spanLng = Math.max(0.0036, maxLng - minLng);
  const cLat = (minLat + maxLat) / 2;
  const cLng = (minLng + maxLng) / 2;
  minLat = cLat - spanLat * 0.68;
  maxLat = cLat + spanLat * 0.68;
  minLng = cLng - spanLng * 0.68;
  maxLng = cLng + spanLng * 0.68;
  const padX = 76, padY = 58, W = 560, H = 280;
  const proj = p => ({
    x: padX + ((p.lng - minLng) / (maxLng - minLng)) * (W - padX * 2),
    y: H - padY - ((p.lat - minLat) / (maxLat - minLat)) * (H - padY * 2),
  });
  return {restPt: proj(rest), destPt: proj(dest), riderPt: riderLoc ? proj(riderLoc) : null};
}
function renderMap(o) {
  const {rest, dest, riderLoc} = getOrderCoords(o);
  const {restPt, destPt, riderPt} = projectMapPoints(rest, dest, riderLoc);
  const rGroup = $("map-restaurant");
  const cGroup = $("map-customer");
  const mRider = $("map-rider");
  const routeBg = $("map-route-bg");
  const route = $("map-route");
  const routeActive = $("map-route-active");

  rGroup.setAttribute("transform", `translate(${restPt.x.toFixed(1)} ${restPt.y.toFixed(1)})`);
  cGroup.setAttribute("transform", `translate(${destPt.x.toFixed(1)} ${destPt.y.toFixed(1)})`);
  [routeBg, route].forEach(line => {
    line.setAttribute("x1", restPt.x.toFixed(1));
    line.setAttribute("y1", restPt.y.toFixed(1));
    line.setAttribute("x2", destPt.x.toFixed(1));
    line.setAttribute("y2", destPt.y.toFixed(1));
  });

  if (riderPt && o.status !== "CANCELLED") {
    const pos = o.status === "DELIVERED" ? destPt : riderPt;
    mRider.setAttribute("transform", `translate(${pos.x.toFixed(1)} ${pos.y.toFixed(1)})`);
    mRider.setAttribute("opacity", "1");
    if (o.status === "PICKED_UP" || o.status === "DELIVERED") {
      routeActive.setAttribute("x1", restPt.x.toFixed(1));
      routeActive.setAttribute("y1", restPt.y.toFixed(1));
      routeActive.setAttribute("x2", pos.x.toFixed(1));
      routeActive.setAttribute("y2", pos.y.toFixed(1));
      routeActive.setAttribute("opacity", "1");
    } else {
      routeActive.setAttribute("opacity", "0");
    }
  } else {
    mRider.setAttribute("opacity", "0");
    routeActive.setAttribute("opacity", "0");
  }

  const seconds = trackingData && trackingData.eta_seconds;
  const etaText = o.status === "DELIVERED" ? "Delivered"
    : o.status === "CANCELLED" ? "Cancelled"
    : typeof seconds === "number" ? Math.max(1, Math.ceil(seconds / 60)) + " min"
    : "ETA pending";
  $("map-eta-text").textContent = etaText;

  let statusText = "Order placed";
  if (o.status === "PLACED" && !o.paid) statusText = "Awaiting payment";
  else if (o.status === "PLACED") statusText = "Waiting for kitchen";
  else if (o.status === "ACCEPTED") statusText = "Kitchen preparing food";
  else if (o.status === "READY" && !o.rider_id) statusText = "Dispatching nearest rider";
  else if (o.status === "READY") statusText = "Rider heading to kitchen";
  else if (o.status === "PICKED_UP") statusText = "Out for delivery";
  else if (o.status === "DELIVERED") statusText = "Delivered at doorstep";
  else if (o.status === "CANCELLED") statusText = "Order cancelled";
  $("map-status-text").textContent = statusText;

  if (o.status === "DELIVERED") {
    $("map-distance-text").textContent = "Arrived";
  } else if (riderLoc) {
    const target = o.status === "PICKED_UP" ? dest : rest;
    $("map-distance-text").textContent = formatDistance(haversineMeters(riderLoc, target)) + (o.status === "PICKED_UP" ? " to customer" : " to kitchen");
  } else {
    $("map-distance-text").textContent = formatDistance(haversineMeters(rest, dest)).replace(" away", "") + " route";
  }
  $("map-coords").textContent = riderLoc ? `${riderLoc.lat.toFixed(4)}, ${riderLoc.lng.toFixed(4)}` : "";
}

/* Live SSE Feed */
function pushFeed(text) {
  const stamp = new Date().toLocaleTimeString([], {hour: "2-digit", minute: "2-digit", second: "2-digit"});
  eventFeed.unshift({text, stamp});
  if (eventFeed.length > 8) eventFeed.length = 8;
  renderFeed();
}
function renderFeed() {
  const ul = $("event-feed");
  ul.replaceChildren();
  if (!eventFeed.length) {
    ul.append(node("li", "feed-empty", "Waiting for live events…"));
    return;
  }
  for (const item of eventFeed) {
    const li = node("li", "");
    li.append(node("span", "", item.text), node("time", "", item.stamp));
    ul.append(li);
  }
}

/* Orders & Tracker */
function renderOrders() {
  const count = state.orders.length;
  $("order-count").textContent = count + (count === 1 ? " order" : " orders");
  $("order-select-label").hidden = !count;
  $("tracker-empty").hidden = !!count;
  $("track-content").hidden = !count;
  $("order-select").replaceChildren();
  const list = $("orders-list");
  list.replaceChildren();
  if (!count) {
    const e = node("div", "empty compact");
    e.append(icon("bag"), node("strong", "", "No orders placed yet"), node("span", "", "Submit the form above or run the quick demo."));
    list.append(e);
  }
  for (const o of [...state.orders].reverse()) {
    const opt = node("option", "", short(o.id) + " · " + label(o.status));
    opt.value = o.id;
    $("order-select").append(opt);

    const row = node("div", "order-row" + (o.id === state.active ? " selected" : ""));
    const left = node("div", "order-row-meta");
    left.append(node("span", "mono", "#" + short(o.id)), node("span", "meta-chip", fmtMoney(o.total)));
    const right = node("div", "order-row-meta");
    right.append(node("span", "status-pill " + o.status.toLowerCase(), label(o.status)));
    row.append(left, right);
    row.addEventListener("click", () => {
      selectOrder(o.id);
      switchTab("tracker");
    });
    list.append(row);
  }
  if (count && active()) $("order-select").value = state.active;
  renderTracker();
  renderKPIs();
}

function renderTracker() {
  const o = active();
  if (!o) { renderKPIs(); return; }
  const track = trackingData || {};
  $("track-id").textContent = o.id;
  $("track-amount").textContent = fmtMoney(o.total);
  const payChip = $("track-payment");
  payChip.textContent = o.paid ? "Paid" : "Unpaid";
  payChip.className = "meta-chip " + (o.paid ? "paid" : "unpaid");

  const pill = $("status-pill");
  pill.textContent = label(o.status);
  pill.className = "status-pill " + o.status.toLowerCase();

  const seconds = track.eta_seconds;
  $("eta").textContent = o.status === "DELIVERED" ? "Delivered"
    : o.status === "CANCELLED" ? "Cancelled"
    : typeof seconds === "number" ? "ETA " + Math.max(1, Math.ceil(seconds / 60)) + " min"
    : "ETA pending";

  const tl = $("timeline");
  tl.replaceChildren();
  const index = steps.indexOf(o.status);
  const cancelled = o.status === "CANCELLED";
  $("cancelled-banner").hidden = !cancelled;
  tl.hidden = cancelled;
  $("stepper-rail") && ($("stepper-rail").hidden = cancelled);
  const pct = index <= 0 ? 0 : Math.min(100, (index / (steps.length - 1)) * 100);
  $("stepper-fill").style.width = cancelled ? "0%" : pct + "%";

  steps.forEach((step, i) => {
    let cls = "";
    if (o.status === "DELIVERED") cls = i === steps.length - 1 ? "done delivered-final" : "done";
    else if (i < index) cls = "done";
    else if (i === index) cls = "current";
    const li = node("li", cls);
    const dot = node("span", "step-dot");
    if (i < index || o.status === "DELIVERED") dot.append(icon("check"));
    else dot.textContent = String(i + 1);
    li.append(dot, node("span", "", label(step)));
    tl.append(li);
  });

  const rid = o.rider_id || track.rider_id;
  let riderText = rid ? "Rider #" + short(rid) : "Rider not assigned yet";
  if (track.location) riderText += " · " + Number(track.location.lat).toFixed(4) + ", " + Number(track.location.lng).toFixed(4);
  $("assigned").textContent = riderText;

  const actions = $("order-actions");
  actions.replaceChildren();
  if (o.status === "PLACED" && !o.paid) {
    actions.append(button("Mock payment", () => pay(o), "primary", "check"));
  } else if (o.status === "PLACED" && o.paid) {
    actions.append(button("Restaurant: Accept", () => transition(o, "ACCEPTED"), "primary", "check"));
  } else if (o.status === "ACCEPTED") {
    actions.append(button("Restaurant: Mark Ready", () => transition(o, "READY"), "primary", "store"));
  } else if (o.status === "READY" && !rid) {
    actions.append(node("span", "stream-note", "Waiting for a rider to accept an offer in Rider & Dispatch."));
    actions.append(button("Open Rider tab", () => switchTab("rider"), "secondary sm", "bike"));
  } else if (o.status === "READY" && rid) {
    actions.append(button("Rider: Picked up", () => transition(o, "PICKED_UP"), "primary", "bike"));
  } else if (o.status === "PICKED_UP") {
    actions.append(button("Rider: Delivered", () => transition(o, "DELIVERED"), "primary", "home"));
  } else if (o.status === "DELIVERED") {
    actions.append(node("span", "stream-note", "Delivered cleanly. Place another order or rerun the demo."));
  }

  renderMap(o);
  renderKPIs();
}

async function refreshOrder(id) {
  const o = state.orders.find(x => x.id === id);
  if (!o) return;
  const customer = actor("customers", o.customer_id);
  if (!customer) return;
  const data = await api("/api/orders/" + id, {token: customer.token});
  Object.assign(o, data);
  save();
  if (state.active === id) renderOrders();
}
async function transition(o, status, opts = {}) {
  const who = ["ACCEPTED", "READY"].includes(status)
    ? actor("restaurants", o.restaurant_id) : actor("riders", o.rider_id);
  if (!who) throw new Error("The required actor is not in this browser session.");
  const data = await api("/api/orders/" + o.id + "/status", {method: "POST", token: who.token, body: {status}, signal: opts.signal});
  Object.assign(o, data);
  save();
  renderOrders();
  if (!opts.quiet) toast("Order " + label(status).toLowerCase() + ".", status === "DELIVERED" ? "success" : "info");
  if (status === "READY") await refreshOffers();
  return data;
}
async function pay(o, opts = {}) {
  if (!window.crypto?.subtle) throw new Error("Mock signing requires HTTPS or localhost.");
  const body = JSON.stringify({
    id: "ui-" + crypto.randomUUID(),
    type: "payment.succeeded",
    data: {order_id: o.id, amount: o.total},
  });
  const stamp = String(Math.floor(Date.now() / 1000));
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode("whsec_aiopen_r2_test"), {name: "HMAC", hash: "SHA-256"}, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(stamp + "." + body));
  const hex = [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, "0")).join("");
  const res = await fetch("/api/payments/webhook", {
    method: "POST",
    headers: {"Content-Type": "application/json", "X-Signature": "t=" + stamp + ",v1=" + hex},
    body,
    signal: opts.signal,
  });
  const text = await res.text();
  let data = null;
  if (text) { try { data = JSON.parse(text); } catch (_) {} }
  if (!res.ok) throw new Error((data && data.error && data.error.message) || "Payment failed (" + res.status + ")");
  await refreshOrder(o.id);
  if (!opts.quiet) toast("Mock payment succeeded.", "success");
}

$("total").addEventListener("input", () => {
  $("total-preview").textContent = fmtMoney($("total").value);
});
$("order-form").addEventListener("submit", async e => {
  e.preventDefault();
  const customer = actor("customers", $("customer").value);
  if (!customer) return;
  try {
    await withBusy($("place"), async () => {
      const restId = $("restaurant").value;
      const dest = {lat: Number($("dest-lat").value), lng: Number($("dest-lng").value)};
      const o = await api("/api/orders", {
        method: "POST",
        token: customer.token,
        headers: {"Idempotency-Key": crypto.randomUUID()},
        body: {restaurant_id: restId, total: Number($("total").value), delivery_location: dest},
      });
      o.delivery_location = dest;
      o.restaurant_location = actor("restaurants", restId)?.coords || actorSpawnCoords(DEFAULT_NEAR, 0);
      state.orders.push(o);
      selectOrder(o.id);
      switchTab("tracker");
      toast("Order placed. Fire mock payment to continue.", "success");
    });
  } catch (err) {
    report(err);
  }
});

function stopTracking() {
  if (trackingController) trackingController.abort();
  trackingController = null;
  trackingData = null;
}
function selectOrder(id) {
  stopTracking();
  state.active = id;
  eventFeed = [];
  renderFeed();
  $("track-live").textContent = "Connecting to live tracking…";
  save();
  renderOrders();
  const o = active();
  const customer = o && actor("customers", o.customer_id);
  if (!customer) return;
  trackingController = new AbortController();
  track(o, customer.token, trackingController.signal);
  refreshOrder(id).catch(report);
}
$("order-select").addEventListener("change", e => selectOrder(e.target.value));
$("empty-order-btn").addEventListener("click", () => switchTab("order"));

function applyEvent(kind, data) {
  const o = active();
  if (!o) return;
  if (kind === "payment") {
    o.paid = true;
    save();
    pushFeed("Payment confirmed");
    renderTracker();
    return;
  }
  if (data.order_id && data.order_id !== o.id) return;
  if (["snapshot", "status", "assignment", "location"].includes(kind)) {
    if (data.status && data.status !== trackingData?.status && !("eta_seconds" in data)) {
      trackingData = {...(trackingData || {}), eta_seconds: null};
    }
    trackingData = {...(trackingData || {}), ...data};
    if (data.status) o.status = data.status;
    if (data.rider_id) {
      if (!o.rider_id && actor("riders", data.rider_id)) {
        selectedRider = data.rider_id;
        $("rider").value = selectedRider;
      }
      o.rider_id = data.rider_id;
    }
    if (kind === "snapshot") pushFeed("Snapshot · " + label(data.status || o.status));
    else if (kind === "status") pushFeed("Status → " + label(data.status));
    else if (kind === "assignment") pushFeed("Rider assigned · #" + short(data.rider_id));
    else if (kind === "location") {
      const eta = typeof data.eta_seconds === "number" ? " · ETA " + Math.max(1, Math.ceil(data.eta_seconds / 60)) + "m" : "";
      pushFeed("Location ping" + eta);
    }
    save();
    renderTracker();
    if (kind === "status" || kind === "assignment") refreshOrder(o.id).catch(report);
  }
}

async function track(o, token, signal) {
  let cursor = "";
  while (!signal.aborted) {
    try {
      const headers = {Authorization: "Bearer " + token, Accept: "text/event-stream"};
      if (cursor) headers["Last-Event-ID"] = cursor;
      const res = await fetch("/api/orders/" + o.id + "/track", {headers, signal});
      if (!res.ok || !res.body) throw new Error("Tracking unavailable (" + res.status + ")");
      $("track-live").textContent = "● Live SSE connected";
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (!signal.aborted) {
        const {value, done} = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, {stream: true});
        let end;
        while ((end = buffer.indexOf("\n\n")) !== -1) {
          const frame = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          let kind = "", data = "";
          for (const line of frame.split("\n")) {
            if (line.startsWith("id:")) cursor = line.slice(3).trim();
            if (line.startsWith("event:")) kind = line.slice(6).trim();
            if (line.startsWith("data:")) data += line.slice(5).trim();
          }
          if (kind && data && !signal.aborted) {
            try { applyEvent(kind, JSON.parse(data)); } catch (_) {}
          }
        }
      }
      const cur = active();
      if (cur && ["DELIVERED", "CANCELLED"].includes(cur.status)) {
        $("track-live").textContent = "● Stream completed (" + label(cur.status).toLowerCase() + ")";
        return;
      }
    } catch (_) {
      if (signal.aborted) return;
    }
    if (signal.aborted) return;
    $("track-live").textContent = "Tracking disconnected · reconnecting…";
    await new Promise(resolve => setTimeout(resolve, 2500));
  }
}

/* One-Click Happy-Path Demo */
function setDemoUI(running, title = "", detail = "", pct = 0) {
  $("demo-banner").hidden = !running;
  if (running) {
    $("demo-title").textContent = title;
    $("demo-detail").textContent = detail;
    $("demo-bar").style.width = pct + "%";
  }
  ["quick-demo", "demo-bar-btn", "empty-demo-btn"].forEach(id => {
    const el = $(id);
    if (!el) return;
    el.disabled = running;
    el.classList.toggle("loading", running);
  });
}
function cancelDemo() {
  if (demoController) demoController.abort();
  demoController = null;
  demoRunning = false;
  setDemoUI(false);
}
function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException("Aborted", "AbortError"));
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => { clearTimeout(t); reject(new DOMException("Aborted", "AbortError")); }, {once: true});
  });
}
async function runQuickDemo() {
  if (demoRunning) return;
  demoRunning = true;
  demoController = new AbortController();
  const signal = demoController.signal;
  switchTab("tracker");
  try {
    setDemoUI(true, "Step 1/6 · Preparing sandbox actors", "Checking active riders, kitchen, and customer…", 10);
    if (!state.customers.length || !state.restaurants.length || !state.riders.length) {
      await spawnActors(DEFAULT_NEAR);
    }
    let customer = actor("customers", $("customer").value) || state.customers[0];
    let restaurant = actor("restaurants", $("restaurant").value) || state.restaurants[0];
    let restLoc = restaurant.coords || actorSpawnCoords(DEFAULT_NEAR, 0);
    const destLoc = {lat: DEFAULT_DEST.lat, lng: DEFAULT_DEST.lng};

    // Place order first; if a Render free-tier restart wiped actors, respawn cleanly once.
    setDemoUI(true, "Step 2/6 · Placing order", "Sending idempotent POST /api/orders…", 24);
    let o;
    try {
      o = await api("/api/orders", {
        method: "POST",
        token: customer.token,
        headers: {"Idempotency-Key": "demo-" + crypto.randomUUID()},
        body: {restaurant_id: restaurant.id, total: 24900, delivery_location: destLoc},
        signal,
      });
    } catch (err) {
      if (err && (err.status === 403 || err.status === 404)) {
        stopTracking();
        state = blank();
        save();
        renderActors();
        await spawnActors(DEFAULT_NEAR);
        customer = state.customers[0];
        restaurant = state.restaurants[0];
        restLoc = restaurant.coords || actorSpawnCoords(DEFAULT_NEAR, 0);
        o = await api("/api/orders", {
          method: "POST",
          token: customer.token,
          headers: {"Idempotency-Key": "demo-" + crypto.randomUUID()},
          body: {restaurant_id: restaurant.id, total: 24900, delivery_location: destLoc},
          signal,
        });
      } else {
        throw err;
      }
    }

    // Keep rider(s) fresh and online near the kitchen before dispatch.
    await Promise.all(state.riders.slice(0, 3).map((r, i) => {
      const start = {lat: restLoc.lat - 0.0022 + i * 0.0005, lng: restLoc.lng - 0.0020 + i * 0.0004};
      return api("/api/riders/" + r.id + "/location", {method: "POST", token: r.token, body: start, signal}).catch(() => {});
    }));
    o.restaurant_location = restLoc;
    o.delivery_location = destLoc;
    state.orders.push(o);
    selectOrder(o.id);
    await sleep(650, signal);

    setDemoUI(true, "Step 3/6 · Verifying payment webhook", "Signing HMAC-SHA256 payment.succeeded event…", 38);
    await pay(o, {signal, quiet: true});
    await sleep(650, signal);

    setDemoUI(true, "Step 4/6 · Restaurant preparing order", "Transitioning PLACED → ACCEPTED → READY…", 52);
    await transition(o, "ACCEPTED", {signal, quiet: true});
    await sleep(700, signal);
    await transition(o, "READY", {signal, quiet: true});

    setDemoUI(true, "Step 5/6 · Dispatching nearest rider", "Waiting for async queue worker offer…", 64);
    let matchedRider = null, matchedOffer = null;
    for (let attempt = 0; attempt < 25; attempt++) {
      for (const r of state.riders) {
        const res = await api("/api/riders/" + r.id + "/offers", {token: r.token, signal});
        const found = (res.offers || []).find(f => f.order_id === o.id);
        if (found) { matchedRider = r; matchedOffer = found; break; }
      }
      if (matchedOffer) break;
      await sleep(300, signal);
    }
    if (!matchedOffer || !matchedRider) throw new Error("No rider offer arrived from dispatch worker.");

    await api("/api/riders/" + matchedRider.id + "/offers/" + matchedOffer.offer_id + "/accept", {
      method: "POST", token: matchedRider.token, body: {}, signal,
    });
    selectedRider = matchedRider.id;
    $("rider").value = matchedRider.id;
    await refreshOrder(o.id);
    await refreshOffers();
    toast("Rider #" + short(matchedRider.id) + " accepted the offer!", "info");

    // Approach kitchen (2 pings while READY)
    const riderStart = {lat: restLoc.lat - 0.0022, lng: restLoc.lng - 0.0020};
    for (const frac of [0.55, 1.0]) {
      setDemoUI(true, "Step 6/6 · Live rider tracking (SSE)", "Rider heading to kitchen…", 70 + frac * 6);
      const pos = {
        lat: riderStart.lat + (restLoc.lat - riderStart.lat) * frac,
        lng: riderStart.lng + (restLoc.lng - riderStart.lng) * frac,
      };
      await api("/api/riders/" + matchedRider.id + "/location", {method: "POST", token: matchedRider.token, body: pos, signal});
      await sleep(1050, signal);
    }

    await transition(o, "PICKED_UP", {signal, quiet: true});
    // Ride to customer (4 smooth SSE pings)
    for (let i = 1; i <= 4; i++) {
      const frac = i / 4;
      setDemoUI(true, "Step 6/6 · Out for delivery", "Streaming live location & ETA updates (" + i + "/4)…", 78 + frac * 18);
      const pos = {
        lat: restLoc.lat + (destLoc.lat - restLoc.lat) * frac,
        lng: restLoc.lng + (destLoc.lng - restLoc.lng) * frac,
      };
      await api("/api/riders/" + matchedRider.id + "/location", {method: "POST", token: matchedRider.token, body: pos, signal});
      await sleep(1100, signal);
    }

    await transition(o, "DELIVERED", {signal, quiet: true});
    setDemoUI(true, "Demo complete!", "Order delivered end-to-end.", 100);
    toast("Happy-path demo completed — order delivered!", "success");
    await sleep(900, signal);
  } catch (err) {
    if (err.name === "AbortError") toast("Quick demo cancelled.", "info");
    else report(err);
  } finally {
    demoController = null;
    demoRunning = false;
    setDemoUI(false);
  }
}
$("quick-demo").addEventListener("click", runQuickDemo);
$("demo-bar-btn").addEventListener("click", runQuickDemo);
$("empty-demo-btn").addEventListener("click", runQuickDemo);
$("demo-cancel").addEventListener("click", cancelDemo);

/* Rider Offers & Location Pings */
function renderOffers(offers) {
  $("offer-count").textContent = String(offers.length);
  const box = $("offers");
  box.replaceChildren();
  if (!offers.length) {
    const e = node("div", "empty compact");
    e.append(
      icon("bike"),
      node("strong", "", "No active offers yet"),
      node("span", "", state.riders.length ? "Mark an order READY to dispatch it to the nearest online rider." : "Spawn actors first to inspect offers.")
    );
    box.append(e);
    return;
  }
  for (const offer of offers) {
    const card = node("div", "offer");
    const head = node("div", "offer-head");
    head.append(node("strong", "", "Order #" + short(offer.order_id)), node("span", "meta-chip", "Offer " + short(offer.offer_id)));
    card.append(head);
    card.append(button("Accept offer", async () => {
      const rider = actor("riders", $("rider").value);
      if (!rider) throw new Error("Select a rider first.");
      await api("/api/riders/" + rider.id + "/offers/" + offer.offer_id + "/accept", {
        method: "POST", token: rider.token, body: {},
      });
      toast("Offer accepted! Switching to Live Tracker.", "success");
      await refreshOffers();
      await refreshOrder(offer.order_id);
      selectOrder(offer.order_id);
      switchTab("tracker");
    }, "primary", "check"));
    box.append(card);
  }
}
async function refreshOffers() {
  if (offersBusy) return;
  offersBusy = true;
  const rider = actor("riders", $("rider").value);
  try {
    if (!rider) { renderOffers([]); return; }
    const data = await api("/api/riders/" + rider.id + "/offers", {token: rider.token});
    if ($("rider").value === rider.id) renderOffers(data.offers);
  } catch (_) {
    renderOffers([]);
  } finally { offersBusy = false; }
}
async function pollAllOffers() {
  if (!state.riders.length) return;
  const counts = new Map();
  await Promise.all(state.riders.map(async rider => {
    try {
      const data = await api("/api/riders/" + rider.id + "/offers", {token: rider.token});
      counts.set(rider.id, data.offers.length);
    } catch (_) {}
  }));
  offerCounts = counts;
  const select = $("rider");
  selectedRider = select.value || selectedRider;
  state.riders.forEach((item, i) => {
    const opt = [...select.options].find(o => o.value === item.id);
    if (!opt) return;
    const count = counts.get(item.id) || 0;
    const next = "Rider " + (i + 1) + " · " + short(item.id) + (count ? " · " + count + " offer" + (count > 1 ? "s" : "") : "");
    if (opt.textContent !== next) opt.textContent = next;
  });
  renderKPIs();
  await refreshOffers();
}
$("rider").addEventListener("change", () => {
  selectedRider = $("rider").value;
  pingFailures = 0;
  refreshOffers();
});
async function ping() {
  const rider = actor("riders", $("rider").value);
  if (!rider || !$("location-form").reportValidity()) return;
  await api("/api/riders/" + rider.id + "/location", {
    method: "POST",
    token: rider.token,
    body: {lat: Number($("rider-lat").value), lng: Number($("rider-lng").value)},
  });
  pingFailures = 0;
}
$("location-form").addEventListener("submit", async e => {
  e.preventDefault();
  try {
    await withBusy($("ping"), async () => {
      await ping();
      toast("Location ping sent.", "success");
    });
  } catch (err) {
    report(err);
  }
});
async function autoPingTick() {
  try {
    await ping();
  } catch (err) {
    if (err && (err.status === 401 || err.status === 404)) {
      pingFailures += 1;
      if (pingFailures >= 2) {
        $("auto-ping").checked = false;
        updateAutoPing();
        toast("Auto-ping paused after repeated " + err.status + " errors. Respawn actors if the server restarted.", "error");
        return;
      }
    } else {
      pingFailures = 0;
    }
    report(err);
  }
}
function updateAutoPing() {
  clearInterval(pingTimer);
  pingFailures = 0;
  if ($("auto-ping").checked) pingTimer = setInterval(autoPingTick, 5000);
}
$("auto-ping").addEventListener("change", updateAutoPing);

/* Floating AI Support Drawer */
function setChat(open) {
  $("chat-panel").hidden = !open;
  $("chat-toggle").setAttribute("aria-expanded", String(open));
  if (open) $("chat-input").focus();
}
$("chat-toggle").addEventListener("click", () => setChat($("chat-panel").hidden));
$("chat-close").addEventListener("click", () => setChat(false));
document.addEventListener("keydown", e => { if (e.key === "Escape") setChat(false); });

function reasonBadgeClass(facts) {
  if (!facts) return "";
  if (facts.late) return "reason-late";
  if (facts.delay_reason === "completed") return "reason-ok";
  if (["awaiting_rider", "awaiting_payment", "awaiting_restaurant", "food_preparation"].includes(facts.delay_reason)) return "reason-wait";
  return "";
}
function bubble(text, who, meta = null) {
  const wrap = node("div", "bubble " + who);
  wrap.append(node("p", "", text));
  if (meta && meta.facts) {
    const f = meta.facts;
    const badges = node("div", "bubble-badges");
    if (f.status) badges.append(node("span", "fact-badge", label(f.status)));
    if (f.delay_reason) badges.append(node("span", "fact-badge " + reasonBadgeClass(f), "delay: " + f.delay_reason.replaceAll("_", " ")));
    if (typeof f.eta_seconds === "number") badges.append(node("span", "fact-badge", "ETA " + Math.max(1, Math.ceil(f.eta_seconds / 60)) + " min"));
    if (f.late) badges.append(node("span", "fact-badge reason-late", "Delayed"));
    wrap.append(badges);
  }
  if (meta && (meta.tool_calls || meta.provider)) {
    const tools = Array.isArray(meta.tool_calls) ? meta.tool_calls.join(", ") : "";
    wrap.append(node("div", "bubble-meta", (tools ? "Tools: " + tools : "") + (meta.provider ? " · " + meta.provider : "")));
  }
  $("chat-log").append(wrap);
  $("chat-log").scrollTop = $("chat-log").scrollHeight;
  return wrap;
}
async function ask(question) {
  const o = active();
  const customer = o && actor("customers", o.customer_id);
  if (!customer) {
    bubble("Place an order (or run Quick Demo) first so I can read real order status.", "bot");
    return;
  }
  bubble(question, "user");
  const pending = bubble("Checking live order data…", "bot");
  try {
    const data = await api("/api/support/ask", {
      method: "POST",
      token: customer.token,
      body: {order_id: o.id, question},
    });
    pending.remove();
    bubble(data.answer, "bot", data);
  } catch (err) {
    pending.remove();
    bubble(err.message || "Support request failed.", "bot");
  }
}
$("chat-form").addEventListener("submit", e => {
  e.preventDefault();
  const q = $("chat-input").value.trim();
  if (q) { $("chat-input").value = ""; ask(q); }
});
document.querySelectorAll("[data-question]").forEach(el => el.addEventListener("click", () => ask(el.dataset.question)));

/* Auth Modal & Session */
function saveAuth() {
  try {
    if (authSession) sessionStorage.setItem(authStorageKey, JSON.stringify(authSession));
    else sessionStorage.removeItem(authStorageKey);
  } catch (_) {}
}
function attachAuthActor(session) {
  if (!session || !session.user) return;
  const bucket = session.user.role + "s";
  if (!Array.isArray(state[bucket])) return;
  const existing = state[bucket].find(a => a.id === session.user.actor_id);
  if (existing) existing.token = session.token;
  else state[bucket].push({id: session.user.actor_id, token: session.token, coords: DEFAULT_NEAR, fromAuth: true});
  if (session.user.role === "rider") selectedRider = session.user.actor_id;
  save();
  renderActors();
}
function clearAuth(announce = true) {
  const prev = authSession;
  authSession = null;
  saveAuth();
  if (prev && prev.user) {
    const bucket = prev.user.role + "s";
    if (Array.isArray(state[bucket])) {
      state[bucket] = state[bucket].filter(a => !(a.id === prev.user.actor_id && a.fromAuth));
    }
    save();
    renderActors();
  }
  renderAuthBar();
  if (announce) toast("Signed out cleanly.", "info");
}
function renderAuthBar() {
  const signedIn = !!(authSession && authSession.user);
  $("open-auth").hidden = signedIn;
  $("user-chip").hidden = !signedIn;
  if (signedIn) {
    const u = authSession.user;
    $("user-avatar").textContent = (u.email || "U").slice(0, 1).toUpperCase();
    $("user-email").textContent = u.email || "";
    $("user-role").textContent = u.role || "";
  }
}
function setAuthMode(mode) {
  const isLogin = mode === "login";
  $("auth-tab-login").classList.toggle("active", isLogin);
  $("auth-tab-login").setAttribute("aria-selected", String(isLogin));
  $("auth-tab-register").classList.toggle("active", !isLogin);
  $("auth-tab-register").setAttribute("aria-selected", String(!isLogin));
  $("login-form").hidden = !isLogin;
  $("register-form").hidden = isLogin;
  $("auth-error").hidden = true;
}
function openAuthModal(mode = "login") {
  setAuthMode(mode);
  $("auth-modal").hidden = false;
  (mode === "login" ? $("login-email") : $("reg-email")).focus();
}
function closeAuthModal() {
  $("auth-modal").hidden = true;
  $("auth-error").hidden = true;
}
function showAuthError(msg) {
  const el = $("auth-error");
  el.textContent = msg;
  el.hidden = false;
}
$("open-auth").addEventListener("click", () => openAuthModal("login"));
$("auth-close").addEventListener("click", closeAuthModal);
$("auth-modal").addEventListener("click", e => { if (e.target === $("auth-modal")) closeAuthModal(); });
$("auth-tab-login").addEventListener("click", () => setAuthMode("login"));
$("auth-tab-register").addEventListener("click", () => setAuthMode("register"));
$("sign-out").addEventListener("click", () => clearAuth(true));
$("auth-demo-btn").addEventListener("click", () => {
  closeAuthModal();
  runQuickDemo();
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && !$("auth-modal").hidden) closeAuthModal();
});

$("login-form").addEventListener("submit", async e => {
  e.preventDefault();
  $("auth-error").hidden = true;
  try {
    await withBusy($("login-submit"), async () => {
      const data = await api("/api/auth/login", {
        method: "POST",
        body: {email: $("login-email").value.trim(), password: $("login-password").value},
      });
      authSession = {token: data.token, user: data.user};
      saveAuth();
      attachAuthActor(authSession);
      renderAuthBar();
      $("login-password").value = "";
      closeAuthModal();
      toast("Signed in as " + data.user.email + " (" + data.user.role + ").", "success");
    });
  } catch (err) {
    showAuthError(err.message || "Sign in failed.");
  }
});

$("register-form").addEventListener("submit", async e => {
  e.preventDefault();
  $("auth-error").hidden = true;
  const roleEl = document.querySelector('input[name="reg-role"]:checked');
  const role = roleEl ? roleEl.value : "customer";
  try {
    await withBusy($("reg-submit"), async () => {
      const data = await api("/api/auth/register", {
        method: "POST",
        body: {email: $("reg-email").value.trim(), password: $("reg-password").value, role},
      });
      authSession = {token: data.token, user: data.user};
      saveAuth();
      attachAuthActor(authSession);
      renderAuthBar();
      $("reg-password").value = "";
      closeAuthModal();
      toast("Account created! Welcome, " + data.user.email + ".", "success");
    });
  } catch (err) {
    showAuthError(err.message || "Registration failed.");
  }
});

async function verifySavedAuth() {
  if (!authSession || !authSession.token) return;
  try {
    const data = await api("/api/auth/me", {token: authSession.token});
    authSession.user = data.user;
    saveAuth();
    attachAuthActor(authSession);
    renderAuthBar();
  } catch (err) {
    if (err && err.status === 401) clearAuth(false);
  }
}

/* Init */
renderActors();
renderAuthBar();
if (state.active && active()) selectOrder(state.active);
else renderOrders();
verifySavedAuth();
health();
pollAllOffers();
setInterval(health, 20000);
setInterval(pollAllOffers, 5000);
window.addEventListener("pagehide", stopTracking);
