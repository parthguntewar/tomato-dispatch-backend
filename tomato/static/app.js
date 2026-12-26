"use strict";

const $ = id => document.getElementById(id);
const storageKey = "tomato-dispatch-studio-v2";
const authStorageKey = "tomato-auth-v1";
const steps = ["PLACED", "ACCEPTED", "READY", "PICKED_UP", "DELIVERED"];
const DEFAULT_NEAR = {lat: 12.9716, lng: 77.5946};
const DEFAULT_RIDER_START = {lat: 12.9665, lng: 77.5985};
const DEFAULT_DEST = {lat: 12.9758, lng: 77.6132};

/* Real Bengaluru road-snapped OSRM fallback geometry (Residency Rd -> MG Rd/Cubbon Park Kitchen -> Trinity/Ulsoor) */
const FALLBACK_LEG1 = [[12.966477,77.598515],[12.966517,77.598559],[12.966575,77.598623],[12.966616,77.598668],[12.966999,77.59909],[12.967174,77.59929],[12.967284,77.599417],[12.967524,77.599699],[12.967706,77.599924],[12.967907,77.600194],[12.967919,77.600212],[12.967935,77.600237],[12.968,77.600335],[12.968044,77.60044],[12.96843,77.60107],[12.968459,77.601116],[12.968622,77.601369],[12.968839,77.601672],[12.968965,77.601848],[12.969053,77.601958],[12.969142,77.602068],[12.969419,77.602402],[12.969364,77.602458],[12.969287,77.602508],[12.968939,77.60265],[12.968268,77.602908],[12.968102,77.602973],[12.967894,77.60307],[12.96755,77.603217],[12.967484,77.603247],[12.967373,77.603297],[12.967305,77.60333],[12.967115,77.603409],[12.966718,77.603584],[12.966666,77.603605],[12.966264,77.603756],[12.966232,77.603767],[12.965958,77.603856],[12.965837,77.603869],[12.965764,77.603879],[12.965745,77.603742],[12.965662,77.603032],[12.965618,77.602693],[12.965609,77.602623],[12.96556,77.602273],[12.965545,77.602168],[12.965521,77.601999],[12.965477,77.601692],[12.965451,77.601487],[12.965442,77.601414],[12.965394,77.601038],[12.965371,77.600875],[12.96536,77.600804],[12.965297,77.600367],[12.965275,77.600181],[12.965221,77.59971],[12.965192,77.599491],[12.965227,77.59931],[12.965185,77.599007],[12.965175,77.59895],[12.965159,77.598834],[12.96502,77.597796],[12.964946,77.597244],[12.964944,77.597226],[12.964939,77.597174],[12.964946,77.597019],[12.964833,77.596968],[12.964835,77.596799],[12.964852,77.596646],[12.964862,77.596571],[12.96487,77.596501],[12.964926,77.596243],[12.964963,77.596138],[12.965029,77.596008],[12.96508,77.595952],[12.965197,77.595835],[12.965333,77.595722],[12.965523,77.595596],[12.965826,77.595398],[12.965938,77.595332],[12.966397,77.595062],[12.966514,77.595],[12.966778,77.594836],[12.966827,77.5948],[12.967041,77.594643],[12.967081,77.594611],[12.967089,77.594602],[12.96748,77.594214],[12.967527,77.594155],[12.967665,77.593912],[12.967736,77.593752],[12.967778,77.593636],[12.967812,77.593536],[12.967944,77.592966],[12.967961,77.592893],[12.967981,77.592805],[12.967995,77.592748],[12.968022,77.592629],[12.968044,77.592488],[12.968104,77.592091],[12.968123,77.591886],[12.968121,77.591847],[12.968063,77.591306],[12.967967,77.590992],[12.967937,77.590894],[12.967926,77.59085],[12.967876,77.590682],[12.967826,77.590504],[12.96781,77.590445],[12.967786,77.590361],[12.967742,77.590058],[12.967774,77.589759],[12.967765,77.589496],[12.967762,77.589369],[12.967775,77.589284],[12.967797,77.589229],[12.967839,77.589196],[12.967872,77.589184],[12.967939,77.589192],[12.967989,77.589213],[12.968033,77.589261],[12.968306,77.589512],[12.968427,77.589613],[12.968439,77.589628],[12.970184,77.591704],[12.970286,77.591826],[12.97034,77.591891],[12.970528,77.592122],[12.970556,77.592152],[12.971801,77.593543],[12.971852,77.593687],[12.971858,77.593809],[12.971819,77.593903],[12.971782,77.593968],[12.971751,77.594004],[12.971574,77.594033],[12.971565,77.594035],[12.971226,77.59411],[12.971107,77.594136]];
const FALLBACK_LEG2 = [[12.971107,77.594136],[12.970979,77.594164],[12.970952,77.594169],[12.970805,77.594199],[12.970736,77.594214],[12.970688,77.594224],[12.970516,77.594259],[12.970336,77.594296],[12.969315,77.594525],[12.968983,77.5946],[12.968736,77.594645],[12.968708,77.594651],[12.968527,77.594684],[12.967648,77.594875],[12.967485,77.594907],[12.967441,77.594917],[12.967325,77.594944],[12.967201,77.594847],[12.967139,77.594789],[12.967105,77.594727],[12.967087,77.594673],[12.967089,77.594602],[12.96748,77.594214],[12.967527,77.594155],[12.967665,77.593912],[12.967736,77.593752],[12.967778,77.593636],[12.967812,77.593536],[12.967944,77.592966],[12.967961,77.592893],[12.967981,77.592805],[12.967995,77.592748],[12.968022,77.592629],[12.968044,77.592488],[12.968104,77.592091],[12.968123,77.591886],[12.968121,77.591847],[12.968063,77.591306],[12.967967,77.590992],[12.967937,77.590894],[12.967926,77.59085],[12.967876,77.590682],[12.967826,77.590504],[12.96781,77.590445],[12.967786,77.590361],[12.967742,77.590058],[12.967774,77.589759],[12.967765,77.589496],[12.967762,77.589369],[12.967775,77.589284],[12.967797,77.589229],[12.967839,77.589196],[12.967872,77.589184],[12.967939,77.589192],[12.967989,77.589213],[12.968033,77.589261],[12.968306,77.589512],[12.968427,77.589613],[12.968439,77.589628],[12.970184,77.591704],[12.970286,77.591826],[12.97034,77.591891],[12.970528,77.592122],[12.970556,77.592152],[12.971801,77.593543],[12.971946,77.593719],[12.972034,77.593831],[12.972067,77.593867],[12.972174,77.59397],[12.972206,77.594011],[12.972259,77.59407],[12.97246,77.594226],[12.973084,77.59475],[12.97344,77.595041],[12.973607,77.595223],[12.97373,77.595372],[12.973902,77.595583],[12.974067,77.595777],[12.974253,77.596001],[12.97463,77.596459],[12.974735,77.596585],[12.974942,77.59684],[12.97502,77.596943],[12.975144,77.597125],[12.975434,77.597541],[12.975717,77.597936],[12.975833,77.598092],[12.97594,77.59824],[12.976297,77.598726],[12.976523,77.598994],[12.976561,77.599033],[12.976583,77.599061],[12.976644,77.599133],[12.976672,77.599195],[12.9767,77.599334],[12.976704,77.599499],[12.9767,77.599602],[12.976687,77.600029],[12.976679,77.600293],[12.976661,77.600859],[12.976632,77.601607],[12.976632,77.601678],[12.976639,77.601792],[12.976736,77.601785],[12.976843,77.601809],[12.977133,77.601877],[12.977717,77.602014],[12.977937,77.602069],[12.979057,77.602349],[12.979084,77.602355],[12.979112,77.602362],[12.979205,77.602388],[12.979315,77.602425],[12.979284,77.602513],[12.97926,77.602588],[12.978999,77.603454],[12.978898,77.603754],[12.978712,77.604315],[12.978508,77.604943],[12.978345,77.605438],[12.978329,77.605485],[12.978203,77.605905],[12.977978,77.606555],[12.977955,77.606628],[12.977934,77.606694],[12.977919,77.606737],[12.977881,77.606849],[12.977658,77.607509],[12.977617,77.607638],[12.977605,77.60768],[12.977585,77.607742],[12.977529,77.607925],[12.977307,77.60861],[12.977275,77.608716],[12.977244,77.608797],[12.977196,77.608925],[12.977185,77.608949],[12.976879,77.609918],[12.976402,77.611354],[12.97623,77.611874],[12.975891,77.612893],[12.97579,77.613197]];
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
let leafletMap = null;
let kitchenMarker = null;
let customerMarker = null;
let riderMarker = null;
let riderArrowEl = null;
let pickupLineRemain = null;
let deliveryLineDone = null;
let deliveryLineRemain = null;
let fittedOrderId = "";
let activeLeg1 = null;
let activeLeg2 = null;
let routeOrderId = "";
let routeBusy = false;
let riderAnimFrame = null;
let lastRiderPos = null;
let lastRiderLeg = "";
const routeCache = new Map();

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
    let msg = (data && data.error && data.error.message) || "";
    if (res.status === 429) {
      const wait = res.headers.get("Retry-After");
      msg = wait
        ? "Too many requests — please wait " + wait + "s and try again."
        : (msg || "Too many requests — please wait a moment and try again.");
    } else if (res.status === 502 || res.status === 503 || res.status === 504) {
      msg = "Server is waking up (" + res.status + ") — please retry in a few seconds.";
    } else if (!msg) {
      msg = "Request failed (" + res.status + ")";
    }
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  if (data === null || typeof data !== "object") throw new Error("Unexpected response from server (" + res.status + "). Please retry.");
  return data;
}

