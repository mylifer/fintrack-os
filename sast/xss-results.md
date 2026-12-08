# XSS Analysis Results: FinTrack OS

**Scan date:** 2026-12-08

## Executive Summary
- Sink sites analyzed: 9
- Vulnerable: 0
- Likely Vulnerable: 0
- Not Vulnerable: 9
- Needs Manual Review: 0

No exploitable XSS was found. The app renders everything through React JSX (auto-escaped). The only raw-HTML sinks hold static or dead code. Every URL sink gets either an internal path, an encoded parameter, or a Supabase-issued signed URL. On top of this, the enforced nonce + `'strict-dynamic'` CSP (`src/proxy.ts`) blocks parser-inserted scripts, so it is a second layer of defence.

## Findings

### [NOT VULNERABLE] Theme-restore inline script (`dangerouslySetInnerHTML`)
- **File**: `src/app/layout.tsx` (line ~71)
- **Component**: `RootLayout`, `<Script id="theme-restore" nonce={nonce}>`
- **Reason**: The script body is a hardcoded string literal. It reads `localStorage['fintrack-theme']` only to compare it with `'dark'` and add a class. No data is interpolated. The `--sb-fav-h` style value on `<html>` comes from `parseFavHeight()` (`src/lib/sidebar-fav-height.ts`), which turns the cookie into a number clamped to 0..800.

### [NOT VULNERABLE] shadcn `ChartStyle` `<style dangerouslySetInnerHTML>`
- **File**: `src/components/ui/chart.tsx` (lines 62-85)
- **Component**: `ChartStyle` / `ChartContainer`
- **Reason**: This is dead code: nothing in `src/` imports `@/components/ui/chart`. Even if it were used, the sink is CSS inside a `<style>` element, and the `config` keys and colors would come from developer-written chart configs. A future caller that passes user-controlled config keys or colors (for example a category name or color) could break out of `</style>`. Keep that in mind if this component is ever adopted.

### [NOT VULNERABLE] Receipt open: `win.location.href = url` on a same-origin `about:blank` popup
- **File**: `src/components/transactions/ReceiptField.tsx` (lines 44-56)
- **Reason**: `url` always comes from `supabase.storage.createSignedUrl()` (`src/lib/receipts.ts:90`). That is an `https://<supabase-host>/storage/v1/object/sign/...` URL built by the SDK, so it can never be a `javascript:` URL. The stored `receipt.path` only selects the object. The file opens on the Supabase origin, not the app origin, and the bucket has a MIME allowlist.

### [NOT VULNERABLE] Account document open/download: `win.location.href = url`
- **File**: `src/components/accounts/AccountDocuments.tsx` (lines 97-110)
- **Reason**: This works the same way as the receipt flow. `documentUrl()` (`src/lib/account-documents.ts:283`) returns only a Supabase signed URL. `doc.name` goes only into the SDK's `download` filename option.

### [NOT VULNERABLE] Post-login hard navigation `window.location.assign(next)`
- **File**: `src/lib/auth.ts` (line 42); callers in `src/app/login/page.tsx`, `register`, `reset-password`
- **Reason**: `next` is either the default `'/dashboard'` or `safeInviteNext(searchParams.get('next'))` (`src/lib/sharing.ts:162`). That check accepts only `^/davet/[0-9a-f]{64}$`, so a `javascript:` URL or an off-site URL cannot get through.

### [NOT VULNERABLE] Person/recipient URL (`person.url`)
- **File**: `src/components/people/PersonAvatar.tsx` (lines 35-52), `src/lib/favicon.ts`
- **Reason**: The URL is never rendered as an `href`. `new URL()` reduces it to a hostname, which is used only as `/api/favicon?domain=${encodeURIComponent(...)}` in an `<img src>`.

### [NOT VULNERABLE] `/api/favicon` proxied image response
- **File**: `src/app/api/favicon/route.ts`
- **Reason**: The upstream is fixed to `https://www.google.com/s2/favicons`, and the domain passes `isFaviconDomain()`. Only `image/*` responses up to 200 KB are passed on, with `X-Content-Type-Options: nosniff`, and the endpoint needs a login. No attacker-chosen HTML/SVG origin is involved.

### [NOT VULNERABLE] Account / brand logo `<img src>` from user-supplied icon URL
- **File**: `src/components/accounts/AccountAvatar.tsx:94`, `src/components/accounts/AccountFormModal.tsx:421`, `src/components/ui/LogoTile.tsx:119`
- **Reason**: The value is used only as an `<img src>`. Images never run script (SVG loaded through `<img>` runs no script, and `javascript:` does not execute in `img src`). CSP `img-src` also limits where images can load from: self, data:, blob:, iconify, and Google favicons.

### [NOT VULNERABLE] Service worker offline fallback HTML
- **File**: `public/sw.js` (lines 23-55)
- **Reason**: The template only interpolates two hardcoded Turkish strings, picked by `navigator.onLine`. `location.host` is written with `textContent`. Navigation caching stores only same-origin, non-redirected 200 responses, and `/api/*` is bypassed.

### Other areas checked (no sinks)
- **Statement import** (`src/components/statement-import/**`, `src/lib/statement-import/**`): parsed PDF/CSV/XLSX/OCR text is rendered only as JSX text. There is no `innerHTML`, `DOMParser` (XLSX is parsed with regex), or `eval`.
- **All other `href` / `router.push` sinks** (TransactionList, sidebar, command palette, `globalSearch`, MobileDashboard, tags, subscriptions, people boards): the targets are hardcoded internal paths plus record IDs, or values passed through `encodeURIComponent`. No `<a href>` takes a raw user string.
- There is no `eval`, `new Function`, string `setTimeout`, `postMessage` handler, `insertAdjacentHTML`, or `document.write` in `src/` or `public/sw.js`.
