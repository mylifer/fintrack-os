# Security Assessment Final Report

**Project**: FinTrack OS (personal/family finance PWA — Next.js 16 thin server tier, Supabase Postgres/Auth/Storage with RLS, offline-first IndexedDB client)
**Generated**: 2026-12-08
**Scans completed**: IDOR, SQLi, SSRF, XSS, RCE, XXE, File Upload, Path Traversal, SSTI, JWT, Missing Auth, Business Logic, GraphQL injection, Hardcoded Secrets

---

## Executive Summary

| Severity | Count |
|----------|-------|
| Critical | 0 |
| High     | 0 |
| Medium   | 1 |
| Low      | 0 |
| **Total confirmed findings** | **1** |

Scans with no confirmed vulnerabilities: IDOR, SQLi, SSRF, XSS, RCE, XXE, File Upload, Path Traversal, SSTI, JWT, Missing Auth, GraphQL injection (no GraphQL in use), Hardcoded Secrets
Findings requiring manual review: 0 (see individual result files for details)

Overall picture: tenant isolation (RLS + `set_workspace_owner` / `workspace_move_guard` triggers + restrictive viewer and MFA policies), the security-definer RPCs, Storage folder policies and the server-side fetch routes all held up under review. The one confirmed issue is a data-integrity flaw in the sync conflict rule that a workspace **editor** (a semi-trusted, invited peer) can abuse. Two verified out-of-scope observations (an open redirect and a receipt-path integrity note) are listed in the last appendix; they are not counted above.

---

## Vulnerability Index

| # | Title | Type | Severity | Endpoint / File |
|---|-------|------|----------|----------------|
| 1 | Editor can permanently freeze shared rows by poisoning the `updatedAt` stamp (survives revocation; owner cannot edit, delete or restore them) | Business Logic | Medium | `PATCH/POST /rest/v1/<shared table>`; `supabase/migrations/0016_sync_integrity.sql` (`keep_newer_row`) |

---

## Findings

### Medium

#### Editor can permanently freeze shared rows by poisoning the `updatedAt` stamp (survives revocation; owner cannot edit, delete or restore them) — Business Logic

