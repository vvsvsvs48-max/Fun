import { BleClient } from "@capacitor-community/bluetooth-le";
import { Geolocation } from "@capacitor/geolocation";

const STORAGE_KEY = "stridelink_activities_v1";
const STRAVA_KEY = "stridelink_strava_v1";

const HR_SERVICE = "0000180d-0000-1000-8000-00805f9b34fb";
const HR_CHAR = "00002a37-0000-1000-8000-00805f9b34fb";
const BATT_SERVICE = "0000180f-0000-1000-8000-00805f9b34fb";
const BATT_CHAR = "00002a19-0000-1000-8000-00805f9b34fb";
const NUS_SERVICE = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
const NUS_TX = "6e400003-b5a3-f393-e0a9-e50e24dcca9e";
const MOYOUNG_SERVICE = "0000fee7-0000-1000-8000-00805f9b34fb";

let activities = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
let selectedSport = "Run";
let watchGeoId = null;
let timerInterval = null;
let currentPoints = [];
let totalMeters = 0;
let startTimeMs = 0;

let connectedDevice = null;
let currentWatchHr = null;

let map = null;
let routePolyline = null;
let userMarker = null;

function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.style.display = "block";
  clearTimeout(el._t);
  el._t = setTimeout(() => { el.style.display = "none"; }, 3200);
}

function saveActivities() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(activities));
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function switchTab(tab, btn) {
  document.querySelectorAll(".page").forEach((p) => p.classList.remove("active"));
  document.getElementById("page-" + tab).classList.add("active");
  document.querySelectorAll("nav button").forEach((b) => b.classList.remove("active"));
  btn.classList.add("active");
  if (tab === "record") {
    initMap();
    setTimeout(() => { if (map) map.invalidateSize(); }, 150);
  }
}

async function initMap() {
  if (map || typeof L === "undefined") return;
  map = L.map("live-map").setView([20.5937, 78.9629], 5);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: "© OpenStreetMap" }).addTo(map);
  routePolyline = L.polyline([], { color: "#FC4C02", weight: 5 }).addTo(map);
  try {
    await Geolocation.requestPermissions();
    const pos = await Geolocation.getCurrentPosition({ enableHighAccuracy: true });
    const ll = [pos.coords.latitude, pos.coords.longitude];
    map.setView(ll, 16);
    userMarker = L.circleMarker(ll, { radius: 7, color: "#16A34A", fillOpacity: 1 }).addTo(map);
  } catch {}
}

async function startWorkout() {
  try {
    await Geolocation.requestPermissions();
  } catch (e) {
    toast("Location permission required: " + e.message);
    return;
  }

  initMap();
  currentPoints = [];
  totalMeters = 0;
  startTimeMs = Date.now();
  if (routePolyline) routePolyline.setLatLngs([]);

  document.getElementById("pre-record-controls").style.display = "none";
  document.getElementById("btn-start").style.display = "none";
  document.getElementById("btn-stop").style.display = "block";
  timerInterval = setInterval(updateLiveHud, 1000);

  watchGeoId = await Geolocation.watchPosition(
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 2000 },
    (pos, err) => {
      if (err || !pos) return;
      if (pos.coords.accuracy > 35) return;

      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      const ele = pos.coords.altitude || 0;

      if (currentPoints.length > 0) {
        const prev = currentPoints[currentPoints.length - 1];
        totalMeters += haversineMeters(prev.lat, prev.lng, lat, lng);
      }

      currentPoints.push({ lat, lng, ele, hr: currentWatchHr, time: new Date().toISOString() });

      if (map && routePolyline) {
        routePolyline.addLatLng([lat, lng]);
        if (userMarker) userMarker.setLatLng([lat, lng]);
        else userMarker = L.circleMarker([lat, lng], { radius: 7, color: "#16A34A", fillOpacity: 1 }).addTo(map);
        map.panTo([lat, lng]);
      }
      document.getElementById("sync-pts").textContent = currentPoints.length;
      updateLiveHud();
    }
  );
  toast("Workout started");
}

