# SSRF Analysis Results: FinTrack OS

**Scan date:** 2026-12-08 (static, read-only; no requests made to production)

## Executive Summary
- Outbound call sites analyzed: 10
- Vulnerable: 0
- Likely Vulnerable: 0
- Not Vulnerable: 10
- Needs Manual Review: 0

Every server-side outbound request goes to a **hardcoded host**. User input reaches only the
query string, a JSON body, or a single path segment. Each of these is checked against a strict
regex and/or passed through `encodeURIComponent` first. No route lets the caller pick the
scheme, host, port, or a full URL. Other checks:
- No Server Actions.
- No `images.remotePatterns` (next/image optimizer), rewrites, or redirects in `next.config.ts`.
- The proxy makes no outbound calls except to the env-configured Supabase URL.

## Findings

### [NOT VULNERABLE] Favicon fetch via Google s2
- **File**: `src/app/api/favicon/route.ts` (lines 18-26), validator `src/lib/favicon.ts` (line 8)
- **Endpoint / function**: `GET /api/favicon?domain=`
- **Reason**:
  - The host is fixed: `https://www.google.com/s2/favicons?domain=…`.
  - The user value is lower-cased and must match a strict DNS-name regex. Labels are
    `[a-z0-9-]`, the TLD is alphabetic, and IPs, ports, `/`, `@` and `:` are all rejected.
  - The value is then `encodeURIComponent`-encoded into the query string.
  - Google, not this server, contacts the named domain. Redirects can only come from Google
    (gstatic).
  - The response must be `image/*` and at most 200 KB.
  - Residual risk: some privacy exposure, because domains are sent to Google. This is not SSRF.

### [NOT VULNERABLE] Brand-logo lookup (Clearbit + Wikidata search)
- **File**: `src/app/api/brand-logo/route.ts` (lines 90-93, 109-112)
- **Endpoint / function**: `GET /api/brand-logo?name=` → `fromClearbit`, `fromWikidata`
- **Reason**: The hosts are fixed (`autocomplete.clearbit.com`, `www.wikidata.org`). The user
  `name` is limited to 2-64 characters and is `encodeURIComponent`-encoded into the query string
  only.

### [NOT VULNERABLE] Wikidata EntityData fetch with interpolated entity id
- **File**: `src/app/api/brand-logo/route.ts` (lines 116-119)
- **Endpoint / function**: `fromWikidata`
- **Reason**:
  - `e.id` is placed in the path unencoded, but it comes from Wikidata's own search response,
    not from the caller.
  - The host is fixed at `www.wikidata.org`, so even a malformed id could not change the
    destination host.
  - The returned P856 URL is only parsed for `hostname` and returned to the client. It is never
    fetched server-side.

### [NOT VULNERABLE] Yahoo chart fetch (market quotes and history)
- **File**: `src/lib/server/yahoo.ts` (lines 13, 39-50); callers `src/app/api/prices/market/route.ts` (lines 34-44), `src/app/api/prices/history/route.ts` (lines 156-159)
- **Endpoint / function**: `fetchYahooChart` via `GET /api/prices/market?assets=` and `GET /api/prices/history?asset=MARKET&code=`
- **Reason**:
  - The base is fixed: `https://query1.finance.yahoo.com/v8/finance/chart/`.
  - `parseMarketAsset` enforces `BIST:[A-Z0-9]{3,6}` or `CRYPTO:[A-Z0-9]{2,10}`.
  - The symbol is suffixed (`.IS` or `-USD`) and `encodeURIComponent`-encoded.
  - `period1` and `period2` come from a `from` value already validated as `\d{4}-\d{2}-\d{2}`.

### [NOT VULNERABLE] TEFAS fund series POST
- **File**: `src/lib/server/tefas-api.ts` (lines 8, 37-40); callers `src/app/api/prices/tefas/route.ts`, `src/app/api/prices/history/route.ts` (lines 164-168)
- **Endpoint / function**: `fetchTefasSeries`
- **Reason**: The URL is a constant (`https://www.tefas.gov.tr/api/funds/fonFiyatBilgiGetir`).
  The fund code is checked against `^[A-Z0-9]{2,6}$` and sent only inside the JSON body.

### [NOT VULNERABLE] fawazahmed0 currency-api fetch (history)
- **File**: `src/app/api/prices/history/route.ts` (lines 37-47, 59)
- **Endpoint / function**: `usdUrls` / `fetchUsd`
- **Reason**:
  - `tag` is used both in the path and as a `*.currency-api.pages.dev` subdomain, but it is
    built server-side.
  - It comes from `sampleDates()` (`Date#toISOString`) or the literal `'latest'`.
  - The user `from` value only seeds a `Date`, and only after it passes the date regex.

### [NOT VULNERABLE] fawazahmed0 currency-api fetch (live prices)
- **File**: `src/app/api/prices/route.ts` (lines 16-30)
- **Endpoint / function**: `fetchUsdRates`
- **Reason**: The route takes no user input. Tags are `'latest'` or server-generated ISO dates.

### [NOT VULNERABLE] Yahoo GC=F gold fetch
- **File**: `src/app/api/prices/route.ts` (lines 62-65)
- **Endpoint / function**: `fetchGoldUsd`
- **Reason**: The URL is fully hardcoded.

### [NOT VULNERABLE] Truncgil Turkish gold fetch
- **File**: `src/app/api/prices/route.ts` (line 99)
- **Endpoint / function**: `fetchTurkishGold`
- **Reason**: The URL is fully hardcoded (`https://finans.truncgil.com/v4/today.json`).

### [NOT VULNERABLE] TCMB TÜFE scrape
- **File**: `src/app/api/tufe/route.ts` (line 20), constant `src/lib/inflation/tcmb.ts` (line 14)
- **Endpoint / function**: `GET /api/tufe`
- **Reason**: The URL is the hardcoded constant `TCMB_TUFE_URL`, and the route takes no request
  parameters.
