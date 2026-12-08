# JWT Analysis Results: FinTrack OS

## Executive Summary
- Verification sites analyzed: 1 (an unverified decode site that relies on an earlier verification)
- Vulnerable: 0
- Likely Vulnerable: 0
- Not Vulnerable: 1
- Needs Manual Review: 0

## Recon notes (2026-12-08)

- **No app-side issuance or signing.** No `jsonwebtoken`, `jose` or `jwt-decode` dependency. Supabase Auth (GoTrue) issues and signs all tokens with project keys that are not in this repo. No JWT secret or `service_role` key is referenced in `src/` (migrations only `grant ... to service_role`).
- **Verification is delegated to Supabase:**
  - `supabase.auth.getUser()` in `src/proxy.ts:159`: a server round-trip to `/auth/v1/user`, which checks signature and expiry.
  - PostgREST/Storage verify the JWT on every browser → Supabase call; RLS reads verified claims through `auth.uid()` and `auth.jwt()`.
- **Client-side `getSession()` calls** (`src/lib/auth.ts`, `sharing.ts`, `receipts.ts`, `account-documents.ts`, `price-snapshot.ts`, `error-reporter.ts`, `src/app/reset-password/page.tsx`) only read the local session to attach or inspect the user's own token. They gate no server-side trust.
- **`atob` in `src/lib/app-lock.ts`** is a byte helper for the local app-lock (PIN) key material. Not JWT.

## Findings

### [NOT VULNERABLE] Unverified decode of the `aal` claim in the proxy MFA gate
- **File**: `src/proxy.ts` (lines 15-24 `tokenAal`, 159, 193-198)
- **Endpoint / function**: `proxy()`, which gates all pages and `/api/*` when the user has a verified TOTP factor.
- **Reason**:
  - `tokenAal()` base64url-decodes the access-token payload with no signature check, but only after `supabase.auth.getUser()` has accepted that same cookie session. The call is a server-side check, so a forged or expired token gives `user = null` and the request is sent to `/login` or gets a 401 first.
  - `getSession()` on line 196 reads the same cookie storage (including any refreshed token that `getUser()` just wrote), so the decoded token is the one that was verified.
  - The function is fail-closed: a token that cannot be decoded, or that has no `aal`, counts as "not aal2".
  - The gate is defense-in-depth for the UI only. The real MFA enforcement is the restrictive RLS policy `public.mfa_satisfied()` (`supabase/migrations/0013_account_security.sql:45-59`). It reads `auth.jwt() ->> 'aal'` from the JWT that PostgREST verified. A forged `aal: aal2` payload therefore cannot unlock any data.
  - `alg` / `kid` / `jwk` / `jku` are never read by app code, so header-injection and algorithm-confusion classes do not apply.
  - `exp`/`iss`/`aud` are validated by Supabase. Revocation uses Supabase's short-lived access token with rotating refresh tokens; logout calls `supabase.auth.signOut()` (`src/components/layout/sidebar/useSidebarData.ts:204`), and Settings offers sign-out of other sessions (`AccountSettings.tsx:351`).
