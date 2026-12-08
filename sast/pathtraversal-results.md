# Path Traversal Analysis Results: FinTrack OS

## Executive Summary
- Sinks analyzed: 4
- Vulnerable: 0
- Likely Vulnerable: 0
- Not Vulnerable: 4
- Needs Manual Review: 0

The Next.js server tier never touches the filesystem: there are no `fs`, `path`, `sendFile` or `process.cwd` calls in `src/proxy.ts`, `src/app/api/**`, `src/app/auth/callback/route.ts` or `src/lib/server/**`. The only path-like sinks are Supabase Storage object keys, which the browser builds, plus one build script.

## Findings

### [NOT VULNERABLE] Receipt object key `${userId}/${txId}-${rand}.${ext}`
- **File**: `src/lib/receipts.ts` (lines 37-39, 75-98)
- **Endpoint / function**: `uploadReceipt`, `receiptUrl`, `deleteReceiptFile` (client → Supabase Storage bucket `receipts`)
- **Reason**:
  - `userId` comes from the live session.
  - `txId` is a client record id; `rand` is a UUID slice; `ext` comes from a fixed MIME map.
  - All Storage calls run under the caller's own JWT. Storage RLS (`0019_receipts.sql` l.31-55) requires `bucket_id = 'receipts'` and `(storage.foldername(name))[1] = auth.uid()`, plus MFA, for select, insert, update and delete.

  `receipt.path` is stored on transaction rows, so a workspace editor can tamper with it, but signing a URL for it still runs through the viewer's own RLS. At worst that yields a broken link to an object the viewer cannot read. Storage keys are flat object names, not filesystem paths.

### [NOT VULNERABLE] Statement document object key `${userId}/${docId}.${ext}`
- **File**: `src/lib/account-documents.ts` (lines 113-115, 240-320)
- **Endpoint / function**: `uploadDocument`, `documentUrl`, `verifyDocument`, `deleteDocument`, `removeAllDocuments` (bucket `statements`)
- **Reason**:
  - `docId = crypto.randomUUID()` and `ext` comes from a fixed MIME map.
  - `doc.path` is read from `account_documents`, which is owner-only plus MFA.
  - Storage RLS (`0032_account_documents.sql` l.104-125) pins the first folder segment to `auth.uid()` and has no UPDATE policy.
  - `file.name` is used only as metadata and as the download filename, never as a key.

### [NOT VULNERABLE] XLSX unzip (`fflate.unzipSync`)
- **File**: `src/lib/utils/xlsx.ts` (line 81)
- **Endpoint / function**: client-side XLSX statement parsing
- **Reason**: The archive is extracted in memory in the browser. Entry names are only map keys and are never written to any filesystem, so ZipSlip cannot occur.

### [NOT VULNERABLE] Build script `scripts/copy-ocr-assets.mjs`
- **File**: `scripts/copy-ocr-assets.mjs` (lines 1-22)
- **Endpoint / function**: dev/build-time asset copy
- **Reason**: Every path comes from `require.resolve` of fixed package names, `process.cwd()` and hardcoded filenames, plus a regex-filtered `readdirSync` of a package directory. There is no user input and the script is not reachable at runtime.
