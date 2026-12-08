# Business Logic Analysis Results: FinTrack OS

Scan date: 2026-12-08. Method: threat model from `sast/architecture.md`, code review of the
migrations, `src/lib/sync/engine.ts`, `src/lib/sharing.ts`, `src/lib/activity-undo.ts`, and
**dynamic confirmation on a throwaway local Postgres 16** built with the repo's own
`supabase/fresh-install` stub + `supabase_schema.sql` + all `supabase/migrations/0*.sql` (same
order as `sync-rules.sh`). No application code or production system was touched.

## Executive Summary
- Scenarios analyzed: 10
- Exploitable: 1
- Likely Exploitable: 0
- Not Exploitable: 9
- Needs Manual Review: 0

## Findings

### [EXPLOITABLE] Editor can permanently freeze shared rows by poisoning the `updatedAt` stamp (survives revocation; owner cannot edit, delete or restore them)
- **Category**: Workflow / state integrity (sync conflict rule trusts a client-controlled value), cross-user effect in workspace sharing
- **File**: `supabase/migrations/0016_sync_integrity.sql` (lines 64-90, `keep_newer_row`); `src/lib/sync/engine.ts` (lines 162-171 `stampAfter`, 970-978 `isLocalNewer`); `supabase/migrations/0035_restore_stamps_updated_at.sql` (`_restore_tombstone`)
- **Endpoint**: `PATCH/POST /rest/v1/<shared table>` (PostgREST, as an editor of a shared workspace)
- **Business Rule Violated**: An editor's write power ends when the owner removes them, and the owner can always fix or delete data in their own workspace ("the later edit wins").
- **Issue**: `keep_newer_row` drops any UPDATE whose `"updatedAt"` is lower than the stored one (`return old`, no error). `"updatedAt"` is free client text (`text` in the schema; no format or range check). An editor writes a value that sorts above every real timestamp, e.g. `'zzzz'` (or `'infinity'` on a `timestamptz` column). After that:
  - The owner's client stamps the next write with `stampAfter(prev, now)`. `Date.parse('zzzz')` is `NaN`, so it falls back to `now` (`'2026-…'`), which is lower than `'zzzz'`. The server silently ignores the write. The push looks successful, so the outbox entry is removed. The next pull overwrites the local edit, because `isLocalNewer` also gets `NaN`.
  - Soft deletes are UPDATEs, so they are ignored too.
  - `restore_user_backup` cannot repair it either. Step 1 (`_restore_tombstone`) is an UPDATE with `updatedAt = now`, so it is ignored. The row is then not tombstoned "in this transaction", so step 2's same-transaction bypass does not apply, and the backup copy is ignored as well.
  - Removing the editor changes nothing: the poisoned value stays.
