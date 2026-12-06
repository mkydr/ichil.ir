// ichil.ir — IP lookup on Cloudflare Workers.
//   curl ichil.ir  -> your IP, nothing else
//   browser        -> full info page
//   /detail        -> everything as JSON

const TEXT = "text/plain; charset=utf-8";
const HTML = "text/html; charset=utf-8";
const JSON_TYPE = "application/json; charset=utf-8";

// Sent with every response
const BASE_HEADERS = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "access-control-allow-origin": "*", // lets any site fetch() your IP, like ifconfig.me
  vary: "Accept",
};

// Never echo these back, even to the sender (screenshots happen)
const SECRET_HEADERS = new Set(["cookie", "authorization", "proxy-authorization"]);

// What the table shows: [title, [[key, label], ...]]
const SECTIONS = [
  ["Network", [["ip", "IP address"], ["asn", "ASN"], ["asOrganization", "Organization"], ["colo", "Cloudflare colo"]]],
  ["Location", [["country", "Country"], ["region", "Region"], ["city", "City"], ["postalCode", "Postal code"],
                ["continent", "Continent"], ["latitude", "Latitude"], ["longitude", "Longitude"], ["timezone", "Timezone"]]],
  ["Connection", [["httpProtocol", "HTTP protocol"], ["tlsVersion", "TLS version"]]],
  ["Client", [["user_agent", "User agent"], ["accept_language", "Accept-Language"]]],
];

// Escape text before it goes into HTML; empty values show a dash
const esc = (v) =>
  v === null || v === undefined || v === ""
    ? "—"
    : String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// "DE" -> flag emoji (regional indicator letters)
const flag = (cc) =>
  /^[A-Z]{2}$/.test(cc ?? "") ? String.fromCodePoint(...[...cc].map((c) => 0x1f1a5 + c.charCodeAt(0))) : "";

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

