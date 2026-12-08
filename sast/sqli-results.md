# SQLi Analysis Results: FinTrack OS

## Executive Summary
- Construction sites analyzed: 9
- Vulnerable: 0
- Likely Vulnerable: 0
- Not Vulnerable: 9
- Needs Manual Review: 0

No SQL injection found. The Next.js server tier builds no SQL. All dynamic SQL is plpgsql `execute format(...)` in `supabase/migrations/*.sql`. In every case:
- identifiers go through `%I` (or `quote_ident`);
- values are bound with `USING $n`;
- identifier sources are hardcoded arrays, an explicit allowlist, trigger metadata or the system catalog.

The client's PostgREST filter strings (`.or(...)`) are not SQL; PostgREST parses them and binds the values.

## Findings

### [NOT VULNERABLE] `_restore_tombstone(tbl text, ...)`, callable directly by `authenticated`
- **File**: `supabase/migrations/0035_restore_stamps_updated_at.sql` (lines 13-42)
- **Endpoint / function**: RPC `public._restore_tombstone(text, uuid, timestamptz, text)`
- **Reason**: `tbl` is attacker-controlled when the RPC is called directly, but:
  - it is checked against a hardcoded 9-table allowlist before use (`if tbl not in ('workspaces', ..., 'investment_transactions') then raise`);
  - it is also interpolated with `%I`;
  - `ts`, `ts_iso` and `uid` are bound with `USING`.

  The function is `security invoker` and requires `uid = auth.uid()`, so RLS still applies. There is no injection vector. Calling it directly only soft-deletes the caller's own rows, which is an authorization/business-logic question, not SQLi.

### [NOT VULNERABLE] `restore_user_backup` dynamic INSERT ... ON CONFLICT
- **File**: `supabase/migrations/0035_restore_stamps_updated_at.sql` (lines 136-188); the same pattern is in `0009_restore_user_backup_all_columns.sql` (lines 176-230)
- **Endpoint / function**: RPC `public.restore_user_backup(payload jsonb, target_user_id uuid)`
- **Reason**:
  - `tbl` and `key` come from the hardcoded `spec` array in the function body; `key` is quoted with `%L`.
  - Column lists are built from `information_schema.columns` with `quote_ident` / `%I`.
  - The user payload is bound as `$2` and read through `jsonb_populate_recordset`, so it is data and never SQL text.
  - `target_user_id` is bound as `$1`.

### [NOT VULNERABLE] `keep_newer_row` trigger `select xmin ... from %I.%I`
- **File**: `supabase/migrations/0016_sync_integrity.sql` (lines 63-66)
- **Endpoint / function**: trigger function `public.keep_newer_row()`
- **Reason**: The identifiers are `tg_table_schema` and `tg_table_name` (trigger metadata), quoted with `%I`. `old.id` is bound with `USING`.

### [NOT VULNERABLE] `create_workspace_invite` cleanup `delete from public.%I where "workspaceId" = $1 and user_id <> $2`
- **File**: `supabase/migrations/0028_workspace_viewer_role.sql` (lines 182-193); earlier versions are in `0021` (l.269), `0025` (l.153), `0029` (l.184) and `0030` (l.150)
- **Endpoint / function**: RPC `public.create_workspace_invite(p_workspace, p_role)` (security definer)
- **Reason**: `t` is read from `pg_trigger` / `pg_class` (tables that carry the `set_workspace_owner` trigger) and quoted with `%I`. The user inputs `p_workspace` and `uid` are bound as `$1` and `$2`.

### [NOT VULNERABLE] `ensure_workspace_viewer_policies` CREATE POLICY with `%s` cond
- **File**: `supabase/migrations/0028_workspace_viewer_role.sql` (lines 74-114)
- **Endpoint / function**: `public.ensure_workspace_viewer_policies()` and the event trigger `workspace_viewer_policies_ddl()`. Neither can be executed by `authenticated` or `anon`.
- **Reason**:
  - `cond` is a `constant text` literal declared in the function.
  - `t` comes from the catalog and is quoted with `%I`.
  - Only DDL-privileged roles can fire the event trigger.

### [NOT VULNERABLE] `ensure_workspace_move_guards` CREATE TRIGGER
- **File**: `supabase/migrations/0026_workspace_move_guard.sql` (lines 60-90)
- **Endpoint / function**: `public.ensure_workspace_move_guards()` (revoked from `public`, `anon` and `authenticated`)
- **Reason**: `t` comes from `information_schema` and is quoted with `%I`. No user input reaches it.

### [NOT VULNERABLE] `rls_auto_enable` event trigger `format('... %s ...', cmd.object_identity)`
- **File**: `supabase/migrations/0010_rls_auto_enable.sql` (line 76)
- **Endpoint / function**: event trigger `public.rls_auto_enable()`
- **Reason**: `object_identity` is the already-quoted, fully qualified name that PostgreSQL generates from `pg_event_trigger_ddl_commands()`. Only roles that can create tables can influence it, and the code comments document why `%s` is used here.

### [NOT VULNERABLE] Migration-time DO blocks (policies, triggers, indexes, publication)
- **File**:
  - `0011_payment_tracking.sql` (l.84-111)
  - `0013_account_security.sql` (l.82-86)
  - `0015` (l.60)
  - `0016` (l.93-118)
  - `0021` (l.126-160, 212-216)
  - `0025` (l.78)
  - `0029` (l.93)
  - `0030` (l.81)
  - `0031_push_notifications.sql` (l.69-80, `%1$s` in the policy name)
  - `0036` (l.41)
  - `0037_sync_cursor.sql` (l.47-54)
- **Endpoint / function**: anonymous `do $$` blocks that run once during migration
- **Reason**: Table names come from hardcoded arrays and policy names come from `pg_policies`. No function is exposed and no runtime input exists.

### [NOT VULNERABLE] PostgREST `.or()` filter strings built in the client
- **File**: `src/lib/sync/engine.ts` (line 921); `src/lib/seed.ts` (line 523)
- **Endpoint / function**: `fetchAllRows` (sync pull); the reset/wipe in `seed.ts`
- **Reason**:
  - These are PostgREST filter expressions, not SQL. PostgREST parses them into parameterized queries.
  - The interpolated values are the session user id and workspace ids that come from the caller's own `workspace_members` rows.
  - The requests run under the caller's own JWT, so RLS bounds any malformed or crafted filter. A crafted workspace id could at most break or broaden the caller's own RLS-limited query.