/* Defensive coordinate helpers & deterministic spread matching /api/eval/actors */
function toCoord(p) {
  if (!p || typeof p !== "object") return null;
  const lat = Number(p.lat);
  const lng = Number(p.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return {lat, lng};
}
function isValidPair(pt) {
  return Array.isArray(pt) && pt.length >= 2 && Number.isFinite(Number(pt[0])) && Number.isFinite(Number(pt[1]));
}
function actorSpawnCoords(near, index) {
  const base = toCoord(near) || DEFAULT_NEAR;
  const i = Number.isFinite(index) ? index : 0;
  const lat = Math.max(-90, Math.min(90, base.lat + (i % 11 - 5) * 0.0001));
  const lng = ((base.lng + (Math.floor(i / 11) % 11 - 5) * 0.0001 + 180) % 360) - 180;
  return {lat, lng};
}
function haversineMeters(a, b) {
  const ca = toCoord(a), cb = toCoord(b);
  if (!ca || !cb) return NaN;
  const rad = x => x * Math.PI / 180;
  const p = rad(ca.lat), q = rad(cb.lat);
  const h = Math.sin((q - p) / 2) ** 2 + Math.cos(p) * Math.cos(q) * Math.sin(rad(cb.lng - ca.lng) / 2) ** 2;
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
  if (name === "tracker" && leafletMap) {
    setTimeout(() => { leafletMap.invalidateSize(); }, 50);
  }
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
    select.value = "";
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
  const baseNear = toCoord(near) || DEFAULT_NEAR;
  const data = await api("/api/eval/actors", {
    method: "POST",
    body: {riders: 3, restaurants: 1, customers: 1, near: baseNear, rider_capacity: 2},
  });
  const roles = ["riders", "restaurants", "customers"];
  const validItem = x => x && typeof x.id === "string" && x.id && typeof x.token === "string" && x.token;
  const validShape = roles.every(role => Array.isArray(data[role]) && data[role].length > 0 && data[role].every(validItem));
  if (!validShape) {
    throw new Error("Malformed actor response from /api/eval/actors — please try again.");
  }
  roles.forEach(role => {
    data[role].forEach((item, i) => {
      state[role].push({...item, coords: actorSpawnCoords(baseNear, i)});
    });
  });
  const firstRider = data.riders[0];
  const firstRest = data.restaurants[0];
  const firstCust = data.customers[0];
  const firstRiderCoords = actorSpawnCoords(baseNear, 0);
  selectedRider = firstRider.id;
  save();
  renderActors();
  $("customer").value = firstCust.id;
  $("restaurant").value = firstRest.id;
  $("rider").value = firstRider.id;
  $("rider-lat").value = firstRiderCoords.lat.toFixed(4);
  $("rider-lng").value = firstRiderCoords.lng.toFixed(4);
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
  if (riderAnimFrame) { cancelAnimationFrame(riderAnimFrame); riderAnimFrame = null; }
  lastRiderPos = null;
  lastRiderLeg = "";
  fittedOrderId = "";
  routeOrderId = "";
  activeLeg1 = null;
  activeLeg2 = null;
  if (pickupLineRemain) pickupLineRemain.setLatLngs([]);
  if (deliveryLineDone) deliveryLineDone.setLatLngs([]);
  if (deliveryLineRemain) deliveryLineRemain.setLatLngs([]);
  if (riderMarker) riderMarker.setOpacity(0);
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

/* Live Leaflet Street Map & Road-Following Routes */
function getOrderCoords(o) {
  const rest = toCoord(o && o.restaurant_location)
    || toCoord(o && actor("restaurants", o.restaurant_id)?.coords)
    || actorSpawnCoords(DEFAULT_NEAR, 0);
  const dest = toCoord(o && o.delivery_location) || DEFAULT_DEST;
  const riderLoc = toCoord(trackingData && trackingData.location);
  return {rest, dest, riderLoc};
}
function routeKey(a, b) {
  const ca = toCoord(a), cb = toCoord(b);
  if (!ca || !cb) return "";
  return `${ca.lat.toFixed(4)},${ca.lng.toFixed(4)}->${cb.lat.toFixed(4)},${cb.lng.toFixed(4)}`;
}
async function fetchRoadRoute(from, to, fallback) {
  const cFrom = toCoord(from), cTo = toCoord(to);
  const cleanFallback = Array.isArray(fallback) ? fallback.filter(isValidPair) : [];
  if (!cFrom || !cTo) return cleanFallback;
  const key = routeKey(cFrom, cTo);
  if (key && routeCache.has(key)) return routeCache.get(key);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 4000);
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${cFrom.lng},${cFrom.lat};${cTo.lng},${cTo.lat}?overview=full&geometries=geojson`;
    const res = await fetch(url, {signal: ctl.signal});
    if (!res.ok) throw new Error("OSRM HTTP " + res.status);
    const data = await res.json();
    const coords = data && data.routes && data.routes[0] && data.routes[0].geometry && data.routes[0].geometry.coordinates;
    if (Array.isArray(coords) && coords.length >= 2) {
      const latlngs = coords.filter(isValidPair).map(([lng, lat]) => [Number(lat), Number(lng)]);
      if (latlngs.length >= 2) {
        if (key) routeCache.set(key, latlngs);
        return latlngs;
      }
    }
  } catch (_) {
    // Fall back to pre-baked real Bengaluru street geometry when OSRM is unreachable/rate-limited.
  } finally {
    clearTimeout(timer);
  }
  const fb = cleanFallback.length >= 2 ? cleanFallback : [[cFrom.lat, cFrom.lng], [cTo.lat, cTo.lng]];
  if (key) routeCache.set(key, fb);
  return fb;
}
function bearingDeg(a, b) {
  if (!isValidPair(a) || !isValidPair(b)) return 0;
  const rad = x => x * Math.PI / 180;
  const dLng = rad(b[1] - a[1]);
  const p = rad(a[0]), q = rad(b[0]);
  const y = Math.sin(dLng) * Math.cos(q);
  const x = Math.cos(p) * Math.sin(q) - Math.sin(p) * Math.cos(q) * Math.cos(dLng);
  return ((Math.atan2(y, x) * 180 / Math.PI) + 360) % 360;
}
function routeLength(pts) {
  if (!Array.isArray(pts) || pts.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    if (!isValidPair(pts[i - 1]) || !isValidPair(pts[i])) continue;
    const d = haversineMeters({lat: pts[i - 1][0], lng: pts[i - 1][1]}, {lat: pts[i][0], lng: pts[i][1]});
    if (Number.isFinite(d)) total += d;
  }
  return total;
}
function sampleRoutePoints(pts, count) {
  const clean = Array.isArray(pts) ? pts.filter(isValidPair) : [];
  if (clean.length < 2 || count <= 1) return clean;
  const cum = [0];
  for (let i = 1; i < clean.length; i++) {
    const d = haversineMeters({lat: clean[i - 1][0], lng: clean[i - 1][1]}, {lat: clean[i][0], lng: clean[i][1]});
    cum.push(cum[i - 1] + (Number.isFinite(d) ? d : 0));
  }
  const total = cum[cum.length - 1];
  if (total === 0) return [clean[0], clean[clean.length - 1]];
  const out = [];
  for (let k = 0; k < count; k++) {
    const target = (total * k) / (count - 1);
    let idx = 1;
    while (idx < cum.length - 1 && cum[idx] < target) idx++;
    const segLen = cum[idx] - cum[idx - 1];
    const t = segLen > 0 ? Math.max(0, Math.min(1, (target - cum[idx - 1]) / segLen)) : 0;
    const p0 = clean[idx - 1], p1 = clean[idx];
    if (p0 && p1) out.push([p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t]);
  }
  return out;
}
function nearestIndexOnRoute(pts, loc) {
  const target = toCoord(loc);
  if (!Array.isArray(pts) || !pts.length || !target) return 0;
  let best = 0, bestDist = Infinity;
  for (let i = 0; i < pts.length; i++) {
    if (!isValidPair(pts[i])) continue;
    const d = haversineMeters({lat: pts[i][0], lng: pts[i][1]}, target);
    if (Number.isFinite(d) && d < bestDist) { bestDist = d; best = i; }
  }
  return best;
}
function makePinEl(kind, iconName, text) {
  const wrap = node("div", "lm-pin " + kind);
  const circle = node("div", "lm-pin-circle");
  circle.append(icon(iconName));
  wrap.append(circle, node("span", "lm-pin-label", text));
  return wrap;
}
function makeRiderEl() {
  const wrap = node("div", "lm-rider");
  wrap.append(node("span", "lm-rider-pulse"));
  const core = node("div", "lm-rider-core");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "lm-rider-arrow");
  svg.setAttribute("viewBox", "0 0 24 24");
  const arrow = document.createElementNS("http://www.w3.org/2000/svg", "path");
  arrow.setAttribute("d", "M12 3 20 20l-8-4-8 4Z");
  svg.append(arrow);
  core.append(svg);
  wrap.append(core);
  riderArrowEl = svg;
  return wrap;
}
function ensureLeafletMap(center) {
  if (!window.L) return null;
  const c = toCoord(center) || DEFAULT_NEAR;
  if (!leafletMap) {
    leafletMap = window.L.map("live-map", {
      center: [c.lat, c.lng],
      zoom: 14,
      zoomControl: true,
      scrollWheelZoom: true,
    });
    window.L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "© OpenStreetMap contributors",
      referrerPolicy: "strict-origin-when-cross-origin",
    }).addTo(leafletMap);
    pickupLineRemain = window.L.polyline([], {color: "#64748b", weight: 4, opacity: 0.78, dashArray: "7 8"}).addTo(leafletMap);
    deliveryLineRemain = window.L.polyline([], {color: "#475569", weight: 4.5, opacity: 0.65, dashArray: "8 8"}).addTo(leafletMap);
    deliveryLineDone = window.L.polyline([], {color: "#E23744", weight: 5, opacity: 0.96}).addTo(leafletMap);
  }
  return leafletMap;
}
function fitMapBounds(o) {
  if (!leafletMap || !o) return;
  const {rest, dest, riderLoc} = getOrderCoords(o);
  const pts = [[rest.lat, rest.lng], [dest.lat, dest.lng]];
  if (riderLoc) pts.push([riderLoc.lat, riderLoc.lng]);
  if (Array.isArray(activeLeg1)) pts.push(...activeLeg1.filter(isValidPair));
  if (Array.isArray(activeLeg2)) pts.push(...activeLeg2.filter(isValidPair));
  if (pts.length < 2) return;
  const bounds = window.L.latLngBounds(pts);
  if (bounds.isValid()) leafletMap.fitBounds(bounds, {padding: [56, 56], maxZoom: 16});
}
function animateRiderAlongRoute(legPts, startLoc, targetLoc, isDeliveryLeg) {
  const cleanLeg = Array.isArray(legPts) ? legPts.filter(isValidPair) : [];
  const target = toCoord(targetLoc);
  if (!riderMarker || cleanLeg.length < 2 || !target) return;
  if (riderAnimFrame) { cancelAnimationFrame(riderAnimFrame); riderAnimFrame = null; }
  const toIdx = nearestIndexOnRoute(cleanLeg, target);
  const start = toCoord(startLoc);
  const fromIdx = start ? nearestIndexOnRoute(cleanLeg, start) : toIdx;
  let path = [];
  if (fromIdx === toIdx) {
    path = [[target.lat, target.lng]];
  } else if (toIdx > fromIdx) {
    path = cleanLeg.slice(fromIdx, toIdx + 1);
  } else {
    path = cleanLeg.slice(toIdx, fromIdx + 1).reverse();
  }
  if (path.length < 2) {
    const pt = path[0] || [target.lat, target.lng];
    if (isValidPair(pt)) riderMarker.setLatLng(pt);
    const nextPt = cleanLeg[Math.min(cleanLeg.length - 1, toIdx + 1)];
    if (riderArrowEl && isValidPair(pt) && isValidPair(nextPt) && (nextPt[0] !== pt[0] || nextPt[1] !== pt[1])) {
      riderArrowEl.style.transform = `rotate(${bearingDeg(pt, nextPt).toFixed(1)}deg)`;
    }
    updateSplitLines(cleanLeg, toIdx, isDeliveryLeg);
    return;
  }
  const cum = [0];
  for (let i = 1; i < path.length; i++) {
    const d = haversineMeters({lat: path[i - 1][0], lng: path[i - 1][1]}, {lat: path[i][0], lng: path[i][1]});
    cum.push(cum[i - 1] + (Number.isFinite(d) ? d : 0));
  }
  const total = cum[cum.length - 1] || 1;
  const duration = 700;
  const t0 = performance.now();
  function frame(now) {
    if (!riderMarker) { riderAnimFrame = null; return; }
    const u = Math.min(1, (now - t0) / duration);
    const eased = 1 - Math.pow(1 - u, 3);
    const dist = total * eased;
    let i = 1;
    while (i < cum.length - 1 && cum[i] < dist) i++;
    const seg = cum[i] - cum[i - 1];
    const frac = seg > 0 ? Math.max(0, Math.min(1, (dist - cum[i - 1]) / seg)) : 1;
    const p0 = path[i - 1], p1 = path[i];
    if (!isValidPair(p0) || !isValidPair(p1)) { riderAnimFrame = null; return; }
    const cur = [p0[0] + (p1[0] - p0[0]) * frac, p0[1] + (p1[1] - p0[1]) * frac];
    riderMarker.setLatLng(cur);
    if (riderArrowEl && (p1[0] !== p0[0] || p1[1] !== p0[1])) {
      riderArrowEl.style.transform = `rotate(${bearingDeg(p0, p1).toFixed(1)}deg)`;
    }
    const curGlobalIdx = fromIdx + Math.round((toIdx - fromIdx) * eased);
    updateSplitLines(cleanLeg, curGlobalIdx, isDeliveryLeg, cur);
    if (u < 1) riderAnimFrame = requestAnimationFrame(frame);
    else riderAnimFrame = null;
  }
  riderAnimFrame = requestAnimationFrame(frame);
}
function updateSplitLines(legPts, idx, isDeliveryLeg, exactPt = null) {
  if (!pickupLineRemain || !deliveryLineDone || !deliveryLineRemain) return;
  const cleanLeg = Array.isArray(legPts) ? legPts.filter(isValidPair) : [];
  if (!cleanLeg.length) return;
  const clamped = Math.max(0, Math.min(cleanLeg.length - 1, idx));
  const donePart = cleanLeg.slice(0, clamped + 1);
  const remPart = cleanLeg.slice(clamped);
  if (isValidPair(exactPt)) {
    donePart.push(exactPt);
    remPart.unshift(exactPt);
  }
  if (isDeliveryLeg) {
    pickupLineRemain.setLatLngs([]);
    deliveryLineDone.setLatLngs(donePart);
    deliveryLineRemain.setLatLngs(remPart);
  } else {
    pickupLineRemain.setLatLngs(remPart);
    deliveryLineDone.setLatLngs(donePart);
    deliveryLineRemain.setLatLngs(Array.isArray(activeLeg2) ? activeLeg2.filter(isValidPair) : []);
  }
}
function ensureOrderRoutes(o, rest, dest, riderLoc) {
  if (routeOrderId !== o.id) {
    activeLeg1 = null;
    activeLeg2 = null;
    routeOrderId = o.id;
  }
  if (activeLeg2 || routeBusy) return;
  routeBusy = true;
  const nearDefaultRest = haversineMeters(rest, {lat: FALLBACK_LEG2[0][0], lng: FALLBACK_LEG2[0][1]}) < 1200;
  const nearDefaultDest = haversineMeters(dest, {lat: DEFAULT_DEST.lat, lng: DEFAULT_DEST.lng}) < 1200;
  const fallback2 = (nearDefaultRest && nearDefaultDest) ? FALLBACK_LEG2 : null;
  const pickupOrigin = riderLoc || DEFAULT_RIDER_START;
  const nearPickup = haversineMeters(pickupOrigin, DEFAULT_RIDER_START) < 1200;
  const fallback1 = (nearPickup && nearDefaultRest) ? FALLBACK_LEG1 : null;
  Promise.all([
    fetchRoadRoute(pickupOrigin, rest, fallback1),
    fetchRoadRoute(rest, dest, fallback2),
  ]).then(([leg1, leg2]) => {
    if (routeOrderId !== o.id) return;
    activeLeg1 = leg1;
    activeLeg2 = leg2;
    const cur = active();
    if (cur && cur.id === o.id) {
      renderMap(cur);
      if (fittedOrderId !== cur.id) {
        fitMapBounds(cur);
        fittedOrderId = cur.id;
      }
    }
  }).finally(() => { routeBusy = false; });
}
function renderMap(o) {
  if (!o || typeof o !== "object") return;
  const {rest, dest, riderLoc} = getOrderCoords(o);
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

  const leg1 = Array.isArray(activeLeg1) ? activeLeg1.filter(isValidPair) : [];
  const leg2 = Array.isArray(activeLeg2) ? activeLeg2.filter(isValidPair) : [];
  const isDelivery = o.status === "PICKED_UP" || o.status === "DELIVERED";
  const activeRoute = isDelivery ? leg2 : leg1;
  if (o.status === "DELIVERED") {
    $("map-distance-text").textContent = "Arrived";
  } else if (riderLoc) {
    const idx = nearestIndexOnRoute(activeRoute, riderLoc);
    const remPts = activeRoute.slice(idx);
    const dist = remPts.length >= 2 ? routeLength(remPts) : haversineMeters(riderLoc, isDelivery ? dest : rest);
    $("map-distance-text").textContent = formatDistance(dist) + (isDelivery ? " to customer" : " to kitchen");
  } else {
    const fullDist = leg2.length >= 2 ? routeLength(leg2) : haversineMeters(rest, dest);
    $("map-distance-text").textContent = formatDistance(fullDist).replace(" away", "") + " road route";
  }
  $("map-coords").textContent = riderLoc ? `${riderLoc.lat.toFixed(4)}, ${riderLoc.lng.toFixed(4)}` : "";

  const map = ensureLeafletMap(rest);
  if (!map) return;
  ensureOrderRoutes(o, rest, dest, riderLoc);

  if (!kitchenMarker) {
    kitchenMarker = window.L.marker([rest.lat, rest.lng], {
      icon: window.L.divIcon({className: "lm-marker-wrap", html: makePinEl("kitchen", "store", "Kitchen"), iconSize: [0, 0]}),
      zIndexOffset: 200,
    }).addTo(map);
  } else {
    kitchenMarker.setLatLng([rest.lat, rest.lng]);
  }
  if (!customerMarker) {
    customerMarker = window.L.marker([dest.lat, dest.lng], {
      icon: window.L.divIcon({className: "lm-marker-wrap", html: makePinEl("customer", "home", "Drop-off"), iconSize: [0, 0]}),
      zIndexOffset: 200,
    }).addTo(map);
  } else {
    customerMarker.setLatLng([dest.lat, dest.lng]);
  }

  if (o.status === "CANCELLED") {
    if (riderAnimFrame) { cancelAnimationFrame(riderAnimFrame); riderAnimFrame = null; }
    pickupLineRemain.setLatLngs([]);
    deliveryLineDone.setLatLngs([]);
    deliveryLineRemain.setLatLngs(leg2);
    if (riderMarker) riderMarker.setOpacity(0);
  } else if (o.status === "DELIVERED") {
    if (riderAnimFrame) { cancelAnimationFrame(riderAnimFrame); riderAnimFrame = null; }
    pickupLineRemain.setLatLngs([]);
    deliveryLineDone.setLatLngs(leg2);
    deliveryLineRemain.setLatLngs([]);
    if (riderMarker) {
      riderMarker.setLatLng([dest.lat, dest.lng]);
      riderMarker.setOpacity(1);
    }
  } else if (riderLoc) {
    if (!riderMarker) {
      riderMarker = window.L.marker([riderLoc.lat, riderLoc.lng], {
        icon: window.L.divIcon({className: "lm-marker-wrap", html: makeRiderEl(), iconSize: [0, 0]}),
        zIndexOffset: 500,
      }).addTo(map);
    }
    riderMarker.setOpacity(1);
    const legKey = isDelivery ? "delivery" : "pickup";
    const legPts = isDelivery ? (leg2.length >= 2 ? leg2 : [[rest.lat, rest.lng], [dest.lat, dest.lng]]) : (leg1.length >= 2 ? leg1 : [[riderLoc.lat, riderLoc.lng], [rest.lat, rest.lng]]);
    const moved = !lastRiderPos || lastRiderLeg !== legKey || haversineMeters(lastRiderPos, riderLoc) > 2;
    if (moved) {
      animateRiderAlongRoute(legPts, lastRiderLeg === legKey ? lastRiderPos : null, riderLoc, isDelivery);
      lastRiderPos = riderLoc;
      lastRiderLeg = legKey;
    }
  } else {
    pickupLineRemain.setLatLngs(leg1);
    deliveryLineDone.setLatLngs([]);
    deliveryLineRemain.setLatLngs(leg2);
    if (riderMarker) riderMarker.setOpacity(0);
  }

  if (fittedOrderId !== o.id && leg2.length >= 2) {
    fitMapBounds(o);
    fittedOrderId = o.id;
  }
  if (activeTab === "tracker") {
    setTimeout(() => { if (leafletMap) leafletMap.invalidateSize(); }, 60);
  }
}
$("map-recenter").addEventListener("click", () => {
  const o = active();
  if (o) fitMapBounds(o);
});
window.addEventListener("resize", () => { if (leafletMap) leafletMap.invalidateSize(); });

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
  const tLoc = toCoord(track.location);
  if (tLoc) riderText += " · " + tLoc.lat.toFixed(4) + ", " + tLoc.lng.toFixed(4);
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
  if (riderAnimFrame) { cancelAnimationFrame(riderAnimFrame); riderAnimFrame = null; }
  lastRiderPos = null;
  lastRiderLeg = "";
  fittedOrderId = "";
  routeOrderId = "";
  activeLeg1 = null;
  activeLeg2 = null;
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
  if (!o || !data || typeof data !== "object") return;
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

    // Keep rider(s) fresh and online near 100 Feet Road Indiranagar before dispatch.
    await Promise.all(state.riders.slice(0, 3).map((r, i) => {
      const start = {lat: DEFAULT_RIDER_START.lat + i * 0.0004, lng: DEFAULT_RIDER_START.lng + i * 0.0002};
      return api("/api/riders/" + r.id + "/location", {method: "POST", token: r.token, body: start, signal}).catch(() => {});
    }));
    o.restaurant_location = restLoc;
    o.delivery_location = destLoc;
    state.orders.push(o);
    selectOrder(o.id);

    // Fetch real Bengaluru road geometry from OSRM (with pre-baked real street fallback).
    const [pickupRoad, deliveryRoad] = await Promise.all([
      fetchRoadRoute(DEFAULT_RIDER_START, restLoc, FALLBACK_LEG1),
      fetchRoadRoute(restLoc, destLoc, FALLBACK_LEG2),
    ]);
    activeLeg1 = pickupRoad;
    activeLeg2 = deliveryRoad;
    routeOrderId = o.id;
    fittedOrderId = "";
    renderMap(o);
    await sleep(550, signal);

    setDemoUI(true, "Step 3/6 · Verifying payment webhook", "Signing HMAC-SHA256 payment.succeeded event…", 34);
    await pay(o, {signal, quiet: true});
    await sleep(550, signal);

    setDemoUI(true, "Step 4/6 · Restaurant preparing order", "Transitioning PLACED → ACCEPTED → READY…", 46);
    await transition(o, "ACCEPTED", {signal, quiet: true});
    await sleep(600, signal);
    await transition(o, "READY", {signal, quiet: true});

    setDemoUI(true, "Step 5/6 · Dispatching nearest rider", "Waiting for async queue worker offer…", 56);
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

    // Approach Kitchen strictly along real 100 Feet Road Indiranagar waypoints
    const leg1Pings = sampleRoutePoints(pickupRoad, 4).filter(isValidPair);
    for (let i = 0; i < leg1Pings.length; i++) {
      const [lat, lng] = leg1Pings[i];
      setDemoUI(true, "Step 6/6 · Heading to kitchen", `Following Indiranagar roads (${i + 1}/${leg1Pings.length})…`, 60 + ((i + 1) / leg1Pings.length) * 12);
      await api("/api/riders/" + matchedRider.id + "/location", {method: "POST", token: matchedRider.token, body: {lat, lng}, signal});
      await sleep(950, signal);
    }

    await transition(o, "PICKED_UP", {signal, quiet: true});

    // Ride from Indiranagar Kitchen to Ulsoor/Trinity Drop-off strictly along real Bengaluru roads
    const leg2Pings = sampleRoutePoints(deliveryRoad, 9).filter(isValidPair);
    for (let i = 1; i < leg2Pings.length; i++) {
      const [lat, lng] = leg2Pings[i];
      setDemoUI(true, "Step 6/6 · Out for delivery", `Streaming road-snapped SSE pings (${i}/${leg2Pings.length - 1})…`, 73 + (i / (leg2Pings.length - 1)) * 24);
      await api("/api/riders/" + matchedRider.id + "/location", {method: "POST", token: matchedRider.token, body: {lat, lng}, signal});
      await sleep(950, signal);
    }

    await transition(o, "DELIVERED", {signal, quiet: true});
    setDemoUI(true, "Demo complete!", "Order delivered along real Bengaluru roads.", 100);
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
      counts.set(rider.id, Array.isArray(data.offers) ? data.offers.length : 0);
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