function updateLiveHud() {
  const secs = Math.floor((Date.now() - startTimeMs) / 1000);
  const mm = String(Math.floor(secs / 60)).padStart(2, "0");
  const ss = String(secs % 60).padStart(2, "0");
  document.getElementById("live-time").textContent = `${mm}:${ss}`;

  const km = totalMeters / 1000;
  document.getElementById("live-km").textContent = km.toFixed(2);
  if (km > 0.02) {
    const paceSecs = secs / km;
    document.getElementById("live-pace").textContent = `${Math.floor(paceSecs / 60)}:${String(Math.floor(paceSecs % 60)).padStart(2, "0")}/km`;
  }
  document.getElementById("live-hr").textContent = currentWatchHr ? `${currentWatchHr} bpm` : "-- bpm";
}

async function stopWorkout() {
  if (watchGeoId !== null) {
    await Geolocation.clearWatch({ id: watchGeoId });
    watchGeoId = null;
  }
  clearInterval(timerInterval);

  const title = document.getElementById("workout-title").value.trim() || `${selectedSport} Activity`;
  const durationSecs = Math.max(1, Math.floor((Date.now() - startTimeMs) / 1000));
  const hrs = currentPoints.map((p) => p.hr).filter(Boolean);
  const avgHr = hrs.length ? Math.round(hrs.reduce((a, b) => a + b, 0) / hrs.length) : null;

  activities.unshift({
    id: String(Date.now()),
    title,
    sport: selectedSport,
    source: connectedDevice ? `Phone GPS + ${connectedDevice.name || "Watch"}` : "Phone GPS",
    startTime: new Date(startTimeMs).toISOString(),
    endTime: new Date().toISOString(),
    durationSecs,
    distanceMeters: totalMeters,
    avgHr,
    points: currentPoints,
    kudos: 0,
    liked: false,
    stravaId: null
  });
  saveActivities();

  document.getElementById("pre-record-controls").style.display = "block";
  document.getElementById("btn-start").style.display = "block";
  document.getElementById("btn-stop").style.display = "none";
  document.getElementById("live-km").textContent = "0.00";
  document.getElementById("live-time").textContent = "00:00";
  document.getElementById("live-pace").textContent = "--:--";

  renderFeed();
  switchTab("feed", document.getElementById("nav-feed"));
  toast("Workout saved!");
}

// Native Capacitor BLE for boAt & GoBoult inside APK
async function connectWatch() {
  try {
    await BleClient.initialize({ androidNeverForLocation: true });
    const device = await BleClient.requestDevice({
      optionalServices: [HR_SERVICE, BATT_SERVICE, NUS_SERVICE, MOYOUNG_SERVICE]
    });

    await BleClient.connect(device.deviceId, () => onWatchDisconnected());
    connectedDevice = device;

    const watchName = device.name || "Smartwatch";
    document.getElementById("header-watch-badge").textContent = watchName;
    document.getElementById("header-watch-badge").classList.add("connected");
    document.getElementById("ble-status-pill").textContent = watchName;
    document.getElementById("ble-status-pill").classList.add("connected");
    document.getElementById("btn-disconnect-watch").style.display = "inline-flex";
    document.getElementById("watch-telemetry").style.display = "block";

    try {
      await BleClient.startNotifications(device.deviceId, HR_SERVICE, HR_CHAR, (dv) => {
        const is16Bit = (dv.getUint8(0) & 0x01) !== 0;
        const bpm = is16Bit ? dv.getUint16(1, true) : dv.getUint8(1);
        if (bpm >= 30 && bpm <= 240) {
          currentWatchHr = bpm;
          document.getElementById("sync-hr").textContent = `${bpm} bpm`;
          document.getElementById("live-hr").textContent = `${bpm} bpm`;
        }
      });
    } catch {}

    try {
      const battDv = await BleClient.read(device.deviceId, BATT_SERVICE, BATT_CHAR);
      document.getElementById("sync-batt").textContent = battDv.getUint8(0) + "%";
    } catch {}

    try {
      await BleClient.startNotifications(device.deviceId, NUS_SERVICE, NUS_TX, (dv) => {
        const bytes = new Uint8Array(dv.buffer);
        const hex = Array.from(bytes).map((b) => b.toString(16).padStart(2, "0").toUpperCase()).join(" ");
        document.getElementById("uart-log").textContent = "UART: " + hex;
      });
    } catch {}

    toast(`Connected to ${watchName}`);
  } catch (err) {
    toast("BLE: " + (err.message || err));
  }
}

