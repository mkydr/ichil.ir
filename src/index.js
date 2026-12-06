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

// Optional nicer font (Vazirmatn, OFL). It is loaded by the page only AFTER the
// page has finished loading, and only on a decent connection, so it can never
// keep the tab spinning. Mirrors are tried in order with a short timeout.
const FONT_URLS = [
  "https://cdn.jsdelivr.net/gh/rastikerdar/vazirmatn@v33.003/fonts/webfonts/Vazirmatn%5Bwght%5D.woff2",
  "https://fastly.jsdelivr.net/gh/rastikerdar/vazirmatn@v33.003/fonts/webfonts/Vazirmatn%5Bwght%5D.woff2",
];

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
  { title: "شبکه", icon: "wifi", fields: [
    ["ip", "IP", "globe"], ["asn", "ASN", "hash"], ["asOrganization", "Organization", "building"],
    ["colo", "Cloudflare Colo", "server"], ["rtt", "TCP RTT", "bolt"],
    ["httpProtocol", "HTTP", "swap"], ["tlsVersion", "TLS", "lock"],
  ] },
  { title: "موقعیت تقریبی", icon: "pin", clock: true, fields: [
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

.route{list-style:none;padding:0;margin:44px 0 0;display:grid;grid-template-columns:repeat(3,1fr);position:relative}
.route::before{content:"";position:absolute;top:10px;inset-inline:16.6%;height:2px;background:linear-gradient(to left,var(--line),var(--tq));transform-origin:right;animation:drawx 1s .15s ease-out both}
.node{display:grid;justify-items:center;text-align:center;gap:1px;padding:0 8px;position:relative}
.dot{width:22px;height:22px;border-radius:50%;background:var(--bg);border:2px solid var(--line);position:relative;z-index:1;margin-bottom:6px}
.node.hot .dot{border-color:var(--tq);box-shadow:0 0 0 5px color-mix(in srgb,var(--tq) 22%,transparent)}
.node b{font-weight:700}
.node small{color:var(--mute);font-size:13px;line-height:1.6;direction:ltr;unicode-bidi:isolate;overflow-wrap:anywhere}
.node em{font-style:normal;font-size:14px}
.verdict{margin:30px auto 0;max-width:640px;padding:12px 16px;border-inline-start:3px solid var(--line);background:var(--panel);border-radius:6px 12px 12px 6px;color:var(--mute);font-size:15px}
.verdict[data-state=ok]{border-inline-start-color:var(--tq);color:var(--ink)}
.verdict[data-state=warn]{border-inline-start-color:var(--sf);color:var(--ink)}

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
  .route{grid-template-columns:1fr;gap:20px}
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

// Live clock for the IP's timezone
const clock = $("#clock");
if (clock && data.timezone) {
  try {
    const f = new Intl.DateTimeFormat("en-GB", { timeZone: data.timezone, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
    const tick = () => (clock.textContent = f.format(new Date()));
    tick();
    setInterval(tick, 1000);
  } catch {}
}

// Does the IP's timezone match the browser's? If not, you are probably behind a VPN/proxy.
const offsetOf = (tz) => {
  try { return new Intl.DateTimeFormat("en", { timeZone: tz, timeZoneName: "longOffset" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName").value; }
  catch { return null; }
};
const verdict = $("#verdict");
try {
  const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (verdict && data.ip && data.timezone && browserTz) {
    const same = browserTz === data.timezone || (offsetOf(browserTz) && offsetOf(browserTz) === offsetOf(data.timezone));
    verdict.dataset.state = same ? "ok" : "warn";
    verdict.textContent = same
      ? "ساعت مرورگر شما با موقعیت این IP همخوان است؛ به احتمال زیاد این همان IP اینترنت خودتان است."
      : "ساعت مرورگر شما روی " + browserTz + " است اما این IP در " + data.timezone + " ثبت شده. احتمالاً از VPN، پروکسی یا تونل استفاده می‌کنید و این آدرس مربوط به خروجی آن است، نه اینترنت اصلی شما.";
  }
} catch {}

// Optional nicer font: only after the page finished loading, never on slow/saver connections.
addEventListener("load", () => {
  const c = navigator.connection;
  if (!window.FontFace || (c && (c.saveData || /^(slow-2g|2g|3g)$/.test(c.effectiveType || "")))) return;
  const go = () => new FontFace("Vazirmatn", "url(/vazirmatn.woff2) format('woff2')", { weight: "100 900", display: "swap" })
    .load().then((f) => { document.fonts.add(f); document.documentElement.classList.add("vz"); }).catch(() => {});
  setTimeout(go, 800);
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
    ({ title, icon, cls, clock, fields }) =>
      `<section class="panel${cls ? " " + cls : ""}"><h2>${ico(icon)}${title}${clock && d.timezone ? '<span class="chip" id="clock" dir="ltr"></span>' : ""}</h2>` +
      `<div>${fields.map(row).join("")}</div></section>`,
  ).join("");

  const headerRows = Object.entries(d.headers)
    .map(([k, v]) => `<button class="row h" type="button" data-copy="${esc0(v)}" title="کلیک برای کپی"><span class="k">${esc0(k)}</span><span class="v">${esc(v)}</span></button>`)
    .join("");

  const place = [d.city, d.region, d.country ? faCountry(d.country) : null].filter(Boolean).join("، ");
  const where = d.ip_version || place
    ? `<p class="where">${d.ip_version ? `<span class="badge">${d.ip_version}</span>` : ""}${d.country && flag(d.country) ? `<span class="flag">${flag(d.country)}</span>` : ""}<span>${esc0(place)}</span></p>`
    : "";

  // 185.11.71.130 -> octets with accent-coloured dots
  const ipHtml = d.ip ? d.ip.split(/([.:])/).map((p, i) => (i % 2 ? `<i>${p}</i>` : esc0(p))).join("") : "—";

  const route = `<ol class="route" aria-label="مسیر اتصال">
    <li class="node"><span class="dot"></span><b>شما</b><small>مرورگر یا ترمینال</small></li>
    <li class="node hot"><span class="dot"></span><b>خروجی اینترنت شما</b><small>${esc(d.asOrganization)}${d.asn ? ` · AS${esc0(d.asn)}` : ""}</small>${d.country ? `<em>${flag(d.country)} ${esc0(faCountry(d.country))}</em>` : ""}</li>
    <li class="node"><span class="dot"></span><b>Cloudflare</b><small>${esc(d.colo)}${d.rtt ? ` · ${esc0(d.rtt)} ms` : ""}</small></li>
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
    <p class="lead">IP عمومی شما</p>
    <h1 class="ip${d.ip && d.ip.length > 18 ? " long" : ""}" dir="ltr">${ipHtml}</h1>
    ${where}
    <div class="actions">
      <button class="btn primary" type="button"${d.ip ? ` data-copy="${esc0(d.ip)}"` : " disabled"}>${ico("copy")}کپی IP</button>
      <button class="btn" id="json" type="button">${ico("braces")}کپی JSON</button>
      <a class="btn" href="/detail">${ico("external")}نمایش JSON</a>
    </div>
  </section>

  ${route}
  <p class="verdict" id="verdict" data-state="idle" role="status">این همان آدرسی است که Cloudflare از اتصال شما می‌بیند؛ اگر از VPN، پروکسی یا NAT اپراتور استفاده کنید، آدرس خروجی آن نمایش داده می‌شود.</p>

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

// The font: mirrors tried in order, 5 s timeout each, cached at the edge and in browsers for a year
async function font() {
  for (const url of FONT_URLS) {
    try {
      const upstream = await fetch(url, {
        cf: { cacheEverything: true, cacheTtlByStatus: { "200-299": 31536000, "400-599": 0 } },
        signal: AbortSignal.timeout(5000),
      });
      if (upstream.ok) {
        return new Response(upstream.body, {
          headers: { ...BASE_HEADERS, "content-type": "font/woff2", "cache-control": "public, max-age=31536000, immutable" },
        });
      }
    } catch (err) {
      console.error("font fetch failed", url, String(err));
    }
  }
  return respond("Bad Gateway\n", TEXT, 502); // not fatal: the page keeps its system font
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
          `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; font-src 'self'; img-src data:; ` +
          "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      });
    }

    case "/ip":
      return respond((collect(request).ip ?? "") + "\n", TEXT);

    case "/detail":
    case "/json":
      return respond(JSON.stringify(collect(request), null, 2) + "\n", JSON_TYPE);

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
