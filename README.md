# ichil.ir

Cloudflare Worker that shows your IP — plain JS, single file, zero dependencies.

## Endpoints

| Path | Client | Response |
| --- | --- | --- |
| `GET /` | non-browser (`Accept` lacks `text/html`) | IP only, `text/plain` + newline |
| `GET /` | browser | single-file HTML page (table + copy button) |
| `GET /detail` | anyone | pretty-printed JSON |
| other | anyone | 404 plain text |

Only `GET`/`HEAD` allowed (405 otherwise). All responses send `cache-control: no-store`.

Fields: `ip, country, region, city, postalCode, continent, latitude, longitude,
timezone, asn, asOrganization, colo, httpProtocol, tlsVersion, user_agent,
accept_language, headers`.

## Run locally

```bash
wrangler dev
```

## Deploy

```bash
wrangler deploy
```

## Curl tests

```bash
# 1. non-browser → IP only
curl -s http://localhost:8787/
curl -s -H 'Accept: application/json' http://ichil.ir/

# 2. browser → HTML page
curl -s -H 'Accept: text/html' http://localhost:8787/ | head

# 3. detail → JSON
curl -s http://localhost:8787/detail

# 4. other path → 404
curl -si http://localhost:8787/nope | head -1

# 5. method not allowed → 405
curl -si -X POST http://localhost:8787/ | head -1
curl -si -X DELETE http://localhost:8787/detail | head -1
```