async function disconnectWatch() {
  if (connectedDevice) {
    try { await BleClient.disconnect(connectedDevice.deviceId); } catch {}
  }
  onWatchDisconnected();
}

function onWatchDisconnected() {
  connectedDevice = null;
  currentWatchHr = null;
  document.getElementById("header-watch-badge").textContent = "No Watch";
  document.getElementById("header-watch-badge").classList.remove("connected");
  document.getElementById("ble-status-pill").textContent = "Disconnected";
  document.getElementById("ble-status-pill").classList.remove("connected");
  document.getElementById("btn-disconnect-watch").style.display = "none";
}

function buildGpx(act) {
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const ptsXml = (act.points || []).map((p) => {
    const hrXml = p.hr
      ? `<extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>${p.hr}</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions>`
      : "";
    return `      <trkpt lat="${p.lat}" lon="${p.lng}"><ele>${(p.ele || 0).toFixed(1)}</ele><time>${p.time}</time>${hrXml}</trkpt>`;
  }).join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="StrideLink-APK"
  xmlns="http://www.topografix.com/GPX/1/1"
  xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">
  <trk><name>${esc(act.title)}</name><type>${esc(act.sport)}</type><trkseg>\n${ptsXml}\n  </trkseg></trk>\n</gpx>`;
}

function downloadGpx(id) {
  const act = activities.find((a) => a.id === id);
  if (!act || !act.points.length) return toast("No GPS points to export");
  const blob = new Blob([buildGpx(act)], { type: "application/gpx+xml" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${act.title.replace(/\s+/g, "_")}.gpx`;
  a.click();
  URL.revokeObjectURL(url);
}

function handleGpxImport(ev) {
  const file = ev.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const doc = new DOMParser().parseFromString(reader.result, "text/xml");
    const trkpts = Array.from(doc.querySelectorAll("trkpt"));
    if (!trkpts.length) return toast("No trackpoints in GPX");

    let dist = 0;
    const pts = trkpts.map((el, i) => {
      const lat = parseFloat(el.getAttribute("lat"));
      const lng = parseFloat(el.getAttribute("lon"));
      const ele = parseFloat(el.querySelector("ele")?.textContent || "0");
      const time = el.querySelector("time")?.textContent || new Date().toISOString();
      if (i > 0) dist += haversineMeters(parseFloat(trkpts[i - 1].getAttribute("lat")), parseFloat(trkpts[i - 1].getAttribute("lon")), lat, lng);
      return { lat, lng, ele, time, hr: null };
    });

    activities.unshift({
      id: String(Date.now()),
      title: doc.querySelector("trk > name")?.textContent || file.name.replace(".gpx", ""),
      sport: "Run",
      source: "Imported GPX",
      startTime: pts[0].time,
      endTime: pts[pts.length - 1].time,
      durationSecs: Math.max(1, Math.floor((new Date(pts[pts.length - 1].time) - new Date(pts[0].time)) / 1000)),
      distanceMeters: dist,
      avgHr: null,
      points: pts,
      kudos: 0,
      liked: false,
      stravaId: null
    });
    saveActivities();
    renderFeed();
    toast("GPX imported!");
  };
  reader.readAsText(file);
}

function loadStravaState() {
  const s = JSON.parse(localStorage.getItem(STRAVA_KEY) || "{}");
  if (s.clientId) document.getElementById("strava-client-id").value = s.clientId;
  if (s.clientSecret) document.getElementById("strava-client-secret").value = s.clientSecret;
  const connected = Boolean(s.accessToken);
  document.getElementById("strava-status-pill").textContent = connected ? "Connected" : "Not Connected";
  document.getElementById("strava-status-pill").classList.toggle("connected", connected);
  document.getElementById("btn-strava-connect").style.display = connected ? "none" : "inline-flex";
  document.getElementById("btn-strava-disconnect").style.display = connected ? "inline-flex" : "none";
}