- **Impact**: A malicious or ex-family editor can, before being removed, set arbitrary amounts or balances on the owner's shared accounts, transactions, budgets, debts or rules and make them permanent and invisible to the owner's corrections. Every later edit "saves" and then silently reverts. This corrupts the owner's balances and net worth with no in-app recovery: no edit, no delete, no backup restore. The only fix is a hard `DELETE` through the raw API or SQL. A viewer or non-member cannot do this; it was confirmed to need editor rights.
- **Proof** (executed on the local test DB):
  ```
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

### [NOT EXPLOITABLE] Non-member plants rows into a shared workspace (knows `workspaceId`)
- **Category**: Cross-user data injection
- **File**: `supabase/migrations/0021_workspace_sharing.sql` (`set_workspace_owner`, policies)
- **Business Rule**: Only members can add data to a shared workspace.
- **Protection**: The BEFORE trigger rewrites `user_id` to the workspace owner, then the RLS `WITH CHECK` fails (`user_id = me OR workspaceId IN my_workspace_ids()`). Verified: the INSERT fails with 42501. Rows planted *before* the first share are deleted by `create_workspace_invite`'s cleanup. The cleanup covers every table that has `set_workspace_owner`, plus `transaction_history` and `activity_log`.

### [NOT EXPLOITABLE] Editor moves the owner's row out of the shared workspace (into the editor's own or an unshared workspace), including through `restore_user_backup`
- **Category**: Ownership transfer / workflow bypass
- **File**: `0026_workspace_move_guard.sql`, `0021` policies, `0035` restore
- **Business Rule**: A row in a shared workspace stays owned by the workspace owner.
- **Protection**: `workspace_move_guard` blocks moves that change `user_id`. A move to an unshared workspace keeps the owner's `user_id`, so the editor's `WITH CHECK` fails. Verified through the restore RPC: the whole restore aborts with an RLS error.

### [NOT EXPLOITABLE] Viewer writes through a direct REST upsert or through `restore_user_backup`
- **Category**: Role / entitlement bypass
- **File**: `0028_workspace_viewer_role.sql`
- **Business Rule**: Viewers are read-only.
- **Protection**: RESTRICTIVE `_viewer_no_insert/_update/_delete` policies exist on all 14 tables with `set_workspace_owner`. The DB check found that only `statement_drafts` and `account_documents` lack them, and both are owner-only. Verified: a viewer restore fails on `transactions_viewer_no_insert`.

### [NOT EXPLOITABLE] Invite token reuse / race / expiry
- **Category**: Single-use token abuse, race condition
- **File**: `0028` `accept_workspace_invite`
- **Business Rule**: An invite is single-use, expires after 7 days, and grants the role the owner chose.
- **Protection**: The invite row is locked with `SELECT … FOR UPDATE`, and `accepted_at` and `expires_at` are checked server-side. Verified: a second accept gives "davet geçersiz". The token has about 244 bits of entropy and only its hash is stored. The role comes from the invite row (CHECK `editor|viewer`), not from the caller.

### [NOT EXPLOITABLE] Editor or viewer creates invites, or escalates themselves to editor/owner
- **Category**: Privilege escalation through workflow
- **File**: `0021`/`0028`/`0030` `create_workspace_invite`, `workspace_invites_insert` policy, `set_workspace_member_role`
- **Protection**: Invite creation needs `workspaces.user_id = auth.uid()` (invoker RLS) or `workspace_owner(ws) = auth.uid()` for a direct insert. Role change is owner-only, cannot target the owner, and only allows `editor|viewer`. The unique `workspace_members_one_owner` index blocks a second owner.

### [NOT EXPLOITABLE] Shared price cache poisoning via `put_price_snapshot`
- **Category**: Cross-user data integrity
- **File**: `0036_price_snapshots.sql`
- **Business Rule**: One user's price data must not affect other users.
- **Protection**: `price_snapshots` is **per user**: PK is `user_id`, RLS is `user_id = auth.uid()`, and both RPCs filter on `auth.uid()`. It is not shared across users. The architecture note calling it a "cross-user write surface" is inaccurate. Bad values only affect the caller's own devices.

### [NOT EXPLOITABLE] Restore RPC used against another user or the shared workspace
- **Category**: Workflow bypass / cross-user effect
- **File**: `0035_restore_stamps_updated_at.sql`
- **Protection**: `target_user_id` must equal `auth.uid()`. `_restore_tombstone` re-checks `uid = auth.uid()` and has a fixed table allowlist. The function is security invoker, so every write passes RLS, the viewer policies and the move guard. An editor's step 1 only tombstones the editor's own rows. The `keep_newer_row` same-transaction bypass cannot be reached from a single PostgREST write.

### [NOT EXPLOITABLE] Sync cursor / `synced_at` manipulation to hide changes from other devices
- **Category**: Sync engine trust
- **File**: `0037_sync_cursor.sql`, `engine.ts` `reconcilingPull`
- **Protection**: The `zz_stamp_synced_at` trigger always overwrites `synced_at` with the server's `clock_timestamp()`, and the client strips it on push. A hard delete by an editor is caught by the daily full pull, which re-queues local rows missing from the cloud. Deletion by absence is never applied.

### [NOT EXPLOITABLE] Forged `activity_log` entry → owner's "Geri al" writes attacker-chosen values
- **Category**: Workflow abuse
- **File**: `src/lib/activity-undo.ts`, `0030_activity_log.sql`
- **Protection / reasoning**: Editors can insert activity rows into the shared workspace. However, undo only patches rows that already exist in the owner's local DB, and through the owner's normal write path (read-only lock, RLS, move guard). For shared rows this gives the editor nothing beyond their existing write access. To reach the owner's private rows, the editor would need unknown random UUIDs, plus the owner choosing to undo the forged entry. No concrete escalation was found.
