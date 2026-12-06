// ichil.ir — IP lookup on Cloudflare Workers.
//   curl ichil.ir          -> your IP, nothing else
//   curl ichil.ir/ip       -> same, from any client (CORS enabled)
//   browser                -> Persian info page (RTL, no blocking assets)
//   /detail  (or /json)    -> everything as JSON
//
// NOTE: the IP shown is the address Cloudflare sees on the TCP connection
// (CF-Connecting-IP). If your traffic leaves through a VPN, proxy, tunnel or
// carrier NAT, that exit address is what any website will see, and what this
// page shows. The page tells the visitor when it suspects that.

const TEXT = "text/plain; charset=utf-8";
const HTML = "text/html; charset=utf-8";
const JSON_TYPE = "application/json; charset=utf-8";

// Font: a 51 KB Persian subset of Vazirmatn (OFL, weights 400-700) is embedded at
// the bottom of this file and served from the Worker itself, so there is no CDN
// request at all, which matters on Iranian networks. The page loads it only after
// everything else has finished.

const BASE_HEADERS = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "access-control-allow-origin": "*", // any site may fetch() the visitor's IP, like ifconfig.me
};

// Never echo these back, even to the sender (screenshots happen)
const SECRET_HEADERS = new Set(["cookie", "authorization", "proxy-authorization"]);

const CONTINENTS = {
  AF: "آفریقا", AN: "جنوبگان", AS: "آسیا", EU: "اروپا",
  NA: "آمریکای شمالی", OC: "اقیانوسیه", SA: "آمریکای جنوبی", T1: "شبکه Tor",
};

let regionNames;
try { regionNames = new Intl.DisplayNames(["fa"], { type: "region" }); } catch { /* fall back to codes */ }
const faCountry = (cc) => {
  try { const n = regionNames?.of(cc); return n && n !== cc ? `${n} (${cc})` : cc; } catch { return cc; }
};

const flag = (cc) =>
  /^[A-Z]{2}$/.test(cc ?? "") ? String.fromCodePoint(...[...cc].map((c) => 0x1f1a5 + c.charCodeAt(0))) : "";

// Detail panels: each field is [key, Persian label, icon, optional]
const SECTIONS = [
  { title: "شبکه", tid: "t-net", icon: "wifi", fields: [
    ["ip", "IP", "globe"], ["asn", "ASN", "hash"], ["asOrganization", "Organization", "building"],
    ["colo", "Cloudflare Colo", "server"], ["rtt", "TCP RTT", "bolt"],
    ["httpProtocol", "HTTP", "swap"], ["tlsVersion", "TLS", "lock"],
  ] },
  { title: "موقعیت تقریبی", tid: "t-loc", icon: "pin", clock: true, fields: [
    ["country", "کشور", "flag"], ["region", "استان / ناحیه", "map"], ["city", "شهر", "city"],
    ["postalCode", "کد پستی", "mail"], ["continent", "قاره", "layers"],
    ["latitude", "عرض جغرافیایی", "lat"], ["longitude", "طول جغرافیایی", "lon"], ["timezone", "منطقه زمانی", "clock"],
  ] },
  { title: "دستگاه و درخواست", icon: "monitor", cls: "wide", fields: [
    ["user_agent", "User\u2011Agent", "monitor"], ["accept_language", "Accept\u2011Language", "translate"],
    ["forwarded_for", "X\u2011Forwarded\u2011For", "swap", true], ["via", "Via", "swap", true],
    ["ray", "Ray ID", "hash"],
  ] },
];

const ICONS = {
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9s1.3-6.3 3.8-9z"/>',
  hash: '<path d="M5 9h14M5 15h14M10 4 8 20M16 4l-2 16"/>',
  building: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 7h.01M15 7h.01M9 11h.01M15 11h.01M9 15h.01M15 15h.01M10 21v-3h4v3"/>',
  server: '<rect x="3" y="3" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 6.5h.01M7 17.5h.01"/>',
  flag: '<path d="M5 21V4"/><path d="M5 4h12l-2.5 4L17 12H5"/>',
  map: '<path d="M3 6.5 9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20z"/><path d="M9 4v13.5M15 6.5V20"/>',
  city: '<path d="M3 21h18M6 21V8l6-4 6 4v13"/><path d="M10 21v-5h4v5M10 11h.01M14 11h.01"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5z"/><path d="m3 13 9 5 9-5"/>',
  lat: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M5 7.5h14M5 16.5h14"/>',
  lon: '<circle cx="12" cy="12" r="9"/><path d="M12 3v18M8.5 4.5c-1.8 4.5-1.8 10.5 0 15M15.5 4.5c1.8 4.5 1.8 10.5 0 15"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  swap: '<path d="M4 8h14l-3.5-3.5M20 16H6l3.5 3.5"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  monitor: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  translate: '<path d="M4 6h10M9 4v2M6 6c.5 3.5 3 6.5 7 8M12 6c-.5 3.5-3.5 6.5-8 8.5"/><path d="m13 20 4-9 4 9M14.5 17h5"/>',
  wifi: '<path d="M2 9a15 15 0 0 1 20 0M5.5 12.5a10 10 0 0 1 13 0M9 16a5 5 0 0 1 6 0M12 19.5h.01"/>',
  pin: '<path d="M12 21s7-5.5 7-11a7 7 0 1 0-14 0c0 5.5 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
  braces: '<path d="M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5a2 2 0 0 0 2 2h1M16 3h1a2 2 0 0 1 2 2v5a2 2 0 0 0 2 2 2 2 0 0 0-2 2v5a2 2 0 0 1-2 2h-1"/>',
  external: '<path d="M7 17 17 7M8 7h9v9"/>',
  terminal: '<path d="m5 8 5 4-5 4M13 17h6"/>',
  bolt: '<path d="M13 3 5 14h6l-1 7 8-11h-6z"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
};

