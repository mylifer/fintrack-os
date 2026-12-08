# Missing Auth/Authz Analysis Results: FinTrack OS

Scan date: 2026-12-08. Read-only static review. Scope: `src/proxy.ts`, `src/app/api/**`,
`src/app/auth/callback/route.ts`, server-component pages, and the Supabase RLS / RPC
layer in `supabase/migrations/` (0001–0038), with focus on the viewer role, MFA (aal2)
gating and security-definer functions.

Note on method: the skill's recon/batch phases were run inline by one agent (no
sub-agent tool was available), so no intermediate files were produced.

## Executive Summary
- Endpoints / functions analyzed: 22
- Vulnerable: 0
- Likely Vulnerable: 0
- Not Vulnerable: 22
- Needs Manual Review: 0

No missing-authentication or broken function-level authorization issue was found.
One verified issue outside this skill's scope (open redirect in `/auth/callback`)
is recorded at the end so it is not lost.

## Permission System Summary
- Roles: anonymous, authenticated (aal1 / aal2), and per-workspace `owner`, `editor`,
  `viewer` (`workspace_members.role`).
- Server tier auth: `src/proxy.ts` calls `supabase.auth.getUser()` on every matched
  request; `/api/*` without a user returns 401, pages redirect to `/login`; users with a
  verified factor and a non-aal2 token get 401 `mfa_required` / redirect (fail-closed).
- Data tier auth: RLS on every public table (`to authenticated`), restrictive
  `*_mfa_required` policies, restrictive `*_viewer_no_insert/update/delete` policies on
  every table carrying the `set_workspace_owner` trigger (auto-applied by event trigger).

## Findings

### [NOT VULNERABLE] Proxy auth / MFA gate and matcher
- **File**: `src/proxy.ts`
- **Protection**: Public paths are exact-match (`/login`, `/register`, `/forgot-password`;
  flow paths `/auth/callback`, `/reset-password`; `/api/csp-report`). `/api/version` is
  excluded via matcher with `$`. MFA pending check runs before the generic auth check and
  treats an unreadable `aal` as not-aal2. `AUTH_BYPASS` only when `NODE_ENV !== 'production'`.
  Client-supplied `USER_ID_HEADER` is always deleted before forwarding.
- **Matcher exclusions checked**: paths ending in image extensions or starting with
  `_next/static`, `_next/image`, `favicon.ico`, `sw.js`, `manifest.webmanifest` skip the
  proxy. No API route can match these, and every page (including the server-component
  pages such as `accounts/[id]`, `tags/[tag]`) only passes URL params to a client
  component; no server-side data is rendered, so reaching a page shell without the proxy
  exposes no data (data still requires a Supabase session + RLS).

### [NOT VULNERABLE] GET /api/prices, /api/prices/history, /api/prices/tefas, /api/prices/market
- **File**: `src/app/api/prices/**/route.ts`
- **Protection**: Proxy requires an authenticated, MFA-satisfied session; handlers return
  public market data only (no user data, no writes). Rate-limited per verified user id.

### [NOT VULNERABLE] GET /api/brand-logo, GET /api/favicon, GET /api/tufe
- **File**: `src/app/api/brand-logo/route.ts`, `src/app/api/favicon/route.ts`, `src/app/api/tufe/route.ts`
- **Protection**: Proxy auth + MFA gate; public third-party data only; rate-limited.
  (SSRF aspects are covered by the SSRF skill.)

### [NOT VULNERABLE] POST /api/csp-report (intentionally unauthenticated)
- **File**: `src/app/api/csp-report/route.ts`
- **Protection**: Log-only sink; body capped at 16 KB (streamed count), max 10 reports,
  fields clipped and query strings stripped, rate-limited by IP. No data read or written.

### [NOT VULNERABLE] GET /api/version (intentionally unauthenticated)
- **File**: `src/app/api/version/route.ts`
- **Protection**: Returns only the public commit SHA / build id.

### [NOT VULNERABLE] GET /auth/callback (authentication function itself)
- **File**: `src/app/auth/callback/route.ts`
- **Protection**: Establishes a session only after Supabase verifies the PKCE code or
  `token_hash`; no privileged action without a valid email-link credential.
  (See out-of-scope open redirect below.)

### [NOT VULNERABLE] Workspace data tables (11 data tables + transaction_rules, transaction_history, activity_log)
- **File**: `supabase/migrations/0021_workspace_sharing.sql`, `0025`, `0028`, `0029`, `0030`
- **Protection**: Permissive policies = own row or member workspace. Viewer writes are
  blocked by restrictive INSERT/UPDATE(USING + WITH CHECK)/DELETE policies keyed on
  `my_readonly_workspace_ids()`; upserts onto existing rows hit UPDATE USING and error.
  `set_workspace_owner` + `workspace_move_guard` stop moving rows across workspaces or
  planting rows in another user's shared workspace. Restrictive MFA policy on each table.

