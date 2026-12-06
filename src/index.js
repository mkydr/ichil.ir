// ichil.ir — IP lookup on Cloudflare Workers.
//   curl ichil.ir  -> your IP, nothing else
//   browser        -> Persian info page (RTL, system fonts, no external assets)
//   /detail        -> everything as JSON

const TEXT = "text/plain; charset=utf-8";
const HTML = "text/html; charset=utf-8";
const JSON_TYPE = "application/json; charset=utf-8";

// Vazirmatn variable font (OFL). Fetched once from jsDelivr, cached at Cloudflare's edge,
// then served from our own domain, so visitors never talk to a third party.
const FONT_URL = "https://cdn.jsdelivr.net/gh/rastikerdar/vazirmatn@v33.003/fonts/webfonts/Vazirmatn%5Bwght%5D.woff2";

// Sent with every response
const BASE_HEADERS = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "access-control-allow-origin": "*", // any site may fetch() the visitor's IP, like ifconfig.me
  vary: "Accept",
};

// Never echo these back, even to the sender (screenshots happen)
const SECRET_HEADERS = new Set(["cookie", "authorization", "proxy-authorization"]);

// Persian names for Cloudflare continent codes
const CONTINENTS = {
  AF: "آفریقا", AN: "جنوبگان", AS: "آسیا", EU: "اروپا",
  NA: "آمریکای شمالی", OC: "اقیانوسیه", SA: "آمریکای جنوبی", T1: "شبکه Tor",
};

// "DE" -> "آلمان (DE)" via the runtime's built-in ICU data
let regionNames;
try { regionNames = new Intl.DisplayNames(["fa"], { type: "region" }); } catch { /* fall back to codes */ }
const faCountry = (cc) => {
  try { const n = regionNames?.of(cc); return n && n !== cc ? `${n} (${cc})` : cc; } catch { return cc; }
};

// "DE" -> flag emoji (regional indicator letters)
const flag = (cc) =>
  /^[A-Z]{2}$/.test(cc ?? "") ? String.fromCodePoint(...[...cc].map((c) => 0x1f1a5 + c.charCodeAt(0))) : "";

// Cards on the page: each field is [key, Persian label, icon]
const SECTIONS = [
  { title: "موقعیت جغرافیایی", icon: "pin", cls: "span-7", clock: true, fields: [
    ["country", "کشور", "flag"], ["region", "استان / ناحیه", "map"], ["city", "شهر", "city"],
    ["postalCode", "کد پستی", "mail"], ["continent", "قاره", "layers"],
    ["latitude", "عرض جغرافیایی", "lat"], ["longitude", "طول جغرافیایی", "lon"], ["timezone", "منطقه زمانی", "clock"],
  ] },
  { title: "شبکه", icon: "wifi", cls: "span-5", fields: [
    ["ip", "IP", "globe"], ["asn", "ASN", "hash"],
    ["asOrganization", "Organization", "building"], ["colo", "Cloudflare Colo", "server"],
  ] },
  { title: "اتصال", icon: "swap", cls: "span-5", fields: [
    ["httpProtocol", "HTTP Protocol", "swap"], ["tlsVersion", "TLS Version", "lock"],
  ] },
  { title: "دستگاه شما", icon: "monitor", cls: "full", fields: [
    ["user_agent", "User‑Agent", "monitor"], ["accept_language", "Accept‑Language", "translate"],
  ] },
];

// Icons (24x24, stroke-based), shared through an inline SVG sprite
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
  list: '<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
};

// HTML escaping: esc0 keeps empty as empty, esc shows a dash for empty
const esc0 = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const esc = (v) => (v === null || v === undefined || v === "" ? "—" : esc0(v));

// Gather everything from the request (null when missing)
function collect(request) {
  const cf = request.cf ?? {};
  const h = request.headers;
  const n = (v) => (v === undefined || v === "" ? null : v);
  return {
    ip: n(h.get("CF-Connecting-IP")),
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
    httpProtocol: n(cf.httpProtocol),
    tlsVersion: n(cf.tlsVersion),
    user_agent: n(h.get("User-Agent")),
    accept_language: n(h.get("Accept-Language")),
    headers: Object.fromEntries(
      [...h]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, SECRET_HEADERS.has(k) ? "[redacted]" : v]),
    ),
  };
}

