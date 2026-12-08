# Architecture: FinTrack OS

**Scan date:** 2026-12-08 (fresh scan; previous report 2026-07-17 is in git history).

Personal/family finance PWA. It is **offline-first and local-first**. All data lives in the browser (IndexedDB via Dexie) and syncs to Supabase (Postgres + Auth + Storage), which is both the cloud source of truth and the boundary that keeps tenants apart.

The Next.js server tier is thin:
- an auth/CSP **proxy** (`src/proxy.ts`);
- a few **read-only API routes** that fetch public market, brand and inflation data;
- the **auth callback** route.

The security-critical path is **browser → Supabase (PostgREST, RPC, Storage)**, protected by Row-Level Security. Since July 2026, these areas were added:
- workspace sharing (owner, editor and viewer roles, invite links)
- MFA (aal2) enforcement
- statement drafts
- a statement/document archive and receipts in Storage
- transaction history and activity log
- price snapshots
- a sync cursor
- the TÜFE route

## Technology Stack

| Category | Details |
|---|---|
| Languages | TypeScript, SQL (PostgreSQL/Supabase), plain JS service worker (`public/sw.js`) |
| Frameworks | Next.js 16.4.6 (App Router, proxy = middleware), React 19.2.4, Radix UI, Tailwind v4, Recharts, Zustand 5, Zod 4 |
| Client persistence | Dexie 4 (IndexedDB `fintrack-os`), synced tables plus `_outbox`; localStorage for UI state and caches (pull cursor, TÜFE extra months, logos) |
| Client-side parsing | `pdfjs-dist` and `tesseract.js` (OCR, Turkish data) parse bank statements, receipts and PDFs **in the browser**; `fflate` handles zip/xlsx. Files are untrusted user input parsed client-side |
| Databases | Supabase Postgres (cloud truth), Supabase Storage (private buckets `receipts` 5 MB and `statements` 20 MB, with MIME allowlists), IndexedDB (device) |
| Auth mechanism | Supabase Auth: email + password, optional TOTP MFA. Session lives in cookies via `@supabase/ssr`. The proxy calls `getUser()`, checks the `aal` claim when MFA is enrolled (fail-closed), and returns 401 JSON for `/api/*` or redirects pages to `/login`. RLS uses `user_id = auth.uid()` or workspace membership (`my_workspace_ids()`), restrictive viewer policies (`my_readonly_workspace_ids()`) and restrictive `_mfa_required` policies (`mfa_satisfied()`) |
| Infrastructure | Vercel (production); GitHub Actions CI (`ci.yml`: typecheck, lint, unit tests, build, e2e, plus a database job that runs all migrations on a fresh Postgres and runs RLS/sync rule tests; `guvenlik.yml`: npm audit). iOS workflows exist (`ios.yml`, `ios-testflight.yml`). Security headers come from `next.config.ts`; the CSP is an **enforced** per-request nonce CSP set in `src/proxy.ts` |
| External services | Supabase; fawazahmed0 currency-api (jsDelivr / pages.dev); Yahoo Finance; Truncgil; TEFAS; Clearbit and Wikidata (brand logos); Google favicons (via `/api/favicon`); TCMB inflation page (`/api/tufe`); api.iconify.design; Vercel vitals |

## Architecture Overview

The app is a monolithic Next.js app built as a **thick client over a thin backend**. Business logic runs client-side in `src/lib/**` and the Zustand stores: balances, budgets, debts, investments, recurring transactions, statement parsing and classification, reconciliation, and inflation.

Server-side code:
- `src/proxy.ts`:
  - auth gate, including MFA;
  - nonce CSP;
  - strips any client-supplied user-id header and re-sets it from `getUser()` for rate limiting;
  - public paths: `/login`, `/register`, `/forgot-password`, `/api/csp-report`, `/api/version`, static assets;
  - unauthenticated visits to `/davet/*` (invite pages) redirect to login with `next`.