function connectStrava() {
  const clientId = document.getElementById("strava-client-id").value.trim();
  const clientSecret = document.getElementById("strava-client-secret").value.trim();
  if (!clientId || !clientSecret) return toast("Enter Strava Client ID & Secret");
  localStorage.setItem(STRAVA_KEY, JSON.stringify({ clientId, clientSecret }));
  const redirectUri = window.location.origin + window.location.pathname;
  window.location.href = `https://www.strava.com/oauth/authorize?client_id=${encodeURIComponent(clientId)}&response_type=code&redirect_uri=${encodeURIComponent(redirectUri)}&approval_prompt=auto&scope=read,activity:write`;
}

async function checkStravaOAuthCallback() {
  const code = new URLSearchParams(window.location.search).get("code");
  if (!code) return;
  const s = JSON.parse(localStorage.getItem(STRAVA_KEY) || "{}");
  if (!s.clientId || !s.clientSecret) return;
  try {
    const res = await fetch("https://www.strava.com/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_id: s.clientId, client_secret: s.clientSecret, code, grant_type: "authorization_code" })
    });
    const data = await res.json();
    if (data.access_token) {
      localStorage.setItem(STRAVA_KEY, JSON.stringify({ ...s, accessToken: data.access_token, refreshToken: data.refresh_token, expiresAt: data.expires_at }));
      window.history.replaceState({}, document.title, window.location.pathname);
      loadStravaState();
      toast("Strava connected!");
    }
  } catch (e) { toast("OAuth failed: " + e.message); }
}

function disconnectStrava() {
  const s = JSON.parse(localStorage.getItem(STRAVA_KEY) || "{}");
  if (s.accessToken) fetch(`https://www.strava.com/oauth/revoke?token=${encodeURIComponent(s.accessToken)}`, { method: "POST" }).catch(() => {});
  localStorage.setItem(STRAVA_KEY, JSON.stringify({ clientId: s.clientId, clientSecret: s.clientSecret }));
  loadStravaState();
  toast("Disconnected from Strava");
}