const esc0 = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const esc = (v) => (v === null || v === undefined || v === "" ? "—" : esc0(v));

function collect(request) {
  const cf = request.cf ?? {};
  const h = request.headers;
  const n = (v) => (v === undefined || v === null || v === "" ? null : v);
  const ip = n(h.get("CF-Connecting-IP"));
  return {
    ip,
    ip_version: ip ? (ip.includes(":") ? "IPv6" : "IPv4") : null,
    country: n(cf.country),
    region: n(cf.region),
    city: n(cf.city),
    postalCode: n(cf.postalCode),
    continent: n(cf.continent),
    latitude: n(cf.latitude),
    longitude: n(cf.longitude),
    timezone: n(cf.timezone),
    asn: n(cf.asn),
    asOrganization: n(cf.asOrganization),
    colo: n(cf.colo),
    rtt: n(cf.clientTcpRtt || cf.clientQuicRtt || null),
    httpProtocol: n(cf.httpProtocol),
    tlsVersion: n(cf.tlsVersion),
    user_agent: n(h.get("User-Agent")),
    accept_language: n(h.get("Accept-Language")),
    forwarded_for: n(h.get("X-Forwarded-For")),
    via: n(h.get("Via")),
    ray: n(h.get("CF-Ray")),
    headers: Object.fromEntries(
      [...h]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, SECRET_HEADERS.has(k) ? "[redacted]" : v]),
    ),
  };
}

// ---------------------------------------------------------------------------
// Page assets. Everything is inline, no external requests, no blocking font.
// ---------------------------------------------------------------------------