- `src/app/auth/callback/route.ts`: email-link return point. Handles PKCE `code` and `token_hash`, and validates `next` with `safeNext()` (same-origin path only).
- `src/app/api/**` (all GET except csp-report). Each route has an in-process sliding-window rate limit (`src/lib/server/rate-limit.ts`, keyed by the verified user id or IP).
  - `prices`, `prices/history`, `prices/tefas`, `prices/market`: market data.
  - `brand-logo`: name → domain via Clearbit and Wikidata.
  - `favicon?domain=`: server-side fetch of a favicon for a user-supplied domain.
  - `tufe`: TCMB page scrape, 6 h in-process cache.
  - `csp-report` (POST, unauthenticated): size- and rate-limited log sink.
  - `version`: build id for UpdateWatcher.
- No Server Actions.

Key client modules:
- `src/lib/sync/engine.ts`
  - Outbox pattern: `localUpsert`, `localPatch`, `localBatch`, `softDelete` write to Dexie and `_outbox` in one transaction; `flushOutbox` re-stamps `user_id` from the live session and upserts.
  - `reconcilingPull` does full or delta pulls using the server-stamped `synced_at` cursor (migration 0037). There is also a local-only mode.
  - Guards: `guardUserSwitch`, `ownerId` tagging, read-only workspace pending drop.
- `src/lib/sharing.ts`: workspace RPCs `create_workspace_invite`, `accept_workspace_invite`, `set_workspace_member_role`, and member and invite tables.
- `src/lib/account.ts`: `delete_my_account` RPC and MFA helpers.
- `src/lib/backup-sync.ts`: the `restore_user_backup(payload, target_user_id)` RPC (security invoker, self-only) and `user_backups`.
- `src/lib/account-documents.ts` and `src/lib/receipts.ts`: Storage upload and download under `<uid>/...` plus the `account_documents` table.
- `src/lib/price-snapshot.ts`: `get_price_snapshot` and `put_price_snapshot` RPCs (shared price cache).
- `src/components/statement-import/**`: parses PDF/CSV/XLSX/image statements client-side; drafts go to `statement_drafts`.
- `src/lib/auth.ts`: logout and user switch call `clearLocalData`, which clears storage first, then Dexie.

## Data Flow

**Registration and login.** The client calls the Supabase Auth API directly, with generic error messages. If MFA is enrolled, the proxy keeps aal1 sessions out of the app and away from `/api` until the TOTP code is verified. Password reset and email change go through `/auth/callback`, then `/reset-password`.

**Request gating.** The proxy runs on every non-static request:
1. Generates a nonce and sets the enforced CSP.
2. Refreshes the session and calls `getUser()`.
3. Sends an unauthenticated `/api/*` request a 401 and redirects unauthenticated pages to `/login`.
4. Sends an MFA-pending `/api/*` request a 401 `mfa_required`.

**Core mutation.** The UI calls a store action, which writes to Dexie and the outbox. A flush upserts to PostgREST, with `user_id` forced to the session user. RLS checks ownership or workspace membership. Viewers are blocked by restrictive insert, update and delete policies. Server triggers handle the rest:
- `set_workspace_owner`: the owner of a workspace row;
- `workspace_move_guard`: moving rows between workspaces;
- `stamp_synced_at`: server-side time stamping;
- the sync-integrity triggers from 0016: stale-write rejection based on `updated_at`.

**Sync-down.** Pulls page through the data with `.eq(user_id)` or a workspace filter (RLS is the real gate). Delta pulls use `.gt('synced_at', cursor - 5min)`.

**Sharing.**
1. The owner creates an invite (RPC, security definer, returns a token).
2. The invitee opens `/davet/<token>` while logged in, which calls the `accept_workspace_invite` RPC; that adds a member row with the invite's role.
3. The owner can change roles with `set_workspace_member_role`.
4. Shared rows are readable by members; writes are allowed only for editors and the owner.

**Documents and receipts.** The client uploads to the private bucket at `<auth.uid()>/<...>`; Storage RLS checks the first folder segment against `auth.uid()`. Viewing uses signed URLs or downloads. `account_documents` rows are owner-only plus MFA.