### [NOT VULNERABLE] RPC create_workspace_invite(p_workspace[, p_role])
- **File**: `supabase/migrations/0030_activity_log.sql` (latest definition), `0028`
- **Protection**: Security invoker; requires `auth.uid()` + `mfa_satisfied()`, workspace
  must be the caller's own non-default, non-deleted workspace; role limited to
  editor/viewer. Direct inserts into `workspace_invites` additionally require
  `workspace_owner(workspace_id) = auth.uid()` (viewers/editors cannot invite).

### [NOT VULNERABLE] RPC accept_workspace_invite(p_token) (security definer)
- **File**: `supabase/migrations/0028_workspace_viewer_role.sql`
- **Protection**: Requires session + MFA; token looked up by sha256 hash, single use,
  expiry enforced, owner cannot rejoin, owner row never downgraded. Membership role
  comes from the invite row (set only by the owner).

### [NOT VULNERABLE] RPC set_workspace_member_role (security definer)
- **File**: `supabase/migrations/0028_workspace_viewer_role.sql`
- **Protection**: Session + MFA; `workspace_owner(p_workspace) = auth.uid()` required;
  only editor/viewer values; owner row excluded.

### [NOT VULNERABLE] workspace_members / workspace_invites direct table access
- **File**: `supabase/migrations/0021_workspace_sharing.sql`
- **Protection**: No UPDATE grant/policy on members. INSERT only `role='owner'` for the
  caller's own non-default workspace. DELETE only non-owner rows, by self or owner.
  Invites visible/deletable only by creator. Restrictive MFA policies on both.

### [NOT VULNERABLE] Security-definer helpers my_workspace_ids, my_readonly_workspace_ids, workspace_owner, mfa_satisfied
- **File**: `0013`, `0021`, `0028`
- **Protection**: `search_path = ''`, revoked from public/anon, read-only, scoped to
  `auth.uid()` (workspace_owner returns only an owner uuid for a known workspace id).

### [NOT VULNERABLE] RPC delete_my_account (security definer)
- **File**: `supabase/migrations/0013_account_security.sql`
- **Protection**: Requires `auth.uid()` and `mfa_satisfied()`; deletes only the caller's rows.

### [NOT VULNERABLE] RPC restore_user_backup / _restore_tombstone
- **File**: `supabase/migrations/0035_restore_stamps_updated_at.sql`
- **Protection**: Both security invoker (RLS, viewer and MFA policies apply);
  `target_user_id`/`uid` must equal `auth.uid()`; table name allowlisted. Calling
  `_restore_tombstone` directly only tombstones the caller's own rows (shared rows carry
  the owner's `user_id`, so editors/viewers cannot touch them).

### [NOT VULNERABLE] RPC get_price_snapshot / put_price_snapshot
- **File**: `supabase/migrations/0036_price_snapshots.sql`
- **Protection**: Security invoker; table is now per-user (`user_id` PK, owner-only RLS,
  FORCE RLS, MFA restrictive). No cross-user write surface remains.

### [NOT VULNERABLE] statement_drafts, account_documents, user_backups, savings_goals, error_logs
- **File**: `0005`, `0015`, `0020`, `0024`, `0032`, `0034`
- **Protection**: Owner-only policies `to authenticated` + MFA restrictive (error_logs is
  insert-only, no read policy). Prune functions are trigger-only and revoked.

### [NOT VULNERABLE] Storage buckets receipts / statements
- **File**: `supabase/migrations/0019_receipts.sql`, `0032_account_documents.sql`
- **Protection**: First folder segment must equal `auth.uid()`; restrictive MFA policy per bucket.

### [NOT VULNERABLE] DDL/trigger security-definer functions
- **File**: `0010` (`rls_auto_enable`), `0026`, `0028`, `0037`
- **Protection**: Event-trigger / trigger functions cannot be invoked via RPC; the
  `ensure_*` helpers are revoked from authenticated.

## Out-of-scope observation (verified, report under open redirect)

### Open redirect in `/auth/callback` via tab/newline in `next`
- **File**: `src/app/auth/callback/route.ts` (`safeNext`, lines 20-23 and the
  `NextResponse.redirect(new URL(...))` call)
- **Issue**: `safeNext` rejects `//` and `/\` but not `/<TAB>/` or `/<LF>/`. The WHATWG
  URL parser strips tab/newline, so `new URL("/\t/evil.com", base)` becomes
  `https://evil.com/` (reproduced with Node).
- **Precondition**: the code / `token_hash` must verify. An attacker can use a valid
  `token_hash` for their own account (e.g. from their own magic-link email), so the
  victim is logged into the attacker's account (login CSRF) and then sent off-site.
- **Example**: `/auth/callback?token_hash=<ATTACKER_HASH>&type=magiclink&next=/%09/evil.com`
- **Fix**: after building the URL, accept it only if `url.origin === request.nextUrl.origin`,
  or reject any `next` containing control characters / not matching `^/[A-Za-z0-9]`.