const CSS = `
:root{color-scheme:dark light;
  --bg:#0a1020;--panel:#0f1831;--ink:#ecf1ff;--mute:#9aa7c9;--line:#1f2d55;
  --tq:#2fd4c0;--sf:#f4b942;--on:#052723;
  --tile:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64' fill='none' stroke='%23ffffff' stroke-opacity='.07'%3E%3Crect x='14' y='14' width='36' height='36'/%3E%3Crect x='14' y='14' width='36' height='36' transform='rotate(45 32 32)'/%3E%3C/svg%3E");
  --font:system-ui,-apple-system,"SF Arabic","Segoe UI","Noto Sans Arabic",Tahoma,"Helvetica Neue",Arial,sans-serif}
@media(prefers-color-scheme:light){:root{
  --bg:#f2f5fa;--panel:#fff;--ink:#0d1a3b;--mute:#566385;--line:#d6deee;--tq:#0b9a89;--sf:#a86b00;--on:#fff;
  --tile:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64' fill='none' stroke='%230d1a3b' stroke-opacity='.07'%3E%3Crect x='14' y='14' width='36' height='36'/%3E%3Crect x='14' y='14' width='36' height='36' transform='rotate(45 32 32)'/%3E%3C/svg%3E")}}
html.vz{--font:Vazirmatn,system-ui,-apple-system,"SF Arabic","Segoe UI","Noto Sans Arabic",Tahoma,sans-serif}
*{box-sizing:border-box;margin:0}
html{-webkit-text-size-adjust:100%}
body{min-height:100vh;background:var(--bg) var(--tile);color:var(--ink);font:400 16px/1.85 var(--font);overflow-x:hidden;-webkit-font-smoothing:antialiased}
body::before{content:"";position:fixed;inset:0;z-index:-1;pointer-events:none;background:radial-gradient(ellipse 90% 50% at 50% 0,transparent 0,var(--bg) 100%)}
::selection{background:color-mix(in srgb,var(--tq) 40%,transparent)}
main{max-width:980px;margin:auto;padding:clamp(16px,4vw,36px) clamp(14px,4vw,28px) 48px}
.ico{width:18px;height:18px;flex:none;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.sprite{position:absolute;width:0;height:0}
.top{display:flex;align-items:center;justify-content:space-between;gap:12px}
.logo{display:inline-flex;align-items:center;gap:10px;color:inherit;text-decoration:none;font-weight:700;font-size:20px;direction:ltr}
.mark{display:grid;place-items:center;width:32px;height:32px;border-radius:10px;background:var(--tq);color:var(--on);font-weight:800;font-size:19px;line-height:1}
.logo i{font-style:normal;color:var(--mute);font-weight:500}
.toplink{color:var(--mute);font-size:14px;text-decoration:none;display:inline-flex;gap:6px;align-items:center}
.toplink:hover{color:var(--tq)}
.hero{padding:clamp(36px,8vw,76px) 0 8px;text-align:center}
.lead{color:var(--mute);font-size:17px}
.ip{margin:4px auto 0;max-width:100%;direction:ltr;unicode-bidi:isolate;overflow-wrap:anywhere;font-weight:700;font-size:clamp(34px,9.5vw,84px);line-height:1.15;
  letter-spacing:-.02em;font-variant-numeric:tabular-nums;animation:in .6s ease-out both}
.ip i{font-style:normal;color:var(--tq);font-weight:400;padding-inline:.03em}
.ip.long{font-size:clamp(22px,5vw,44px);letter-spacing:0}
.where{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:center;margin-top:10px;color:var(--mute);font-size:16px}
.badge{padding:0 12px;border:1px solid var(--line);border-radius:999px;color:var(--ink);font-size:12.5px;line-height:24px}
.flag{font-size:20px;font-family:"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif}
.actions{display:flex;flex-wrap:wrap;gap:10px;justify-content:center;margin-top:26px}
.btn{display:inline-flex;align-items:center;gap:8px;padding:10px 20px;border:1px solid var(--line);border-radius:999px;background:var(--panel);color:var(--ink);
  font:500 15px var(--font);text-decoration:none;cursor:pointer;transition:border-color .2s,transform .2s}
.btn:hover{border-color:var(--tq)}
.btn:active{transform:scale(.97)}
.btn.primary{background:var(--tq);border-color:var(--tq);color:var(--on);font-weight:700}
.btn:disabled{opacity:.5;cursor:default}

.route{list-style:none;padding:0;margin:44px 0 0;display:grid;grid-auto-flow:column;grid-auto-columns:1fr;position:relative}
.route.p4::before{inset-inline:12.5%}
.route::before{content:"";position:absolute;top:10px;inset-inline:16.6%;height:2px;background:linear-gradient(to left,var(--line),var(--tq));transform-origin:right;animation:drawx 1s .15s ease-out both}
.node{display:grid;justify-items:center;text-align:center;gap:1px;padding:0 8px;position:relative}
.dot{width:22px;height:22px;border-radius:50%;background:var(--bg);border:2px solid var(--line);position:relative;z-index:1;margin-bottom:6px}
.node.warn .dot{border-color:var(--sf);box-shadow:0 0 0 5px color-mix(in srgb,var(--sf) 22%,transparent)}
.node em:empty{display:none}
.node.hot .dot{border-color:var(--tq);box-shadow:0 0 0 5px color-mix(in srgb,var(--tq) 22%,transparent)}
.node b{font-weight:700}
.node small{color:var(--mute);font-size:13px;line-height:1.6;direction:ltr;unicode-bidi:isolate;overflow-wrap:anywhere}
.node em{font-style:normal;font-size:14px}
.proxyline{display:inline-flex;flex-wrap:wrap;gap:4px 10px;justify-content:center;align-items:center;margin-top:12px;padding:3px 14px;border:1px dashed var(--sf);border-radius:999px;background:none;color:var(--mute);font:inherit;font-size:14px;cursor:copy}
.proxyline b{direction:ltr;unicode-bidi:isolate;color:var(--ink);font-variant-numeric:tabular-nums}
.verdict{margin:30px auto 0;max-width:640px;padding:12px 16px;border-inline-start:3px solid var(--line);background:var(--panel);border-radius:6px 12px 12px 6px;color:var(--mute);font-size:15px}
.verdict[data-state=ok]{border-inline-start-color:var(--tq);color:var(--ink)}
.verdict[data-state=warn]{border-inline-start-color:var(--sf);color:var(--ink)}

#real{margin-top:40px}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:40px}
.panel{background:var(--panel);border:1px solid var(--line);border-radius:14px;overflow:hidden}
.panel.wide{grid-column:1/-1}
h2,summary{display:flex;align-items:center;gap:10px;padding:16px 18px 10px;color:var(--mute);font-size:15px;font-weight:600}
h2 .ico,summary .ico{color:var(--tq)}
.chip{margin-inline-start:auto;padding:0 12px;border:1px solid var(--line);border-radius:999px;color:var(--ink);font-size:13px;line-height:24px;font-variant-numeric:tabular-nums}
.chip:empty{display:none}
.row{display:grid;grid-template-columns:18px minmax(90px,32%) 1fr;gap:12px;align-items:start;width:100%;padding:10px 18px;border:0;border-top:1px solid var(--line);
  background:none;color:inherit;font:inherit;text-align:start;cursor:copy}
.row .ico{margin-top:6px;color:var(--mute)}
.k{color:var(--mute)}
.v{direction:ltr;unicode-bidi:isolate;text-align:left;font-size:15px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere;transition:color .2s}
.v.fa{direction:rtl;text-align:right}
.row:hover:not(:disabled) .v{color:var(--tq)}
.row:disabled{cursor:default}
.row.h{grid-template-columns:minmax(120px,30%) 1fr;padding-block:8px}
.row.h .k{direction:ltr;text-align:left;font-size:14px}
details.panel{margin-top:14px}
[hidden]{display:none!important}
summary{cursor:pointer;list-style:none;padding-bottom:16px}
summary::-webkit-details-marker{display:none}
summary::after{content:"";margin-inline-start:auto;width:8px;height:8px;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:rotate(45deg);transition:transform .25s}
details[open] summary::after{transform:rotate(-135deg)}
button:focus-visible,summary:focus-visible,a:focus-visible{outline:2px solid var(--tq);outline-offset:-2px}
footer{margin-top:36px;text-align:center;color:var(--mute);font-size:14px}
.cmds{display:flex;flex-wrap:wrap;gap:10px;justify-content:center;margin-bottom:16px}
.cmd{display:inline-flex;align-items:center;gap:10px;padding:8px 16px;border:1px solid var(--line);border-radius:12px;background:var(--panel);color:var(--mute);font:inherit;font-size:14px;cursor:copy}
.cmd:hover{border-color:var(--tq)}
.cmd code{direction:ltr;color:var(--ink);font:500 14px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.toast{position:fixed;inset-inline:0;bottom:24px;width:max-content;margin:auto;padding:9px 22px;border-radius:999px;background:var(--ink);color:var(--bg);
  font-size:15px;font-weight:600;opacity:0;transform:translateY(14px);pointer-events:none;transition:opacity .25s,transform .25s}
.toast.on{opacity:1;transform:none}
@media(max-width:760px){
  .cols{grid-template-columns:1fr}
  .route{grid-auto-flow:row;grid-template-columns:1fr;gap:20px}
  .route.p4::before{inset-inline:auto}
  .route::before{inset-inline:auto;right:10px;top:11px;bottom:11px;width:2px;height:auto;background:linear-gradient(to bottom,var(--tq),var(--line));transform-origin:top;animation-name:drawy}
  .node{grid-template-columns:22px 1fr;justify-items:start;text-align:start;column-gap:14px;padding:0}
  .dot{grid-row:span 3;margin:0}
  .row{padding-inline:14px}h2,summary{padding-inline:14px}
}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
@keyframes in{from{opacity:0;transform:translateY(8px)}}
@keyframes drawx{from{transform:scaleX(0)}}
@keyframes drawy{from{transform:scaleY(0)}}
`;

