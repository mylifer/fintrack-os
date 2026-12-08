# IDOR Analysis Results: FinTrack OS

Scan date: 2026-12-08. Static, read-only review of `supabase/migrations/0001–0038`, `supabase_schema.sql`
and the client call sites (`src/lib/sharing.ts`, `account.ts`, `account-documents.ts`, `receipts.ts`,
`price-snapshot.ts`, `backup-sync.ts`, `src/lib/sync/engine.ts`). Nothing was run against production.

Method note: the skill's recon → batched verify → merge flow was run in a single agent (no sub-agent
tool was available). The candidate list below is the recon output; each candidate was verified by tracing the
RLS policies, triggers and security-definer bodies as they stand after the latest migration that redefines
them.

## Executive Summary
- Candidates analyzed: 12
- Vulnerable: 0
- Likely Vulnerable: 0
- Not Vulnerable: 12
- Needs Manual Review: 0 (two residual notes at the end, not findings)

**Verdict: no exploitable IDOR found.** Tenant isolation rests entirely on RLS + triggers. The ownership model
(`set_workspace_owner` rewrites `user_id` to the workspace owner, then the WITH CHECK runs on the rewritten row;
`workspace_move_guard` blocks ownership transfer on a workspace move; RESTRICTIVE viewer and MFA policies)
holds for every user-supplied identifier path that was traced.

## Findings

### [NOT VULNERABLE] Workspace data tables — cross-tenant read/write via `id` / `workspaceId` / `user_id`
- **File**: `supabase/migrations/0021_workspace_sharing.sql` (§3–4), `0025_transaction_rules.sql`, `0029`, `0030`, `0026_workspace_move_guard.sql`
- **Endpoint**: PostgREST `GET/POST/PATCH/DELETE /rest/v1/{accounts,transactions,…,transaction_rules,transaction_history,activity_log}`
- **Protection**: The SELECT/INSERT/UPDATE/DELETE policies are `user_id = auth.uid() OR "workspaceId" IN my_workspace_ids()`. Traced attacks:
  - Forging `user_id` gives no access, because the policy compares it to `auth.uid()`.
  - INSERT or UPDATE into a shared workspace where the attacker is not a member fails. The BEFORE trigger rewrites `user_id` to the owner, so WITH CHECK fails.
  - Moving an own row into someone else's workspace fails for the same reason, and the move guard also raises 42501.
  - An upsert on a victim's `id` fails: ON CONFLICT DO UPDATE needs UPDATE USING on the existing row, which returns 42501.
  - An editor who moves a shared row out to `null` or to their own workspace fails: `user_id` stays the owner's, so WITH CHECK fails.
  - Rows planted in a victim's *unshared* workspace stay invisible to the victim, because their `user_id` is not the victim's and the workspace is not in the victim's `my_workspace_ids`. They are deleted on first share by `create_workspace_invite` (latest body: 0030).

### [NOT VULNERABLE] Viewer role write bypass
- **File**: `supabase/migrations/0028_workspace_viewer_role.sql` (§3)
- **Endpoint**: PostgREST writes on all tables carrying `set_workspace_owner`
- **Protection**: RESTRICTIVE `_viewer_no_insert/_update/_delete` policies check `coalesce("workspaceId" NOT IN my_readonly_workspace_ids(), true)`, on both USING and WITH CHECK for UPDATE. This blocks insert, edit, delete and move into or out of a read-only workspace. An event trigger adds the policies to new tables, so `transaction_history` and `activity_log` are covered.

### [NOT VULNERABLE] `accept_workspace_invite(p_token)` (security definer)
- **File**: `supabase/migrations/0028_workspace_viewer_role.sql` (§4)
- **Endpoint**: `POST /rest/v1/rpc/accept_workspace_invite`
- **Protection**: The lookup uses the sha256 of a 64-hex random bearer token. The function rejects tokens that are expired, already accepted, or for the caller's own workspace. It locks the row with `FOR UPDATE`, and the role always comes from the invite row, not from the caller. It cannot demote an owner (`where role <> 'owner'`). The workspace cannot be chosen by the caller.

### [NOT VULNERABLE] `set_workspace_member_role(p_workspace, p_user, p_role)` (security definer)
- **File**: `supabase/migrations/0028_workspace_viewer_role.sql` (§5)
- **Endpoint**: `POST /rest/v1/rpc/set_workspace_member_role`
- **Protection**: The function requires `workspace_owner(p_workspace) = auth.uid()` and MFA. The update is scoped to `workspace_id = p_workspace AND role <> 'owner'`, and the role is limited to `editor` or `viewer`. A non-owner, or an owner targeting another workspace, gets 42501.

### [NOT VULNERABLE] `create_workspace_invite(p_workspace[, p_role])` + direct `workspace_invites` / `workspace_members` writes
- **File**: `0030_activity_log.sql` (latest body), `0021_workspace_sharing.sql` (§5 policies)
- **Endpoint**: `POST /rest/v1/rpc/create_workspace_invite`, `POST /rest/v1/workspace_invites`, `POST /rest/v1/workspace_members`
- **Protection**:
  - The RPC is security invoker and reads the workspace with `user_id = uid`.
  - The `workspace_invites` insert policy requires `workspace_owner(workspace_id) = auth.uid()`.
  - Direct inserts into `workspace_members` are limited to `role='owner' AND user_id=auth.uid()`, for a workspace the caller owns that is not deleted and not the default. With the unique-owner index, a member cannot be added any other way.
  - Members can delete only their own non-owner row. The owner can remove non-owners.
  - Invites can be read and deleted only by `created_by`. There is no UPDATE grant on either table.