**Backup and restore.** The JSON export is validated client-side. Restore calls the RPC, which asserts `target_user_id = auth.uid()` and then does an atomic delete and reinsert, with tombstones via `_restore_tombstone`. Note: `_restore_tombstone(tbl text, uid uuid, …)` is granted to `authenticated`.

**Account deletion.** The `delete_my_account()` RPC (security definer).

**Market, logo, favicon and TÜFE routes.** Server-side fetches to fixed upstream hosts with validated parameters. `/api/favicon` takes a user-supplied `domain`, which is an SSRF-relevant input. `/api/brand-logo` takes a user-supplied `name`.

## Entry Points

| Entry Point | Type | Auth Required | Description |
|---|---|---|---|
| `src/proxy.ts` | HTTP proxy (middleware) | Enforces auth | Session refresh, auth and MFA gate, nonce CSP, user-id header sanitizing |
| `GET /auth/callback?code=&token_hash=&type=&next=` | Route handler | No | Exchanges the email-link code or OTP for a session cookie; `next` is restricted by `safeNext` |
| `GET /api/prices` | Route handler | Yes | FX and gold quotes, no input |
| `GET /api/prices/history?asset=&from=&code=` | Route handler | Yes | Historical series; validated enum, date and code |
| `GET /api/prices/tefas?codes=` | Route handler | Yes | TEFAS fund prices; codes `^[A-Z0-9]{2,6}$`, max 30 |
| `GET /api/prices/market?…` | Route handler | Yes | Stock and market quotes (Yahoo); symbols are user input |
| `GET /api/brand-logo?name=` | Route handler | Yes | Brand to domain via Clearbit and Wikidata |
| `GET /api/favicon?domain=` | Route handler | Yes | Server fetches a favicon for a user-supplied domain (SSRF surface) |
| `GET /api/tufe` | Route handler | Yes | Scrapes the fixed TCMB URL; parsed months only |
| `POST /api/csp-report` | Route handler | **No** | CSP violation sink; size- and rate-limited |
| `GET /api/version` | Route handler | **No** | Build id |
| `/login`, `/register`, `/forgot-password`, `/reset-password` | Client pages | No (reset needs a recovery session) | Supabase Auth |
| `/davet/[token]` | Client page | Yes (redirects to login) | Accepts a workspace invite via RPC |
| `/(main)/*` (dashboard, transactions, accounts, ekstre-yukle, settings, …) | Client pages | Yes | SPA; data through the Supabase browser client |
| Supabase PostgREST (22 public tables) | External API | Supabase session + RLS | Primary CRUD |
| RPC `restore_user_backup`, `_restore_tombstone` | External RPC | authenticated | Full-account replace (self-only check in the parent RPC) |
| RPC `create_workspace_invite`, `accept_workspace_invite`, `set_workspace_member_role`, `my_workspace_ids`, `my_readonly_workspace_ids`, `workspace_owner`, `mfa_satisfied` | External RPC (several security definer) | authenticated | Sharing and authorization helpers |
| RPC `delete_my_account` | External RPC (security definer) | authenticated | Deletes the caller's account and data |
| RPC `get_price_snapshot`, `put_price_snapshot` | External RPC | authenticated | Per-user price cache (caller's own row only) |
| Supabase Storage buckets `receipts` and `statements` | External API | authenticated + storage RLS | Owner folder `<uid>/` |
| Service worker `public/sw.js` | Browser | n/a | Caches static assets and JS chunks |

## Trust Boundaries

- **Browser → Next.js proxy and routes:** every header, cookie and parameter is attacker-controlled. The proxy is the only server-side auth gate for pages and `/api`. Routes that make outbound fetches based on user input (`favicon`, `brand-logo`, `prices/market`, `prices/history`, `prices/tefas`) are the SSRF surface.
- **Browser → Supabase:** the main tenant-isolation boundary. RLS is authoritative:
  - owner-only for personal tables;
  - membership for workspace-scoped tables;
  - restrictive viewer and MFA policies on top.
  
  Security-definer functions (invites, membership, owner triggers, delete account, viewer policy DDL) run with elevated rights and must validate the caller. `error_logs`, `workspace_members` and `workspace_invites` have RLS enabled but **not FORCE** (this matters only for the table owner role).
- **Workspace members:** a semi-trusted peer user. Editors can write shared rows; viewers must not be able to. Invite tokens are bearer secrets.
- **Price cache (`price_snapshots`):** per-user (one row per user; RPCs touch only the caller's row) — verified during the scan, not a cross-user surface.
- **User-supplied files:** statement PDFs, XLSX, CSV and images are parsed in the browser (pdf.js, tesseract, fflate) and uploaded to Storage. Size and MIME limits are enforced by the bucket configuration.
- **Next.js server → third parties:** fixed hosts, timeouts and in-memory caches. Responses are parsed as JSON or HTML (TCMB regex).
- **Device-local data:** IndexedDB and localStorage are per-origin, not per-user. `guardUserSwitch` and `clearLocalData` provide isolation on shared devices.

## Sensitive Data Inventory

| Data Type | Where Stored | How Accessed | Protection |
|---|---|---|---|
| Credentials, MFA secrets | Supabase Auth | `supabase.auth.*` | Managed by Supabase; aal2 enforced via the proxy and restrictive RLS |
| Session tokens | Cookies (`@supabase/ssr`) | Browser client, proxy, callback | HTTPS/HSTS; cleared on logout |
| Financial records (transactions, accounts, cards, debts, investments, budgets, recurring, goals, payment plans and occurrences, rules) | Supabase tables + IndexedDB | PostgREST, Dexie | RLS owner/workspace + MFA; local wipe on user switch |
| Transaction history and activity log (old/new values) | `transaction_history`, `activity_log` | PostgREST | RLS (owner/workspace) + MFA |
| Bank statements, documents, receipts (files) | Storage `statements`, `receipts`; `account_documents` metadata | Storage API (signed URLs) | Private buckets, folder = uid, MIME/size limits |
| Statement drafts (parsed statement content) | `statement_drafts` | PostgREST | Owner-only + MFA; prune function |
| People / recipients PII | `people` | PostgREST; names sent to `/api/brand-logo`, domains to `/api/favicon` | RLS; logo lookups expose merchant names and domains to third parties |
| Full-account backups | `user_backups` (jsonb), exported JSON files | RPC/select | Owner-only, immutable; self-only restore |
| Workspace invite tokens | `workspace_invites` | RPC create/accept | Bearer secret; RLS without FORCE |
| Error logs | `error_logs` | Insert from client | RLS (not FORCE); prune function |
| Supabase URL and anon key | `NEXT_PUBLIC_*` | Public by design | RLS is the guard. No service-role key in the repo or in Vercel (removed 2026-12-08 together with web push) |
| Market/TÜFE caches | In-process memory | Server only | Public data |

### Recon notes for detectors
- **IDOR and authorization:** the real surface is RLS and the security-definer RPCs. Focus on:
  - workspace membership, invite accept and role change;
  - `_restore_tombstone` being callable directly;
  - `delete_my_account`;
  - Storage folder policies;
  - non-FORCE RLS tables.
- **SSRF:** `/api/favicon?domain=` (user-supplied host), `/api/brand-logo` (Wikidata id interpolation), `/api/prices/market` symbols.
- **XSS:** `dangerouslySetInnerHTML` appears only in `src/app/layout.tsx` (static theme script, nonce) and `src/components/ui/chart.tsx` (shadcn chart CSS variables built from config). Also check rendering of file and statement content, and any `href` built from user data (people URLs, document links).
- **File upload:** client-side parsing plus Storage upload; check how filenames and paths are built (`<uid>/...`) and the content types.
- **Open redirect:** `/auth/callback` `next` and proxy `next` for `/davet/`.
- **No GraphQL, no server-side SQL string building, no server-side templating, no JWT signing.** The proxy decodes the access-token payload only to read `aal`, after `getUser()` has verified the session.