// Page script. No backticks or dollar-braces in here: it lives inside a template literal.
const JS = `
const $ = (s) => document.querySelector(s);
const data = JSON.parse($("#data").textContent);
const toast = $("#toast");
let timer;
function say(msg) {
  toast.textContent = msg;
  toast.classList.add("on");
  clearTimeout(timer);
  timer = setTimeout(() => toast.classList.remove("on"), 1600);
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const t = document.createElement("textarea");
    t.value = text; document.body.append(t); t.select(); document.execCommand("copy"); t.remove();
  }
  say("کپی شد ✓");
}
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-copy], #json");
  if (el) copy(el.id === "json" ? JSON.stringify(data, null, 2) : el.dataset.copy);
});

// ---------- helpers ----------
const FAM = (ip) => (ip.includes(":") ? 6 : 4);
const isPrivate = (ip) =>
  /^(10\\.|127\\.|0\\.|169\\.254\\.|192\\.168\\.|172\\.(1[6-9]|2\\d|3[01])\\.|100\\.(6[4-9]|[7-9]\\d|1[01]\\d|12[0-7])\\.)/.test(ip) ||
  /^(::1|fc|fd|fe[89ab])/i.test(ip) || ip.endsWith(".local");
const faName = (cc) => { try { const n = new Intl.DisplayNames(["fa"], { type: "region" }).of(cc); return n && n !== cc ? n + " (" + cc + ")" : cc; } catch { return cc; } };
const flagOf = (cc) => (/^[A-Z]{2}$/.test(cc || "") ? String.fromCodePoint(...[...cc].map((c) => 0x1f1a5 + c.charCodeAt(0))) : "");
const orgLine = (o) => [o.asOrganization, o.asn ? "AS" + String(o.asn).replace(/^AS/i, "") : null].filter(Boolean).join(" · ") || "—";
const countryLine = (o) => (o.country ? flagOf(o.country) + " " + faName(o.country) : "");

function setVerdict(state, text) { const v = $("#verdict"); v.dataset.state = state; v.textContent = text; }
function setLead(t) { $("#lead").textContent = t; }
function setIp(ip) {
  const el = $("#ip");
  el.textContent = "";
  ip.split(/([.:])/).forEach((p, i) => { if (i % 2) { const x = document.createElement("i"); x.textContent = p; el.append(x); } else el.append(p); });
  el.classList.toggle("long", ip.length > 18);
  document.title = ip + " · ichil.ir";
  const b = $("#copyip"); b.dataset.copy = ip; b.disabled = false;
}
function setWhere(ip, info) {
  const w = $("#where"); w.textContent = "";
  const badge = document.createElement("span"); badge.className = "badge"; badge.textContent = FAM(ip) === 6 ? "IPv6" : "IPv4"; w.append(badge);
  if (info && info.country && flagOf(info.country)) { const f = document.createElement("span"); f.className = "flag"; f.textContent = flagOf(info.country); w.append(f); }
  const place = info ? [info.city, info.region, info.country ? faName(info.country) : null].filter(Boolean).join("، ") : "";
  if (place) { const t = document.createElement("span"); t.textContent = place; w.append(t); }
}
function setNode(sel, title, sub, em) {
  const n = $(sel);
  n.querySelector("b").textContent = title;
  n.querySelector("small").textContent = sub;
  n.querySelector("em").textContent = em || "";
}
function addRow(list, label, value) {
  if (!value) return;
  const b = document.createElement("button");
  b.type = "button"; b.className = "row"; b.dataset.copy = value; b.title = "کلیک برای کپی";
  const k = document.createElement("span"); k.className = "k"; k.textContent = label;
  const v = document.createElement("span"); v.className = "v"; v.textContent = value;
  b.append(document.createElement("span"), k, v);
  list.append(b);
}

// ---------- clock for the IP the server sees ----------
const clock = $("#clock");
if (clock && data.timezone) {
  try {
    const f = new Intl.DateTimeFormat("en-GB", { timeZone: data.timezone, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
    const tick = () => (clock.textContent = f.format(new Date()));
    tick();
    setInterval(tick, 1000);
  } catch {}
}

// ---------- WebRTC: ask STUN servers which public address UDP leaves from ----------
// Proxies and VPNs that only carry web traffic usually do not carry this, so it
// shows the direct (real) IP. If it equals the server-seen IP, there is no proxy.
function stun() {
  return new Promise((resolve) => {
    if (!window.RTCPeerConnection) return resolve([]);
    const found = new Set();
    let pc, done = false, soon;
    const finish = () => { if (done) return; done = true; clearTimeout(soon); clearTimeout(hard); try { pc.close(); } catch {} resolve([...found]); };
    const hard = setTimeout(finish, 4000);
    try {
      pc = new RTCPeerConnection({ iceServers: [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }] });
      pc.createDataChannel("x");
      pc.onicecandidate = (e) => {
        if (!e.candidate) return finish();
        const p = e.candidate.candidate.split(" ");
        if (p[7] === "srflx" && p[4] && !isPrivate(p[4])) { found.add(p[4]); clearTimeout(soon); soon = setTimeout(finish, 900); }
      };
      pc.createOffer().then((o) => pc.setLocalDescription(o)).catch(finish);
    } catch { finish(); }
  });
}

const offsetOf = (tz) => {
  try { return new Intl.DateTimeFormat("en", { timeZone: tz, timeZoneName: "longOffset" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName").value; }
  catch { return null; }
};
function tzMismatch() {
  try {
    const btz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!data.timezone || !btz) return null;
    const same = btz === data.timezone || (offsetOf(btz) && offsetOf(btz) === offsetOf(data.timezone));
    return same ? null : btz;
  } catch { return null; }
}

async function detect() {
  setVerdict("idle", "در حال تشخیص IP واقعی شما…");
  const seen = data.ip;
  const all = await stun();
  data.webrtc_ips = all;
  const same = seen ? all.filter((ip) => FAM(ip) === FAM(seen)) : all;
  const btz = tzMismatch();

  // A) Both paths agree: no separate proxy
  if (seen && same.includes(seen)) {
    data.real_ip = seen; data.via_proxy = false;
    setLead("IP واقعی شما");
    if (btz) setVerdict("warn", "هر دو مسیر از یک خروجی می‌گذرند اما ساعت مرورگر شما روی " + btz + " است و IP در " + data.timezone + " ثبت شده. احتمالاً VPN سراسری دارید و IP اصلی شما قابل تشخیص نیست.");
    else setVerdict("ok", "IP دیده‌شده توسط وب و IP تشخیص‌داده‌شده با WebRTC یکی هستند؛ پروکسی در مسیر شما نیست.");
    return;
  }

  // B) WebRTC shows a different address of the same family: that is the real one, the server-seen one is a proxy
  if (same.length) {
    const real = same[0];
    data.real_ip = real; data.proxy_ip = seen; data.via_proxy = true;
    setLead("IP واقعی شما");
    setIp(real);
    setWhere(real, null);
    const pl = $("#proxyline");
    pl.textContent = "";
    const lab = document.createElement("span"); lab.textContent = "پروکسی / VPN:";
    const ipb = document.createElement("b"); ipb.textContent = seen;
    const org = document.createElement("span"); org.textContent = [data.asOrganization, data.country ? flagOf(data.country) : ""].filter(Boolean).join(" ");
    pl.append(lab, ipb, org);
    pl.dataset.copy = seen; pl.hidden = false;
    $("#t-net").textContent = "شبکه (پروکسی / VPN)";
    $("#t-loc").textContent = "موقعیت (پروکسی / VPN)";
    setVerdict("warn", "ترافیک وب شما از یک پروکسی یا VPN می‌گذرد (" + seen + "). IP واقعی اینترنت شما با WebRTC تشخیص داده شد و بالا نمایش داده می‌شود.");
    setNode("#n-proxy", "پروکسی / VPN", orgLine(data), countryLine(data));
    $("#n-proxy").hidden = false; $("#route").classList.add("p4");
    setNode("#n-isp", "اینترنت واقعی شما", "…", "");

    let info = null;
    try { const r = await fetch("/lookup?ip=" + encodeURIComponent(real)); if (r.ok) info = await r.json(); } catch {}
    if (info) {
      data.real = info;
      setWhere(real, info);
      setNode("#n-isp", "اینترنت واقعی شما", orgLine(info), countryLine(info));
      const list = $("#real .list");
      list.textContent = "";
      addRow(list, "IP", real);
      addRow(list, "ASN", info.asn ? "AS" + String(info.asn).replace(/^AS/i, "") : "");
      addRow(list, "Organization", info.asOrganization);
      addRow(list, "کشور", info.country ? faName(info.country) : "");
      addRow(list, "استان / ناحیه", info.region);
      addRow(list, "شهر", info.city);
      addRow(list, "منطقه زمانی", info.timezone);
      $("#real").hidden = false;
    } else {
      setNode("#n-isp", "اینترنت واقعی شما", real, "");
    }
    return;
  }

  // C) WebRTC gave nothing usable: fall back to the server-seen IP and say how sure we are
  data.real_ip = null; data.via_proxy = btz ? true : null;
  if (btz) {
    setLead("IP خروجی شما (احتمالاً پروکسی)");
    setVerdict("warn", "ساعت مرورگر شما روی " + btz + " است اما این IP در " + data.timezone + " ثبت شده. احتمالاً از VPN یا پروکسی استفاده می‌کنید؛ IP واقعی شما با WebRTC تشخیص داده نشد (شاید STUN در شبکه شما بسته است).");
  } else {
    setVerdict("ok", "ساعت مرورگر شما با موقعیت این IP همخوان است؛ به احتمال زیاد این همان IP اینترنت خودتان است.");
  }
}
detect().catch(() => {});

// ---------- webfont (51 KB, served by this Worker) after the page has finished loading ----------
addEventListener("load", () => {
  if (!window.FontFace || (navigator.connection && navigator.connection.saveData)) return;
  setTimeout(() => {
    new FontFace("Vazirmatn", "url(/vazirmatn.woff2) format('woff2')", { weight: "400 700", display: "swap" })
      .load().then((f) => { document.fonts.add(f); document.documentElement.classList.add("vz"); }).catch(() => {});
  }, 300);
});
`;