- **Source scan**: `sast/businesslogic-results.md`
- **Classification**: Vulnerable (reported as `[EXPLOITABLE]`, dynamically confirmed on a local Postgres built from the repo's migrations)
- **Endpoint / File**: `PATCH/POST /rest/v1/<shared table>` (PostgREST, as an editor of a shared workspace); `supabase/migrations/0016_sync_integrity.sql` (lines 64-90, `keep_newer_row`); `src/lib/sync/engine.ts` (lines 162-171 `stampAfter`, 970-978 `isLocalNewer`); `supabase/migrations/0035_restore_stamps_updated_at.sql` (`_restore_tombstone`)
- **Category**: Workflow / state integrity (sync conflict rule trusts a client-controlled value), cross-user effect in workspace sharing
- **Business Rule Violated**: An editor's write power ends when the owner removes them, and the owner can always fix or delete data in their own workspace ("the later edit wins").
- **Severity rationale**: Baseline for business-logic flaws is Medium. Integrity impact is serious for a finance app — an attacker can plant arbitrary amounts/balances in the owner's shared accounts, transactions, budgets and debts that cannot be corrected, deleted or restored in-app, and the effect persists after the editor is removed. It stays at Medium rather than High because it requires an accepted editor invite (a semi-trusted family/peer member chosen by the owner), it has **no confidentiality impact** (no data the editor could not already read is exposed), and it is limited to the shared workspace.
- **Issue**: `keep_newer_row` drops any UPDATE whose `"updatedAt"` is lower than the stored one (`return old`, no error). `"updatedAt"` is free client text (`text` in the schema; no format or range check). An editor writes a value that sorts above every real timestamp, e.g. `'zzzz'` (or `'infinity'` on a `timestamptz` column). After that:
  - The owner's client stamps the next write with `stampAfter(prev, now)`. `Date.parse('zzzz')` is `NaN`, so it falls back to `now` (`'2026-…'`), which is lower than `'zzzz'`. The server silently ignores the write. The push looks successful, so the outbox entry is removed. The next pull overwrites the local edit, because `isLocalNewer` also gets `NaN`.
  - Soft deletes are UPDATEs, so they are ignored too.
  - `restore_user_backup` cannot repair it either. Step 1 (`_restore_tombstone`) is an UPDATE with `updatedAt = now`, so it is ignored. The row is then not tombstoned "in this transaction", so step 2's same-transaction bypass does not apply, and the backup copy is ignored as well.
  - Removing the editor changes nothing: the poisoned value stays.
- **Impact**: A malicious or ex-family editor can, before being removed, set arbitrary amounts or balances on the owner's shared accounts, transactions, budgets, debts or rules and make them permanent and invisible to the owner's corrections. Every later edit "saves" and then silently reverts. This corrupts the owner's balances and net worth with no in-app recovery: no edit, no delete, no backup restore. The only fix is a hard `DELETE` through the raw API or SQL. A viewer or non-member cannot do this; it was confirmed to need editor rights.
- **Proof**:
  ```
  -- executed on the local test DB
  -- A owns shared "wsA-aile"; B accepts an editor invite
  B: update accounts     set "updatedAt"='zzzz' where id='acc1';
  B: update transactions set amount=999999, "updatedAt"='zzzz' where id='t1';
  A: delete from workspace_members where user_id=B;              -- B removed
  A: upsert t1 amount=100, "updatedAt"='2026-12-08T10:00:00.000Z' -- client-style push
  A: update accounts set deleted_at=now(), "updatedAt"='2026-12-08T10:00:00.000Z' where id='acc1'
  A: restore_user_backup('{"transactions":[{…"id":"t1","amount":100,…}]}', A)
  => transactions t1: amount 999999, updatedAt 'zzzz' (unchanged after all three)
  => accounts acc1:   updatedAt 'zzzz', deleted_at NULL  (soft delete ignored)
  ```
- **Remediation**:
  - In `keep_newer_row`, do not trust an `"updatedAt"` the server cannot parse or that is in the future. Reject or clamp values that are not valid ISO-8601 or are later than `now() + a few minutes`. Better, add a CHECK or trigger on every synced table that normalises `"updatedAt"` to `least(new."updatedAt"::timestamptz, now() + interval '5 min')`.
  - Make the restore bypass not depend on the existing stamp, for example a session flag set by `restore_user_backup`.
  - Add a tara → önizleme → onar repair under Ayarlar → Veri Yönetimi that finds rows with an unparseable or future `updatedAt` and restamps them. The repair needs a server path, because normal writes are ignored.
  - Client: in `stampAfter`, treat an unparseable or future `prev` as an anomaly to report, not something to silently fall back from.
- **Dynamic Test**:
  ```
  1. Account A creates a non-default workspace, adds a transaction, creates an editor invite.
  2. Account B accepts the invite (/davet/<token>), then with B's session:
     PATCH /rest/v1/transactions?id=eq.<txId>
       apikey: <anon>, Authorization: Bearer <B access token>, Content-Type: application/json
       {"amount": 999999, "updatedAt": "zzzz"}
  3. A removes B (Ayarlar → Paylaşım). In A's app, edit the transaction amount and save,
     then delete it, then restore a backup that contains it.
  4. Reload: the amount is still 999999 and the row is still alive => confirmed.
  ```

---

## Appendix: Scan Coverage

| Scan | Result File | Status |
|------|-------------|--------|
| IDOR | `sast/idor-results.md` | Completed (12 candidates, 0 vulnerable) |
| SQLi | `sast/sqli-results.md` | Completed (9 sites, 0 vulnerable) |
| SSRF | `sast/ssrf-results.md` | Completed (10 call sites, 0 vulnerable) |
| XSS | `sast/xss-results.md` | Completed (9 sinks, 0 vulnerable) |
| RCE | `sast/rce-results.md` | Completed (no sinks found) |
| XXE | `sast/xxe-results.md` | Completed (no XML parser in use) |
| File Upload | `sast/fileupload-results.md` | Completed (6 sites, 0 vulnerable) |
| Path Traversal | `sast/pathtraversal-results.md` | Completed (4 sinks, 0 vulnerable) |
| SSTI | `sast/ssti-results.md` | Completed (no template engine) |
| JWT | `sast/jwt-results.md` | Completed (1 site, 0 vulnerable) |
| Missing Auth | `sast/missingauth-results.md` | Completed (22 endpoints/functions, 0 vulnerable) |
| Business Logic | `sast/businesslogic-results.md` | Completed (10 scenarios, 1 exploitable) |
| GraphQL injection | `sast/graphql-results.md` | Completed (no GraphQL in use; phases 2-3 skipped) |
| Hardcoded Secrets | `sast/hardcodedsecrets-results.md` | Completed (no real credentials in code or git history) |

---

## Appendix: Out-of-scope observations (verified, not counted above)

These were recorded by detectors as outside their own vulnerability class, so they carry no `[VULNERABLE]` label and are not included in the counts. They are listed so they are not lost.

1. **Open redirect + login CSRF in `/auth/callback` via tab/newline in `next`** (from `sast/missingauth-results.md`; suggested severity: Medium)
   - **File**: `src/app/auth/callback/route.ts` (`safeNext`, lines 20-23 and the `NextResponse.redirect(new URL(...))` call)
   - **Issue**: `safeNext` rejects `//` and `/\` but not `/<TAB>/` or `/<LF>/`. The WHATWG URL parser strips tab/newline, so `new URL("/\t/evil.com", base)` becomes `https://evil.com/` (reproduced with Node). The code / `token_hash` must verify, but an attacker can use a valid `token_hash` for their own account, so the victim is logged into the attacker's account (login CSRF) and then sent off-site (phishing vector).
   - **Example**: `/auth/callback?token_hash=<ATTACKER_HASH>&type=magiclink&next=/%09/evil.com`
   - **Fix**: after building the URL, accept it only if `url.origin === request.nextUrl.origin`, or reject any `next` containing control characters / not matching `^/[A-Za-z0-9]`.

2. **Receipt `path` trusted from synced transaction rows** (from `sast/fileupload-results.md`; suggested severity: Low)
   - **File**: `src/components/transactions/ReceiptField.tsx` (lines 34, 65) → `deleteReceiptFile(receipt.path)`
   - **Issue**: On shared workspace transactions an editor can write `transactions.receipt.path`, pointing it at another of the owner's receipts. If the owner later removes or replaces the receipt on that transaction, the owner's own session deletes the other file. Storage RLS still limits deletion to the owner's own `receipts/<uid>/` folder.
   - **Fix**: only delete a path that starts with `<current uid>/<tx.id>-`.

3. **Residual notes (not findings)** from `sast/idor-results.md`: verify the production DB has no hand-made permissive policies beyond the migrations (`select tablename, policyname, permissive, qual from pg_policies where schemaname in ('public','storage');`); theoretical pre-share planting race in `create_workspace_invite` (requires the victim's unguessable workspace UUID). From `sast/xss-results.md`: the unused shadcn `ChartStyle` `<style dangerouslySetInnerHTML>` would become an XSS sink if ever fed user-controlled config keys/colors.

---

## Remediation status (2026-12-08, same day)

| Finding | Fix | Verified |
|---|---|---|
| Medium — editor can freeze shared rows via fake `updatedAt` | `supabase/migrations/0039_sane_updated_at.sql`: `aa_sanitize_updated_at` (BEFORE INSERT/UPDATE, runs before `keep_newer_row`) clamps malformed / infinite / >10 min future stamps to server time; `keep_newer_row` ignores an already-poisoned stored stamp. Production scanned first: no poisoned rows, no repair needed. | `supabase/fresh-install/sync-rules.sql` block "0039" (fresh Postgres 16, 30/30 checks) |
| Appendix — open redirect in `/auth/callback` | `src/lib/safe-next.ts`: rejects control characters/backslash, resolves the URL and requires same origin | `src/lib/safe-next.test.ts`; e2e request with `/\t/evil` lands on `/login` |
| Appendix — receipt path trusted from shared rows | `deleteReceiptFile(path, txId)` deletes only `<current uid>/<txId>-…` (`isOwnReceiptPath`) | `src/lib/receipts.test.ts` |
| Side notes (XXE scan) — XLSX numeric reference > 0x10FFFF throws; unbounded unzip | `src/lib/utils/xlsx.ts`: code point range check; unzip only `xl/*.xml|.rels` with a 100 MB total cap | `src/lib/utils/bank-import.test.ts` |
