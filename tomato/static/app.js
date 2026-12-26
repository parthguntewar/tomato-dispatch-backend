"use strict";

const $ = id => document.getElementById(id);
const storageKey = "tomato-dispatch-studio-v1";
const steps = ["PLACED", "ACCEPTED", "READY", "PICKED_UP", "DELIVERED"];
const blank = () => ({riders: [], restaurants: [], customers: [], orders: [], active: ""});
let state = blank();
try {
  const saved = JSON.parse(sessionStorage.getItem(storageKey) || "null");
  if (saved && Array.isArray(saved.riders) && Array.isArray(saved.orders)) state = {...state, ...saved};
} catch (_) {}
let trackingController = null;
let trackingData = null;
let offerTimer = null;
let pingTimer = null;
let toastTimer = null;
let offersBusy = false;
let offerCounts = new Map();
let selectedRider = "";
let pingFailures = 0;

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
function toast(message, error = false) {
  const el = $("toast");
  el.textContent = message;
  el.className = "toast" + (error ? " error" : "");
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 4200);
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
    const err = new Error((data && data.error && data.error.message) || "Request failed (" + res.status + ")");
    err.status = res.status;
    throw err;
  }
  if (data === null) throw new Error("Unexpected non-JSON response (" + res.status + ")");
  return data;
}
const short = id => id ? id.slice(0, 8) : "—";
const label = value => (value || "").toLowerCase().replaceAll("_", " ").replace(/^./, c => c.toUpperCase());
const active = () => state.orders.find(o => o.id === state.active);
const actor = (role, id) => state[role].find(a => a.id === id);
function report(err) { if (err.name !== "AbortError") toast(err.message || "Request failed", true); }
function button(text, fn, style = "secondary") {
  const el = node("button", "btn " + style, text);
  el.type = "button";
  el.addEventListener("click", async () => {
    el.disabled = true;
    try { await fn(); } catch (err) { report(err); } finally { el.disabled = false; }
  });
  return el;
}
async function health() {
  try {
    const res = await fetch("/health", {cache: "no-store"});
    const ok = res.ok && (await res.json()).ok;
    $("health").classList.toggle("offline", !ok);
    $("health-text").textContent = ok ? "Live" : "Offline";
  } catch (_) {
    $("health").classList.add("offline");
    $("health-text").textContent = "Offline";
  }
}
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
      (id === "rider" && offerCounts.get(item.id) ? " · " + offerCounts.get(item.id) + " offers" : ""));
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
    ? state.customers.length + " customer(s) · " + state.restaurants.length + " restaurant(s) · " + state.riders.length + " rider(s) in this session."
    : "Create test customers, a restaurant and riders to get started.";
  $("place").disabled = !ready;
  $("ping").disabled = $("auto-ping").disabled = !state.riders.length;
  $("reset").hidden = !ready;
}
$("spawn").addEventListener("click", async () => {
  $("spawn").disabled = true;
  try {
    const data = await api("/api/eval/actors", {method: "POST", body: {
      riders: 3, restaurants: 1, customers: 1, near: {lat: 12.9716, lng: 77.5946}, rider_capacity: 2
    }});
    for (const role of ["riders", "restaurants", "customers"]) state[role].push(...data[role]);
    selectedRider = data.riders[0].id;
    $("customer").value = "";
    $("restaurant").value = "";
    save();
    renderActors();
    $("customer").value = data.customers[0].id;
    $("restaurant").value = data.restaurants[0].id;
    await refreshOffers();
    toast("Sandbox actors are ready.");
  } catch (err) { report(err); }
  finally { $("spawn").disabled = false; }
});
$("reset").addEventListener("click", () => {
  if (!confirm("Clear this browser's sandbox session? Server-side orders will remain.")) return;
  stopTracking();
  state = blank();
  selectedRider = "";
  offerCounts.clear();
  $("auto-ping").checked = false;
  updateAutoPing();
  save();
  renderActors();
  renderOrders();
  renderOffers([]);
  toast("Browser session cleared.");
});
function renderOrders() {
  const count = state.orders.length;
  $("order-count").textContent = count + (count === 1 ? " order" : " orders");
  $("order-select-label").hidden = !count;
  $("tracker").hidden = !!count;
  $("track-content").hidden = !count;
  $("order-select").replaceChildren();
  for (const o of [...state.orders].reverse()) {
    const opt = node("option", "", short(o.id) + " · " + label(o.status));
    opt.value = o.id;
    $("order-select").append(opt);
  }
  if (count) $("order-select").value = state.active;
  renderTracker();
}
function renderTracker() {
  const o = active();
  if (!o) return;
  const track = trackingData || {};
  $("track-id").textContent = o.id;
  const seconds = track.eta_seconds;
  $("eta").textContent = o.status === "DELIVERED" ? "Delivered" : o.status === "CANCELLED" ? "Cancelled"
    : typeof seconds === "number" ? "ETA " + Math.max(1, Math.ceil(seconds / 60)) + " min" : "ETA pending";
  $("timeline").replaceChildren();
  const index = steps.indexOf(o.status);
  steps.forEach((step, i) => {
    const li = node("li", i === index ? "current" : i < index ? "done" : "");
    li.append(node("span", "step-dot", i < index ? "✓" : String(i + 1)), node("span", "", label(step)));
    $("timeline").append(li);
  });
  if (o.status === "CANCELLED") $("timeline").append(node("li", "current", "Cancelled"));
  const rid = o.rider_id || track.rider_id;
  let riderText = rid ? "Assigned rider · " + short(rid) : "Rider not assigned";
  if (track.location) riderText += " · " + Number(track.location.lat).toFixed(4) + ", " + Number(track.location.lng).toFixed(4);
  $("assigned").textContent = riderText;
  const actions = $("order-actions");
  actions.replaceChildren();
  if (o.status === "PLACED" && !o.paid) {
    actions.append(button("Mock payment", () => pay(o), "primary"));
  } else if (o.status === "PLACED" && o.paid) {
    actions.append(button("Restaurant: accept", () => transition(o, "ACCEPTED"), "primary"));
  } else if (o.status === "ACCEPTED") {
    actions.append(button("Restaurant: mark ready", () => transition(o, "READY"), "primary"));
  } else if (o.status === "READY" && rid) {
    actions.append(button("Rider: picked up", () => transition(o, "PICKED_UP"), "primary"));
  } else if (o.status === "PICKED_UP") {
    actions.append(button("Rider: delivered", () => transition(o, "DELIVERED"), "primary"));
  }
  if (o.status === "READY" && !rid) actions.append(node("span", "stream-note", "Waiting for a rider to accept an offer."));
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
async function transition(o, status) {
  const who = ["ACCEPTED", "READY"].includes(status)
    ? actor("restaurants", o.restaurant_id) : actor("riders", o.rider_id);
  if (!who) throw new Error("The required actor is not in this browser session.");
  const data = await api("/api/orders/" + o.id + "/status", {method: "POST", token: who.token, body: {status}});
  Object.assign(o, data);
  save();
  renderOrders();
  toast("Order " + label(status).toLowerCase() + ".");
  if (status === "READY") await refreshOffers();
}
async function pay(o) {
  if (!window.crypto?.subtle) throw new Error("Mock signing requires HTTPS or localhost.");
  const body = JSON.stringify({id: "ui-" + crypto.randomUUID(), type: "payment.succeeded",
    data: {order_id: o.id, amount: o.total}});
  const stamp = String(Math.floor(Date.now() / 1000));
  // This public key is exclusively for the requested evaluation webhook.
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode("whsec_aiopen_r2_test"), {name: "HMAC", hash: "SHA-256"}, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(stamp + "." + body));
  const hex = [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, "0")).join("");
  const res = await fetch("/api/payments/webhook", {method: "POST",
    headers: {"Content-Type": "application/json", "X-Signature": "t=" + stamp + ",v1=" + hex}, body});
  const text = await res.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch (_) {}
  }
  if (!res.ok) throw new Error((data && data.error && data.error.message) || "Payment failed (" + res.status + ")");
  await refreshOrder(o.id);
  toast("Mock payment succeeded.");
}
$("order-form").addEventListener("submit", async e => {
  e.preventDefault();
  const customer = actor("customers", $("customer").value);
  if (!customer) return;
  $("place").disabled = true;
  try {
    const o = await api("/api/orders", {method: "POST", token: customer.token,
      headers: {"Idempotency-Key": crypto.randomUUID()},
      body: {restaurant_id: $("restaurant").value, total: Number($("total").value),
        delivery_location: {lat: Number($("dest-lat").value), lng: Number($("dest-lng").value)}}});
    state.orders.push(o);
    selectOrder(o.id);
    toast("Order placed. Next, trigger a mock payment.");
  } catch (err) { report(err); }
  finally { $("place").disabled = false; }
});
function stopTracking() {
  if (trackingController) trackingController.abort();
  trackingController = null;
  trackingData = null;
}
function selectOrder(id) {
  stopTracking();
  state.active = id;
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
function applyEvent(kind, data) {
  const o = active();
  if (!o) return;
  if (kind === "payment") {
    o.paid = true;
    save();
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
      $("track-live").textContent = "● Live tracking connected";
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
    } catch (err) {
      if (signal.aborted) return;
    }
    if (signal.aborted) return;
    $("track-live").textContent = "Tracking disconnected · reconnecting…";
    await new Promise(resolve => setTimeout(resolve, 2500));
  }
}
function renderOffers(offers) {
  $("offer-count").textContent = String(offers.length);
  const box = $("offers");
  box.replaceChildren();
  if (!offers.length) {
    box.append(node("div", "empty compact", state.riders.length ? "No active offers right now." : "Select a rider to view offers."));
    return;
  }
  for (const offer of offers) {
    const card = node("div", "offer");
    card.append(node("strong", "", "Order " + short(offer.order_id)), node("span", "mono", "Offer " + short(offer.offer_id)));
    card.append(button("Accept Offer", async () => {
      const rider = actor("riders", $("rider").value);
      if (!rider) throw new Error("Select a rider first.");
      await api("/api/riders/" + rider.id + "/offers/" + offer.offer_id + "/accept", {
        method: "POST", token: rider.token, body: {}});
      toast("Offer accepted.");
      await refreshOffers();
      await refreshOrder(offer.order_id);
    }, "primary"));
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
    const next = "Rider " + (i + 1) + " · " + short(item.id) +
      (counts.get(item.id) ? " · " + counts.get(item.id) + " offers" : "");
    if (opt.textContent !== next) opt.textContent = next;
  });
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
  await api("/api/riders/" + rider.id + "/location", {method: "POST", token: rider.token,
    body: {lat: Number($("rider-lat").value), lng: Number($("rider-lng").value)}});
  pingFailures = 0;
}
$("location-form").addEventListener("submit", async e => {
  e.preventDefault();
  try { await ping(); toast("Location sent."); } catch (err) { report(err); }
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
        toast("Auto-ping paused after repeated " + err.status + " errors. Respawn actors if the server restarted.", true);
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
function setChat(open) {
  $("chat-panel").hidden = !open;
  $("chat-toggle").setAttribute("aria-expanded", String(open));
  if (open) $("chat-input").focus();
}
$("chat-toggle").addEventListener("click", () => setChat($("chat-panel").hidden));
$("chat-close").addEventListener("click", () => setChat(false));
document.addEventListener("keydown", e => { if (e.key === "Escape") setChat(false); });
function bubble(text, who) {
  $("chat-log").append(node("div", "bubble " + who, text));
  $("chat-log").scrollTop = $("chat-log").scrollHeight;
}
async function ask(question) {
  const o = active();
  const customer = o && actor("customers", o.customer_id);
  if (!customer) { bubble("Place and select an order first.", "bot"); return; }
  bubble(question, "user");
  try {
    const data = await api("/api/support/ask", {method: "POST", token: customer.token,
      body: {order_id: o.id, question}});
    bubble(data.answer, "bot");
  } catch (err) { bubble(err.message, "bot"); }
}
$("chat-form").addEventListener("submit", e => {
  e.preventDefault();
  const q = $("chat-input").value.trim();
  if (q) { $("chat-input").value = ""; ask(q); }
});
document.querySelectorAll("[data-question]").forEach(el => el.addEventListener("click", () => ask(el.dataset.question)));

renderActors();
if (state.active && active()) selectOrder(state.active);
else renderOrders();
health();
pollAllOffers();
setInterval(health, 20000);
setInterval(pollAllOffers, 5000);
window.addEventListener("pagehide", stopTracking);