function page(d, nonce, host) {
  const ico = (n) => `<svg class="ico" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  const sprite = Object.entries(ICONS).map(([n, p]) => `<symbol id="i-${n}" viewBox="0 0 24 24">${p}</symbol>`).join("");

  const shown = (key, raw) =>
    raw === null ? null
    : key === "country" ? faCountry(raw)
    : key === "continent" ? (CONTINENTS[raw] ?? raw)
    : key === "rtt" ? `${raw} ms`
    : raw;

  const row = ([key, label, icon, optional]) => {
    const raw = d[key];
    if (raw === null && optional) return "";
    const attrs = raw === null ? " disabled" : ` data-copy="${esc0(raw)}" title="کلیک برای کپی"`;
    const fa = key === "country" || key === "continent" ? " fa" : "";
    return `<button class="row" type="button"${attrs}>${ico(icon)}<span class="k">${label}</span><span class="v${fa}">${esc(shown(key, raw))}</span></button>`;
  };

  const panels = SECTIONS.map(
    ({ title, tid, icon, cls, clock, fields }) =>
      `<section class="panel${cls ? " " + cls : ""}"><h2>${ico(icon)}<span${tid ? ` id="${tid}"` : ""}>${title}</span>${clock && d.timezone ? '<span class="chip" id="clock" dir="ltr"></span>' : ""}</h2>` +
      `<div>${fields.map(row).join("")}</div></section>`,
  ).join("");

  const headerRows = Object.entries(d.headers)
    .map(([k, v]) => `<button class="row h" type="button" data-copy="${esc0(v)}" title="کلیک برای کپی"><span class="k">${esc0(k)}</span><span class="v">${esc(v)}</span></button>`)
    .join("");

  const place = [d.city, d.region, d.country ? faCountry(d.country) : null].filter(Boolean).join("، ");
  const whereInner =
    (d.ip_version ? `<span class="badge">${d.ip_version}</span>` : "") +
    (d.country && flag(d.country) ? `<span class="flag">${flag(d.country)}</span>` : "") +
    (place ? `<span>${esc0(place)}</span>` : "");

  // 185.11.71.130 -> octets with accent-coloured dots
  const ipHtml = d.ip ? d.ip.split(/([.:])/).map((p, i) => (i % 2 ? `<i>${p}</i>` : esc0(p))).join("") : "—";

  const orgLine = `${esc(d.asOrganization)}${d.asn ? ` · AS${esc0(d.asn)}` : ""}`;
  const route = `<ol class="route" id="route" aria-label="مسیر اتصال">
    <li class="node"><span class="dot"></span><b>شما</b><small>مرورگر یا ترمینال</small><em></em></li>
    <li class="node hot" id="n-isp"><span class="dot"></span><b>خروجی اینترنت شما</b><small>${orgLine}</small><em>${d.country ? `${flag(d.country)} ${esc0(faCountry(d.country))}` : ""}</em></li>
    <li class="node warn" id="n-proxy" hidden><span class="dot"></span><b>پروکسی / VPN</b><small></small><em></em></li>
    <li class="node"><span class="dot"></span><b>Cloudflare</b><small>${esc(d.colo)}${d.rtt ? ` · ${esc0(d.rtt)} ms` : ""}</small><em></em></li>
  </ol>`;

  const json = JSON.stringify(d).replace(/</g, "\\u003c");
  const h = esc0(host);

  return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="dark light">
<meta name="theme-color" content="#0a1020" media="(prefers-color-scheme: dark)">
<meta name="theme-color" content="#f2f5fa" media="(prefers-color-scheme: light)">
<meta name="description" content="IP عمومی و اطلاعات کامل اتصال شما">
<title>${esc(d.ip)} · ichil.ir</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='9' fill='%232fd4c0'/%3E%3Ctext x='16' y='23' font-size='20' font-weight='700' text-anchor='middle' fill='%23052723' font-family='sans-serif'%3Ei%3C/text%3E%3C/svg%3E">
<style nonce="${nonce}">${CSS}</style>
</head>
<body>
<svg class="sprite" aria-hidden="true">${sprite}</svg>
<main>
  <header class="top">
    <a class="logo" href="/" aria-label="ichil.ir"><span class="mark">i</span><span>ichil<i>.ir</i></span></a>
    <a class="toplink" href="/detail">${ico("braces")}JSON</a>
  </header>

  <section class="hero">
    <p class="lead" id="lead">IP عمومی شما</p>
    <h1 class="ip${d.ip && d.ip.length > 18 ? " long" : ""}" id="ip" dir="ltr">${ipHtml}</h1>
    <p class="where" id="where">${whereInner}</p>
    <button class="proxyline" id="proxyline" type="button" hidden></button>
    <div class="actions">
      <button class="btn primary" id="copyip" type="button"${d.ip ? ` data-copy="${esc0(d.ip)}"` : " disabled"}>${ico("copy")}کپی IP</button>
      <button class="btn" id="json" type="button">${ico("braces")}کپی JSON</button>
      <a class="btn" href="/detail">${ico("external")}نمایش JSON</a>
    </div>
  </section>

  ${route}
  <p class="verdict" id="verdict" data-state="idle" role="status">این همان آدرسی است که Cloudflare از اتصال شما می‌بیند؛ اگر از VPN، پروکسی یا NAT اپراتور استفاده کنید، آدرس خروجی آن نمایش داده می‌شود.</p>

  <section class="panel" id="real" hidden><h2>${ico("globe")}IP واقعی شما</h2><div class="list"></div></section>
  <div class="cols">${panels}</div>
  <details class="panel"><summary>${ico("list")}Headers</summary><div>${headerRows}</div></details>

  <footer>
    <div class="cmds">
      <button class="cmd" type="button" data-copy="curl ${h}">${ico("terminal")}<code>curl ${h}</code><span>فقط IP</span></button>
      <button class="cmd" type="button" data-copy="curl ${h}/detail">${ico("terminal")}<code>curl ${h}/detail</code><span>همه اطلاعات (JSON)</span></button>
    </div>
    <p>ساخته‌شده با Cloudflare Workers</p>
  </footer>
</main>
<div class="toast" id="toast" role="status" aria-live="polite"></div>
<script type="application/json" id="data">${json}</script>
<script nonce="${nonce}">${JS}</script>
</body>
</html>`;
}