// CSS lives in its own constant to keep page() readable
const CSS = `
@font-face{font-family:Vazirmatn;src:url(/vazirmatn.woff2) format("woff2");font-weight:100 900;font-display:swap}
@property --ang{syntax:"<angle>";inherits:false;initial-value:0deg}
:root{color-scheme:dark light;
  --bg:oklch(.14 .025 275);--fg:oklch(.98 .008 275);--mute:oklch(.8 .03 275);--card:oklch(1 0 0/.04);--line:oklch(1 0 0/.09);
  --a:oklch(.72 .19 285);--b:oklch(.84 .13 200);--ok:oklch(.82 .17 160);--on:oklch(.16 .03 275);--glow:.5;--w:200;--wip:100;
  --font:Vazirmatn,"Vazir","IRANSansX","SF Arabic","Segoe UI","Noto Sans Arabic",Tahoma,system-ui,sans-serif;
  --mono:ui-monospace,"SF Mono",Menlo,Consolas,monospace}
@media(prefers-color-scheme:light){:root{--bg:oklch(.975 .008 275);--fg:oklch(.16 .03 275);--mute:oklch(.4 .03 275);--card:oklch(1 0 0/.72);
  --line:oklch(.2 .03 275/.1);--a:oklch(.55 .22 285);--b:oklch(.62 .14 215);--ok:oklch(.62 .17 155);--on:#fff;--glow:.22;--w:260;--wip:150}}
*{box-sizing:border-box;margin:0}
html{-webkit-text-size-adjust:100%}
body{min-height:100vh;background:var(--bg);color:var(--fg);font:var(--w) 16px/1.85 var(--font);font-synthesis:none;
  -webkit-font-smoothing:antialiased;overflow-x:hidden}
::selection{background:color-mix(in oklab,var(--a) 45%,transparent)}
body::before,body::after{content:"";position:fixed;z-index:-1;width:60vmax;height:60vmax;border-radius:50%;pointer-events:none;opacity:var(--glow)}
body::before{top:-32vmax;inset-inline-start:-18vmax;background:radial-gradient(closest-side,var(--a),transparent);animation:drift 18s ease-in-out infinite alternate}
body::after{bottom:-38vmax;inset-inline-end:-18vmax;background:radial-gradient(closest-side,var(--b),transparent);animation:drift 23s ease-in-out infinite alternate-reverse}
main{max-width:1040px;margin:auto;padding:clamp(18px,4vw,40px) clamp(14px,4vw,28px) 48px}
.ico{width:18px;height:18px;flex:none;fill:none;stroke:currentColor;stroke-width:1.2;stroke-linecap:round;stroke-linejoin:round}
.sprite{position:absolute;width:0;height:0}
.top{display:flex;align-items:center;justify-content:space-between;gap:12px}
.logo{display:inline-flex;align-items:center;gap:10px;color:inherit;text-decoration:none;font:300 21px var(--font);direction:ltr}
.mark{display:grid;place-items:center;width:34px;height:34px;border-radius:11px;color:var(--on);font:300 21px/1 var(--font);
  background:linear-gradient(135deg,var(--a),var(--b));box-shadow:0 8px 24px -10px var(--a)}
.logo i{font-style:normal;color:var(--mute)}
.top-r{display:inline-flex;align-items:center;gap:16px}
.gh{display:inline-flex;align-items:center;gap:7px;color:var(--mute);text-decoration:none;font-size:14px;
  border:1px solid var(--line);border-radius:999px;padding:5px 14px;transition:color .2s,border-color .2s,transform .2s}
.gh:hover{color:var(--fg);border-color:color-mix(in oklab,var(--b) 55%,var(--line));transform:translateY(-1px)}
.gh .ico{width:15px;height:15px}
.live{display:inline-flex;align-items:center;gap:9px;color:var(--mute);font-size:14px}
.live::before{content:"";width:8px;height:8px;border-radius:50%;background:var(--ok);animation:ping 2.2s infinite}
.card{position:relative;border-radius:22px;background:var(--card);border:1px solid var(--line);
  -webkit-backdrop-filter:blur(18px) saturate(1.4);backdrop-filter:blur(18px) saturate(1.4);
  box-shadow:inset 0 1px 0 oklch(1 0 0/.06),0 24px 48px -32px oklch(0 0 0/.6);animation:rise .7s cubic-bezier(.2,.8,.2,1) both}
.hero{margin-top:26px;padding:clamp(30px,6vw,60px) clamp(16px,4vw,40px) clamp(24px,4vw,36px);text-align:center;border-radius:30px;overflow:hidden}
.hero::after{content:"";position:absolute;inset:0;border-radius:inherit;padding:1px;pointer-events:none;
  background:conic-gradient(from var(--ang),transparent 0 62%,var(--a),var(--b),transparent);
  -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;
  mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0);animation:spin 7s linear infinite}
.eyebrow{color:var(--mute);font-size:17px}
.ip{margin:6px 0 2px;direction:ltr;unicode-bidi:isolate;overflow-wrap:anywhere;font:var(--wip) clamp(36px,10.5vw,96px)/1.1 var(--font);
  letter-spacing:-.02em;font-variant-numeric:tabular-nums;
  background:linear-gradient(100deg,var(--fg) 0%,var(--a) 38%,var(--b) 62%,var(--fg) 100%);background-size:240% 100%;
  -webkit-background-clip:text;background-clip:text;color:transparent;animation:shine 9s ease-in-out infinite alternate}
.ip.long{font-size:clamp(22px,5.2vw,48px);letter-spacing:0}
.where{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:center;margin-top:12px;color:var(--mute);font-size:17px}
.badge{padding:0 12px;border:1px solid var(--line);border-radius:999px;color:var(--fg);font:300 12px/24px var(--font)}
.flag{font-size:20px}
.actions{display:flex;flex-wrap:wrap;gap:10px;justify-content:center;margin-top:28px}
.btn{display:inline-flex;align-items:center;gap:8px;padding:11px 22px;border:1px solid var(--line);border-radius:999px;
  background:var(--card);color:var(--fg);font:300 15px var(--font);text-decoration:none;cursor:pointer;transition:transform .2s,background .2s}
.btn:hover{transform:translateY(-2px);background:color-mix(in oklab,var(--a) 12%,var(--card))}
.btn:active{transform:scale(.97)}
.btn.primary{border:0;color:var(--on);font-weight:400;background:linear-gradient(100deg,var(--a),var(--b));box-shadow:0 12px 30px -14px var(--a)}
.btn:disabled{opacity:.5;cursor:default;transform:none}
.hint{margin-top:18px;color:var(--mute);font-size:14px}
.grid{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:14px;margin-top:14px}
.span-7{grid-column:span 7;grid-row:span 2}.span-5{grid-column:span 5}.full{grid-column:1/-1}
.card:nth-child(2){animation-delay:.08s}.card:nth-child(3){animation-delay:.16s}.card:nth-child(4){animation-delay:.24s}.card:nth-child(5){animation-delay:.32s}
h2,summary{display:flex;align-items:center;gap:10px;padding:18px 20px 8px;color:var(--mute);font-size:15px;font-weight:300}
h2 .ico,summary .ico{color:var(--b)}
.chip{margin-inline-start:auto;padding:0 12px;border:1px solid var(--line);border-radius:999px;color:var(--fg);font:var(--w) 13px/24px var(--font);
  font-variant-numeric:tabular-nums}
.chip:empty{display:none}
.row{display:grid;grid-template-columns:18px minmax(96px,34%) 1fr;gap:12px;align-items:start;width:100%;padding:11px 20px;border:0;
  border-top:1px solid var(--line);background:none;color:inherit;font:inherit;text-align:start;cursor:copy}
.row:first-child{border-top-color:transparent}
.row:disabled{cursor:default}
.row .ico{margin-top:6px;color:var(--mute)}
.k{color:var(--mute)}
.v{direction:ltr;unicode-bidi:isolate;text-align:left;font:var(--w) 15.5px/1.85 var(--font);font-variant-numeric:tabular-nums;
  overflow-wrap:anywhere;transition:color .2s}
.v.fa{direction:rtl}
.row:hover:not(:disabled) .v{color:var(--b)}
/* header rows read LTR: key on the left, value on the right */
.row.h{direction:ltr;grid-template-columns:minmax(120px,30%) 1fr;padding-block:9px}
.row.h .k{text-align:left;font:var(--w) 14.5px/1.85 var(--font)}
.row.h .v{text-align:right}
details{overflow:hidden}
summary{padding-bottom:18px;cursor:pointer;list-style:none}
summary::-webkit-details-marker{display:none}
summary::after{content:"";margin-inline-start:auto;width:8px;height:8px;border:solid currentColor;border-width:0 1.2px 1.2px 0;transform:rotate(45deg);transition:transform .3s}
details[open] summary::after{transform:rotate(-135deg)}
button:focus-visible,summary:focus-visible,a:focus-visible{outline:2px solid var(--b);outline-offset:-2px}
footer{margin-top:34px;text-align:center;color:var(--mute);font-size:14px}
.cmds{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px;margin-bottom:18px;text-align:start}
.cmd{display:flex;align-items:center;gap:12px;padding:13px 16px;border:1px solid var(--line);border-radius:16px;
  background:linear-gradient(180deg,color-mix(in oklab,var(--a) 7%,transparent),transparent),var(--card);
  color:var(--fg);cursor:copy;transition:transform .2s,border-color .2s,box-shadow .2s}
.cmd:hover{transform:translateY(-2px);border-color:color-mix(in oklab,var(--a) 55%,var(--line));
  box-shadow:0 14px 30px -20px var(--a)}
.cmd:active{transform:scale(.98)}
.cmd .t{display:grid;place-items:center;width:30px;height:30px;flex:none;border-radius:9px;color:var(--on);font:700 15px/1 var(--mono);
  background:linear-gradient(135deg,var(--a),var(--b))}
.cmd code{direction:ltr;flex:1;font:var(--w) 14.5px/1.4 var(--mono);color:var(--fg);overflow-wrap:anywhere}
.cmd .tag{flex:none;padding:1px 10px;border:1px solid var(--line);border-radius:999px;color:var(--mute);font-size:12px}
.cmd .ico{flex:none;color:var(--mute)}
.cmd:hover .ico{color:var(--b)}
.toast{position:fixed;inset-inline:0;bottom:24px;width:max-content;margin:auto;padding:10px 22px;border-radius:999px;background:var(--fg);color:var(--bg);
  font-size:15px;font-weight:400;opacity:0;transform:translateY(16px);pointer-events:none;transition:opacity .3s,transform .3s}
.toast.on{opacity:1;transform:none}
@media(max-width:760px){.span-7,.span-5{grid-column:1/-1;grid-row:auto}.row{padding-inline:16px}h2,summary{padding-inline:16px}}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
@keyframes rise{from{opacity:0;transform:translateY(14px)}}
@keyframes drift{to{transform:translate3d(6vmax,4vmax,0) scale(1.15)}}
@keyframes shine{to{background-position:100% 0}}
@keyframes spin{to{--ang:360deg}}
@keyframes ping{0%{box-shadow:0 0 0 0 color-mix(in oklab,var(--ok) 60%,transparent)}70%,100%{box-shadow:0 0 0 9px transparent}}
`;