// The browser page: one file, inline CSS/JS, no external assets
function page(d, nonce) {
  const rows = (pairs) => pairs.map(([k, v]) => `<tr><th>${k}</th><td>${esc(v)}</td></tr>`).join("");
  const sections = SECTIONS.map(
    ([title, fields]) =>
      `<section class="card"><h2>${title}</h2><table>${rows(fields.map(([k, label]) => [label, d[k]]))}</table></section>`,
  ).join("");
  const headerRows = Object.entries(d.headers).map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join("");
  const where = [d.city, d.region, d.country].filter(Boolean).join(", ");
  const version = d.ip ? (d.ip.includes(":") ? "IPv6" : "IPv4") : "";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark light">
<title>${esc(d.ip)} · ichil.ir</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%237c6cff'/%3E%3Ctext x='16' y='23' font-size='19' font-weight='700' text-anchor='middle' fill='white' font-family='sans-serif'%3Ei%3C/text%3E%3C/svg%3E">
<style nonce="${nonce}">
  :root { --bg:#0a0b10; --card:rgb(255 255 255 / .04); --line:rgb(255 255 255 / .09); --fg:#eceef6; --muted:#8a90a6; --a:#7c6cff; --b:#22d3ee; }
  @media (prefers-color-scheme: light) { :root { --bg:#f5f6fb; --card:#fff; --line:#e4e6ef; --fg:#13151f; --muted:#6a7088; } }
  * { box-sizing:border-box; }
  body { margin:0; min-height:100vh; color:var(--fg); font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
         background:radial-gradient(800px 420px at 20% -10%, color-mix(in srgb, var(--a) 24%, transparent), transparent),
                    radial-gradient(700px 400px at 90% 0%, color-mix(in srgb, var(--b) 16%, transparent), transparent), var(--bg); }
  main { max-width:760px; margin:0 auto; padding:64px 20px 48px; }
  .brand { text-align:center; font-weight:700; letter-spacing:.18em; font-size:13px; color:var(--muted); }
  .hero { text-align:center; margin:22px 0 36px; }
  .eyebrow { margin:0 0 6px; color:var(--muted); }
  .ip { font:700 clamp(28px,7.5vw,56px)/1.1 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; word-break:break-all;
        background:linear-gradient(90deg,var(--a),var(--b)); -webkit-background-clip:text; background-clip:text; color:transparent; }
  .where { margin:14px 0 0; color:var(--muted); }
  .badge { display:inline-block; margin-right:8px; padding:1px 9px; border:1px solid var(--line); border-radius:999px; font-size:12px; font-weight:600; color:var(--fg); }
  button { margin-top:22px; padding:11px 26px; border:0; border-radius:999px; cursor:pointer; color:#fff; font:inherit; font-weight:600;
           background:linear-gradient(90deg,var(--a),var(--b)); box-shadow:0 8px 24px -10px var(--a); transition:transform .15s; }
  button:hover { transform:translateY(-1px); }
  button:active { transform:scale(.97); }
  button:disabled { opacity:.5; cursor:default; }
  button:focus-visible, summary:focus-visible, a:focus-visible { outline:2px solid var(--b); outline-offset:3px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:16px; margin-top:16px; overflow:hidden; }
  h2, summary { margin:0; padding:14px 18px 6px; font-size:12px; font-weight:600; letter-spacing:.1em; text-transform:uppercase; color:var(--muted); }
  summary { padding-bottom:14px; cursor:pointer; }
  table { width:100%; border-collapse:collapse; }
  th, td { padding:9px 18px; text-align:left; vertical-align:top; border-top:1px solid var(--line); }
  th { width:34%; font-weight:500; color:var(--muted); }
  td { font:13.5px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; word-break:break-word; }
  footer { margin-top:32px; text-align:center; font-size:13px; color:var(--muted); }
  code { padding:2px 8px; border:1px solid var(--line); border-radius:6px; background:var(--card); }
  a { color:var(--b); text-decoration:none; }
  @media (prefers-reduced-motion: reduce) { button { transition:none; } }
</style>
</head>
<body>
<main>
  <div class="brand">ICHIL.IR</div>
  <section class="hero">
    <p class="eyebrow">Your public IP address</p>
    <div class="ip">${esc(d.ip)}</div>
    ${where || version ? `<p class="where">${version ? `<span class="badge">${version}</span>` : ""}${flag(d.country)} ${esc(where)}</p>` : ""}
    <button id="copy" data-ip="${esc(d.ip)}" aria-live="polite"${d.ip ? "" : " disabled"}>Copy IP</button>
  </section>
  ${sections}
  <details class="card"><summary>Request headers</summary><table>${headerRows}</table></details>
  <footer>Terminal? Run <code>curl ichil.ir</code> · <a href="/detail">/detail</a> for JSON</footer>
</main>
<script nonce="${nonce}">
  const btn = document.getElementById("copy");
  btn.addEventListener("click", async () => {
    const ip = btn.dataset.ip;
    try { await navigator.clipboard.writeText(ip); }
    catch { // fallback for non-secure contexts / older browsers
      const t = document.createElement("textarea");
      t.value = ip; document.body.append(t); t.select(); document.execCommand("copy"); t.remove();
    }
    btn.textContent = "Copied ✓";
    setTimeout(() => (btn.textContent = "Copy IP"), 1500);
  });
</script>
</body>
</html>`;
}

const respond = (body, type, status = 200, extra = {}) =>
  new Response(body, { status, headers: { ...BASE_HEADERS, "content-type": type, ...extra } });

function route(request) {
  // Only GET and HEAD (the runtime strips the body for HEAD)
  if (request.method !== "GET" && request.method !== "HEAD") {
    return respond("Method Not Allowed\n", TEXT, 405, { allow: "GET, HEAD" });
  }

  const { pathname } = new URL(request.url);

  switch (pathname) {
    case "/": {
      const data = collect(request);
      const wantsHtml = (request.headers.get("Accept") ?? "").includes("text/html");
      // curl and other clients get only the IP
      if (!wantsHtml) return respond((data.ip ?? "") + "\n", TEXT);

      // Browsers get the page, locked down with a per-request nonce CSP
      const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
      return respond(page(data, nonce), HTML, 200, {
        "content-security-policy":
          `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; img-src data:; ` +
          "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      });
    }

    case "/detail":
      return respond(JSON.stringify(collect(request), null, 2) + "\n", JSON_TYPE);

    default:
      return respond("Not found\n", TEXT, 404);
  }
}

export default {
  async fetch(request) {
    try {
      return route(request);
    } catch (err) {
      console.error(err); // visible in Workers logs
      return respond("Internal Server Error\n", TEXT, 500);
    }
  },
};