// ---------------------------------------------------------------------------

const respond = (body, type, status = 200, extra = {}) =>
  new Response(body, { status, headers: { ...BASE_HEADERS, "content-type": type, ...extra } });

// ---- /lookup?ip=…  (location + ISP for an address other than the caller's) ----
function isPublicIp(ip) {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) {
    const o = ip.split(".").map(Number);
    if (o.some((n) => n > 255)) return false;
    const [a, b] = o;
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)));
  }
  if (ip.includes(":") && ip.length <= 39 && /^[0-9a-f:]+$/i.test(ip)) return !/^(::1?$|fc|fd|fe[89ab]|ff|::ffff)/i.test(ip);
  return false;
}

const GEO_PROVIDERS = [
  async (ip) => {
    const j = await getJson(`https://ipwho.is/${ip}`);
    if (!j.success) throw new Error("ipwho.is");
    return { country: j.country_code, region: j.region, city: j.city, timezone: j.timezone?.id, asn: j.connection?.asn, asOrganization: j.connection?.org || j.connection?.isp };
  },
  async (ip) => {
    const j = await getJson(`https://ipapi.co/${ip}/json/`);
    if (j.error) throw new Error("ipapi.co");
    return { country: j.country_code, region: j.region, city: j.city, timezone: j.timezone, asn: j.asn, asOrganization: j.org };
  },
  async (ip) => {
    const j = await getJson(`https://ipinfo.io/${ip}/json`);
    if (j.bogon || !j.country) throw new Error("ipinfo.io");
    const m = /^AS(\d+)\s+(.*)$/.exec(j.org ?? "");
    return { country: j.country, region: j.region, city: j.city, timezone: j.timezone, asn: m ? Number(m[1]) : null, asOrganization: m ? m[2] : j.org };
  },
];