// The page script: copy-on-click and a live local clock
const JS = `
const $ = (s) => document.querySelector(s);
const data = JSON.parse($("#data").textContent);
const toast = $("#toast");
let timer;
function say(msg) {
  toast.textContent = msg;
  toast.classList.add("on");
  clearTimeout(timer);
  timer = setTimeout(() => toast.classList.remove("on"), 1700);
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); }
  catch { // fallback for non-secure contexts / older browsers
    const t = document.createElement("textarea");
    t.value = text; document.body.append(t); t.select(); document.execCommand("copy"); t.remove();
  }
  say("کپی شد ✓");
}
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-copy], #json");
  if (el) copy(el.id === "json" ? JSON.stringify(data, null, 2) : el.dataset.copy);
});
const clock = $("#clock");
if (clock && data.timezone) {
  try {
    const f = new Intl.DateTimeFormat("en-GB", { timeZone: data.timezone, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
    const tick = () => (clock.textContent = f.format(new Date()));
    tick();
    setInterval(tick, 1000);
  } catch { /* unknown timezone: leave the chip empty */ }
}
`;

// The browser page: one file, inline CSS/JS, no external assets
function page(d, nonce, host) {
  const ico = (n) => `<svg class="ico" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  const sprite = Object.entries(ICONS).map(([n, p]) => `<symbol id="i-${n}" viewBox="0 0 24 24">${p}</symbol>`).join("");

  // Value as displayed (Persian names for country/continent)
  const shown = (key, raw) =>
    raw === null ? null : key === "country" ? faCountry(raw) : key === "continent" ? (CONTINENTS[raw] ?? raw) : raw;

  const row = ([key, label, icon]) => {
    const raw = d[key];
    const attrs = raw === null ? " disabled" : ` data-copy="${esc0(raw)}" title="کلیک برای کپی"`;
    const fa = key === "country" || key === "continent" ? " fa" : "";
    return `<button class="row" type="button"${attrs}>${ico(icon)}<span class="k">${label}</span><span class="v${fa}">${esc(shown(key, raw))}</span></button>`;
  };

  const cards = SECTIONS.map(
    ({ title, icon, cls, clock, fields }) =>
      `<section class="card ${cls}"><h2>${ico(icon)}${title}${clock && d.timezone ? '<span class="chip" id="clock" dir="ltr"></span>' : ""}</h2>` +
      `<div>${fields.map(row).join("")}</div></section>`,
  ).join("");

  const headerRows = Object.entries(d.headers)
    .map(([k, v]) => `<button class="row h" type="button" data-copy="${esc0(v)}" title="کلیک برای کپی"><span class="k">${esc0(k)}</span><span class="v">${esc(v)}</span></button>`)
    .join("");

  const place = [d.city, d.region, d.country ? faCountry(d.country) : null].filter(Boolean).join("، ");
  const version = d.ip ? (d.ip.includes(":") ? "IPv6" : "IPv4") : "";
  const where = version || place
    ? `<p class="where">${version ? `<span class="badge">${version}</span>` : ""}${d.country && flag(d.country) ? `<span class="flag">${flag(d.country)}</span>` : ""}<span>${esc0(place)}</span></p>`
    : "";
  const json = JSON.stringify(d).replace(/</g, "\\u003c"); // safe to embed in a <script> block
  const h = esc0(host);

  return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="dark light">
<meta name="theme-color" content="#0b0b14" media="(prefers-color-scheme: dark)">
<meta name="theme-color" content="#f6f6fb" media="(prefers-color-scheme: light)">
<meta name="description" content="IP عمومی و اطلاعات کامل اتصال شما">
<title>${esc(d.ip)} · ichil.ir</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='1' y2='1'%3E%3Cstop offset='0' stop-color='%237c6cff'/%3E%3Cstop offset='1' stop-color='%2322d3ee'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='32' height='32' rx='9' fill='url(%23g)'/%3E%3Ctext x='16' y='23' font-size='20' text-anchor='middle' fill='white' font-family='sans-serif'%3Ei%3C/text%3E%3C/svg%3E">
<link rel="preload" href="/vazirmatn.woff2" as="font" type="font/woff2" crossorigin>
<style nonce="${nonce}">${CSS}</style>
</head>
<body>
<svg class="sprite" aria-hidden="true">${sprite}</svg>
<main>
  <header class="top">
    <a class="logo" href="/" aria-label="ichil.ir"><span class="mark">i</span><span>ichil<i>.ir</i></span></a>
    <span class="top-r">
      <a class="gh" href="https://github.com/mkydr/ichil.ir" target="_blank" rel="noopener">${ico("external")}GitHub</a>
      <span class="live">اتصال برقرار است</span>
    </span>
  </header>

  <section class="card hero">
    <p class="eyebrow">IP عمومی شما</p>
    <div class="ip${d.ip && d.ip.length > 18 ? " long" : ""}" dir="ltr">${esc(d.ip)}</div>
    ${where}
    <div class="actions">
      <button class="btn primary" type="button"${d.ip ? ` data-copy="${esc0(d.ip)}"` : " disabled"}>${ico("copy")}کپی IP</button>
      <button class="btn" id="json" type="button">${ico("braces")}کپی JSON</button>
      <a class="btn" href="/detail">${ico("external")}نمایش JSON</a>
    </div>
    <p class="hint">برای کپی کردن هر مقدار، روی آن کلیک کنید</p>
  </section>

  <div class="grid">
    ${cards}
    <details class="card full"><summary>${ico("list")}Headers</summary><div>${headerRows}</div></details>
  </div>

  <footer>
    <div class="cmds">
      <button class="cmd" type="button" data-copy="curl ${h}">
        <span class="t">$</span><code>curl ${h}</code><span class="tag">فقط IP</span>${ico("copy")}
      </button>
      <button class="cmd" type="button" data-copy="wget -qO- ${h}">
        <span class="t">$</span><code>wget -qO- ${h}</code><span class="tag">فقط IP</span>${ico("copy")}
      </button>
      <button class="cmd" type="button" data-copy="curl ${h}/detail">
        <span class="t">$</span><code>curl ${h}/detail</code><span class="tag">JSON</span>${ico("copy")}
      </button>
      <button class="cmd" type="button" data-copy="wget -qO- ${h}/detail">
        <span class="t">$</span><code>wget -qO- ${h}/detail</code><span class="tag">JSON</span>${ico("copy")}
      </button>
    </div>
    <p>Created with ❤️</p>
  </footer>
</main>
<div class="toast" id="toast" role="status" aria-live="polite"></div>
<script type="application/json" id="data">${json}</script>
<script nonce="${nonce}">${JS}</script>
</body>
</html>`;
}