async function pushToStrava(id) {
  const act = activities.find((a) => a.id === id);
  const s = JSON.parse(localStorage.getItem(STRAVA_KEY) || "{}");
  if (!s.accessToken) return toast("Connect Strava first");
  if (!act || !act.points.length) return toast("Activity needs GPS points");
  toast("Uploading to Strava...");
  const form = new FormData();
  form.append("file", new Blob([buildGpx(act)], { type: "application/gpx+xml" }), "activity.gpx");
  form.append("data_type", "gpx");
  form.append("name", act.title);
  form.append("sport_type", act.sport);
  try {
    const res = await fetch("https://www.strava.com/api/v3/uploads", {
      method: "POST",
      headers: { Authorization: `Bearer ${s.accessToken}` },
      body: form
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message || "Upload failed");
    act.stravaId = data.id;
    saveActivities();
    renderFeed();
    toast("Uploaded to Strava!");
  } catch (e) { toast("Strava error: " + e.message); }
}

function buildRouteSvg(points) {
  if (!points || points.length < 2) return "";
  const lats = points.map((p) => p.lat), lngs = points.map((p) => p.lng);
  const minLat = Math.min(...lats), maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
  const latSpan = Math.max(1e-6, maxLat - minLat), lngSpan = Math.max(1e-6, maxLng - minLng);
  const w = 300, h = 100, pad = 10;
  const coords = points.map((p) => `${(pad + ((p.lng - minLng) / lngSpan) * (w - pad * 2)).toFixed(1)},${(h - pad - ((p.lat - minLat) / latSpan) * (h - pad * 2)).toFixed(1)}`).join(" ");
  return `<svg class="route-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><polyline fill="none" stroke="#FC4C02" stroke-width="3" stroke-linecap="round" points="${coords}" /></svg>`;
}

function renderFeed() {
  const container = document.getElementById("feed-list");
  if (!activities.length) {
    container.innerHTML = `<div class="card" style="text-align:center; padding:32px;"><p style="font-weight:700;">No workouts yet</p><p class="muted">Tap Record or pair your boAt/GoBoult watch in Watch & Sync.</p></div>`;
    return;
  }
  container.innerHTML = activities.map((a) => {
    const mins = Math.floor(a.durationSecs / 60);
    const secs = String(a.durationSecs % 60).padStart(2, "0");
    return `
      <div class="card">
        <div class="row-between">
          <div><div style="font-weight:700;">${a.title}</div><div class="muted">${a.sport} • ${a.source}</div></div>
          <span class="pill">${new Date(a.startTime).toLocaleDateString()}</span>
        </div>
        <div class="stats-row">
          <div><div class="stat-label">Distance</div><div class="stat-val">${(a.distanceMeters / 1000).toFixed(2)} km</div></div>
          <div><div class="stat-label">Time</div><div class="stat-val">${mins}:${secs}</div></div>
          <div><div class="stat-label">Avg HR</div><div class="stat-val">${a.avgHr ? a.avgHr + " bpm" : "--"}</div></div>
        </div>
        ${buildRouteSvg(a.points)}
        <div class="row-between" style="margin-top:8px;">
          <button class="btn btn-outline btn-sm" data-kudos="${a.id}">${a.liked ? "🧡" : "🤍"} ${a.kudos} Kudos</button>
          <div style="display:flex; gap:6px;">
            <button class="btn btn-outline btn-sm" data-gpx="${a.id}">Export .GPX</button>
            ${a.stravaId ? `<span class="pill connected">On Strava</span>` : `<button class="btn btn-primary btn-sm" data-strava="${a.id}">Push Strava</button>`}
          </div>
        </div>
      </div>`;
  }).join("");
}

// Wire Event Listeners
document.getElementById("nav-feed").addEventListener("click", (e) => switchTab("feed", e.currentTarget));
document.getElementById("nav-record").addEventListener("click", (e) => switchTab("record", e.currentTarget));
document.getElementById("nav-sync").addEventListener("click", (e) => switchTab("sync", e.currentTarget));

document.querySelectorAll("#sport-chips .chip").forEach((c) => {
  c.addEventListener("click", () => {
    document.querySelectorAll("#sport-chips .chip").forEach((x) => x.classList.remove("selected"));
    c.classList.add("selected");
    selectedSport = c.dataset.sport;
  });
});

document.getElementById("btn-start").addEventListener("click", startWorkout);
document.getElementById("btn-stop").addEventListener("click", stopWorkout);
document.getElementById("btn-scan-watch").addEventListener("click", connectWatch);
document.getElementById("btn-disconnect-watch").addEventListener("click", disconnectWatch);
document.getElementById("btn-strava-connect").addEventListener("click", connectStrava);
document.getElementById("btn-strava-disconnect").addEventListener("click", disconnectStrava);
document.getElementById("btn-import-gpx").addEventListener("click", () => document.getElementById("gpx-file-input").click());
document.getElementById("gpx-file-input").addEventListener("change", handleGpxImport);

document.getElementById("feed-list").addEventListener("click", (e) => {
  const kudosId = e.target.closest("[data-kudos]")?.dataset.kudos;
  const gpxId = e.target.closest("[data-gpx]")?.dataset.gpx;
  const stravaId = e.target.closest("[data-strava]")?.dataset.strava;
  if (kudosId) {
    const a = activities.find((x) => x.id === kudosId);
    if (a) { a.liked = !a.liked; a.kudos += a.liked ? 1 : -1; saveActivities(); renderFeed(); }
  } else if (gpxId) {
    downloadGpx(gpxId);
  } else if (stravaId) {
    pushToStrava(stravaId);
  }
});

loadStravaState();
checkStravaOAuthCallback();
renderFeed();