async function getJson(url) {
  const r = await fetch(url, { cf: { cacheEverything: true, cacheTtl: 86400 }, signal: AbortSignal.timeout(3500) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

async function lookup(url) {
  const ip = (url.searchParams.get("ip") ?? "").trim();
  if (!isPublicIp(ip)) return respond(JSON.stringify({ error: "invalid or non-public ip" }) + "\n", JSON_TYPE, 400);
  for (const provider of GEO_PROVIDERS) {
    try {
      const info = await provider(ip);
      return respond(JSON.stringify({ ip, ...info }) + "\n", JSON_TYPE, 200, { "cache-control": "public, max-age=3600" });
    } catch (err) {
      console.error("geo provider failed", String(err));
    }
  }
  return respond(JSON.stringify({ error: "lookup failed" }) + "\n", JSON_TYPE, 502);
}

// Serve the embedded font (decoded once per isolate)
let fontBytes;
function font() {
  fontBytes ??= Uint8Array.from(atob(FONT_B64), (c) => c.charCodeAt(0));
  return new Response(fontBytes, {
    headers: { ...BASE_HEADERS, "content-type": "font/woff2", "cache-control": "public, max-age=31536000, immutable" },
  });
}

async function route(request) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: { ...BASE_HEADERS, "access-control-allow-methods": "GET, HEAD, OPTIONS", "access-control-max-age": "86400" } });
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return respond("Method Not Allowed\n", TEXT, 405, { allow: "GET, HEAD, OPTIONS" });
  }

  const url = new URL(request.url);

  switch (url.pathname) {
    case "/": {
      const data = collect(request);
      const wantsHtml = (request.headers.get("Accept") ?? "").includes("text/html");
      if (!wantsHtml) return respond((data.ip ?? "") + "\n", TEXT, 200, { vary: "Accept" });

      const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
      return respond(page(data, nonce, url.host), HTML, 200, {
        vary: "Accept",
        "content-security-policy":
          `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; font-src 'self'; connect-src 'self'; img-src data:; ` +
          "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      });
    }

    case "/ip":
      return respond((collect(request).ip ?? "") + "\n", TEXT);

    case "/detail":
    case "/json":
      return respond(JSON.stringify(collect(request), null, 2) + "\n", JSON_TYPE);

    case "/lookup":
      return lookup(url);

    case "/vazirmatn.woff2":
      return font();

    case "/favicon.ico":
      return new Response(null, { status: 204, headers: { "cache-control": "public, max-age=86400" } });

    default:
      return respond("Not found\n", TEXT, 404);
  }
}

export default {
  async fetch(request) {
    try {
      return await route(request);
    } catch (err) {
      console.error(err); // visible in Workers logs
      return respond("Internal Server Error\n", TEXT, 500);
    }
  },
};

// Vazirmatn subset (Persian + basic Latin, wght 400-700), base64 woff2
const FONT_B64 =
  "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";