const respond = (body, type, status = 200, extra = {}) =>
  new Response(body, { status, headers: { ...BASE_HEADERS, "content-type": type, ...extra } });

// The font: fetched from the CDN once, cached at the edge, cached by browsers for a year
async function font() {
  try {
    // 3s cap: a slow CDN must never keep the browser spinner alive
    const upstream = await fetch(FONT_URL, {
      signal: AbortSignal.timeout(3000),
      cf: { cacheEverything: true, cacheTtlByStatus: { "200-299": 31536000, "400-599": 0 } },
    });
    if (upstream.ok) {
      return new Response(upstream.body, {
        headers: { ...BASE_HEADERS, "content-type": "font/woff2", "cache-control": "public, max-age=31536000, immutable" },
      });
    }
  } catch (err) {
    console.error("font fetch failed", err);
  }
  return respond("Bad Gateway\n", TEXT, 502); // not fatal: the page falls back to system fonts
}

async function route(request) {
  // Only GET and HEAD (the runtime strips the body for HEAD)
  if (request.method !== "GET" && request.method !== "HEAD") {
    return respond("Method Not Allowed\n", TEXT, 405, { allow: "GET, HEAD" });
  }

  const url = new URL(request.url);

  switch (url.pathname) {
    case "/": {
      const data = collect(request);
      const wantsHtml = (request.headers.get("Accept") ?? "").includes("text/html");
      // curl and other clients get only the IP
      if (!wantsHtml) return respond((data.ip ?? "") + "\n", TEXT);

      // Browsers get the page, locked down with a per-request nonce CSP
      const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
      return respond(page(data, nonce, url.host), HTML, 200, {
        "content-security-policy":
          `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; font-src 'self'; img-src data:; ` +
          "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      });
    }

    case "/vazirmatn.woff2":
      return font();

    case "/detail":
      return respond(JSON.stringify(collect(request), null, 2) + "\n", JSON_TYPE);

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