### [NOT VULNERABLE] `workspaces` table
- **File**: `supabase/migrations/0021_workspace_sharing.sql` (§4)
- **Endpoint**: PostgREST `/rest/v1/workspaces`
- **Protection**: Members can read the workspace row. Insert, update and delete require `user_id = auth.uid()`. `id` is a global PK, so an attacker cannot create a second row with the victim's workspace id and use it to claim ownership.

### [NOT VULNERABLE] `put_price_snapshot` / `get_price_snapshot`
- **File**: `supabase/migrations/0036_price_snapshots.sql`
- **Endpoint**: `POST /rest/v1/rpc/{put,get}_price_snapshot`
- **Protection**: Contrary to the recon assumption, this is **not** a shared cross-user cache. The table is keyed by `user_id` (PK, default `auth.uid()`). Both functions are security invoker and hard-code `user_id = auth.uid()`, and the table policy (FORCE RLS) is `user_id = auth.uid()`. A user can only overwrite their own snapshot.

### [NOT VULNERABLE] `_restore_tombstone(tbl, uid, ts, ts_iso)` called directly
- **File**: `supabase/migrations/0035_restore_stamps_updated_at.sql`
- **Endpoint**: `POST /rest/v1/rpc/_restore_tombstone`
- **Protection**: It is security invoker. It raises 42501 unless `uid = auth.uid()`, and `tbl` must be on a 9-table allow-list. The UPDATE also runs under the caller's RLS. Calling it directly only lets a user soft-delete their own rows.

### [NOT VULNERABLE] `restore_user_backup(payload, target_user_id)`
- **File**: `supabase/migrations/0035_restore_stamps_updated_at.sql`
- **Endpoint**: `POST /rest/v1/rpc/restore_user_backup`
- **Protection**: It is security invoker and checks `target_user_id = auth.uid()`. Upserts force `user_id` to the caller. If a payload `id` collides with another tenant's row, the ON CONFLICT DO UPDATE needs UPDATE USING on that row, so it is denied. On rows in a shared workspace, the triggers and viewer policies apply as for normal writes. An editor gains nothing beyond normal editor rights.

### [NOT VULNERABLE] `delete_my_account()` (security definer, BYPASSRLS owner)
- **File**: `supabase/migrations/0013_account_security.sql`
- **Endpoint**: `POST /rest/v1/rpc/delete_my_account`
- **Protection**: It takes no parameters, and every delete is `where user_id = auth.uid()`; it also requires MFA. Rows an editor added to someone else's shared workspace carry the owner's `user_id`, so another person's data is never deleted.

### [NOT VULNERABLE] Storage buckets `receipts` / `statements` (folder policies)
- **File**: `supabase/migrations/0019_receipts.sql`, `0032_account_documents.sql`
- **Endpoint**: Storage API `/storage/v1/object/{receipts,statements}/<path>`, `createSignedUrl`, `download`, `remove`
- **Protection**: Every permissive policy is bound to its own `bucket_id` and to `(storage.foldername(name))[1] = auth.uid()::text`. There is a RESTRICTIVE MFA policy per bucket, and `statements` has no UPDATE policy. No other `storage.objects` policy exists in the repo. Object keys are flat, so `..` segments are not resolved. A path stored in a row the attacker controls (`account_documents.path`, `transactions.receipt.path`) still goes through these policies, so pointing it at another user's folder gets nothing.

### [NOT VULNERABLE] Owner-only tables: `account_documents`, `statement_drafts`, `user_backups`, `error_logs`
- **File**: `0032`, `0024` + `0034`, `0005`, `0020` + `0027`
- **Endpoint**: PostgREST on each table
- **Protection**: Every operation is limited to `user_id = auth.uid()`, plus MFA where applicable. `statement_drafts` has the PK `(user_id, id)`. `error_logs` allows insert and select only. `prune_*` definer functions are trigger-only (EXECUTE revoked from authenticated) and scoped to the caller or to age. The `workspaceId` column on `account_documents` / `statement_drafts` grants no access.

## Residual notes (not findings)
- **Live-DB drift.** The guarantees above assume the production DB matches the migrations. Migration 0021 drops only the policy names it knows. Any extra permissive policy created by hand in Studio would be OR'ed in and could widen access. Recommended check: `select tablename, policyname, permissive, qual from pg_policies where schemaname in ('public','storage');` and confirm there are no unexpected permissive policies.
- **Pre-share planting race (theoretical).** Before a workspace is first shared, anyone can insert rows that carry its `workspaceId`. Cleanup happens inside `create_workspace_invite`. An insert that runs at the same moment and commits after the cleanup snapshot could survive. Exploiting this needs the victim's random `crypto.randomUUID()` workspace id, which non-members cannot see, so it is not a practical IDOR.
