# File Upload Analysis Results: FinTrack OS

Scan date: 2026-12-08. Read-only static review (no app code changed, production not touched).
Phases were run directly by one agent: recon, verify, then merge.

## Executive Summary
- Upload sites analyzed: 6
- Vulnerable: 0
- Likely Vulnerable: 0
- Not Vulnerable: 6
- Needs Manual Review: 0

Why there is no execution risk: the app has no server-side upload handler. The Next.js tier
receives no files. Files go from the browser straight to Supabase Storage, in two **private**
buckets: `receipts` and `statements`. Supabase serves them from its own origin
(`*.supabase.co`), only through short-lived (120 s) signed URLs. Storage RLS limits every
operation to the uploader's own `<auth.uid()>/` folder and also requires MFA.
Nothing is stored in a web-executable location, and nothing is served from the app origin.
Every other "upload" is parsed only in the browser.

## Findings

### [NOT VULNERABLE] Receipt attachment upload (Storage bucket `receipts`)
- **File**: `src/lib/receipts.ts` (lines 25-88), UI `src/components/transactions/ReceiptField.tsx`; bucket and policies in `supabase/migrations/0019_receipts.sql`
- **Endpoint / function**: `uploadReceipt()` → `supabase.storage.from('receipts').upload(path, blob, { contentType, upsert: false })`
- **Reason**:
  - Client allowlist of JPEG, PNG, WebP and PDF.
  - The object key is built by the app: `<uid>/<txId>-<uuid8>.<ext>`. The extension comes from a fixed MIME→ext map, never from the user's filename.
  - The user filename is only metadata (`name`, max 120 characters), shown as React text.
  - Large images are re-encoded to JPEG on a canvas.
  - The server enforces: `allowed_mime_types` = jpeg/png/webp/pdf, a 5 MB limit, `public = false`, folder = `auth.uid()` RLS, and a restrictive MFA policy.
  - Someone calling the Storage API directly can skip the client checks. They still cannot store `text/html` or SVG, cannot write outside their own folder, and cannot get the file served from the app origin.
  - Object keys are flat (S3-style), so `..` in a key does not cross folders: the first folder segment must equal the uid.

### [NOT VULNERABLE] Account document / statement archive upload (Storage bucket `statements`)
- **File**: `src/lib/account-documents.ts` (lines 101-262); callers `src/components/accounts/AccountDocuments.tsx:218`, `src/components/statement-import/StatementImport.tsx:537`; bucket and policies in `supabase/migrations/0032_account_documents.sql`
- **Endpoint / function**: `archiveDocument()` → `storage.from('statements').upload(path, file, { contentType: type, upsert: false })`
- **Reason**:
  - The type comes from the lowercased extension, checked against an allowlist (pdf/png/jpg/jpeg/webp/csv/txt/xls/xlsx). Otherwise the browser MIME is used, checked against the same list.
  - The key is `<uid>/<crypto.randomUUID()>.<ext from fixed map>`, so it never contains the user's filename.
  - The server enforces: a MIME allowlist with no HTML, SVG or JS types; a 20 MB limit; a private bucket; owner-folder RLS; and MFA.
  - There is no UPDATE policy, so stored files cannot be overwritten.
  - The SHA-256 is recorded.
  - Downloads use a signed URL with `download: doc.name`, which Supabase encodes into Content-Disposition.
  - The `account_documents` table is owner-only with FORCE RLS.

### [NOT VULNERABLE] Account icon upload (data: URL synced in `accounts.icon`)
- **File**: `src/lib/icon-image.ts` (`prepareIconFile`), `src/components/accounts/AccountFormModal.tsx:134-140,456`; render in `src/components/accounts/AccountAvatar.tsx:45-68`
- **Endpoint / function**: `handleFileUpload` → `prepareIconFile`
- **Reason**:
  - The image is redrawn to a 256 px PNG. If decoding fails, the raw file becomes a `data:` URL; this can be any MIME, including SVG.
  - Nothing is stored as a file.
  - At render time, `isImageSrc` only accepts `data:image/`, `http(s)://` or `/`. The value is used only as an `<img>` source, through `LogoTile`, and scripts inside SVG loaded through `<img>` do not run.
  - A workspace editor who writes `accounts.icon` directly is limited by the same render filter.

### [NOT VULNERABLE] Statement import parsing (PDF / image / CSV / XLSX, client-only)
- **File**: `src/components/statement-import/StatementImport.tsx:570`, `src/lib/statement-import/pdf-text.ts:70-95`, `src/lib/utils/xlsx.ts`
- **Endpoint / function**: `readPdfPages` (pdfjs `getDocument`), tesseract OCR, `unzipSync` + regex XML parsing for xlsx
- **Reason**:
  - Parsing happens only in the browser, on the user's own file. Only the original file is uploaded, through `archiveDocument`, which is covered above.
  - `pdfjs-dist` 6.4.299 is installed. That is past the CVE-2024-4367 fix (4.2.67), `isEvalSupported` is not enabled, and pdf.js runs in a dedicated module worker.
  - XLSX is read without DOMParser or an XML entity parser, so there is no XXE surface.
  - A zip or decompression bomb could hang the user's own tab. This is self-DoS only and out of scope.

### [NOT VULNERABLE] Transaction CSV/XLSX import (client-only)
- **File**: `src/components/settings/TransactionImportModal.tsx:252`
- **Endpoint / function**: file input → in-browser parse → local store writes
- **Reason**: Nothing is uploaded to Storage. Rows go through the normal store and sync path, where RLS applies.

### [NOT VULNERABLE] Backup JSON import
- **File**: `src/components/backup/BackupManager.tsx` (lines 144-189, 337-356, 572)
- **Endpoint / function**: `handleFileChange` → `JSON.parse` → `validateBackup` → restore through the `restore_user_backup` RPC
- **Reason**:
  - Nothing is stored as a file.
  - Each table is checked as an array, and each record by type guards; the import is rejected in full on the first bad record.
  - The RPC is self-only (`target_user_id = auth.uid()`), so a crafted file can affect only the importer's own data.

## Related note (outside upload-execution scope, low severity)
- **Receipt `path` is trusted from synced transaction rows.** `ReceiptField.tsx` lines 34 and 65 call `deleteReceiptFile(receipt.path)` with whatever `transactions.receipt.path` holds. On shared workspace transactions, an editor can write that field.
  - An editor can copy the path of another of the owner's receipts into a shared transaction. If the owner then removes or replaces that receipt, the owner's own session deletes the other file.
  - Storage RLS still limits deletion to the owner's own `receipts/<uid>/` folder. This is a minor integrity/IDOR issue, not an upload execution issue.
  - Hardening: only delete a path that starts with `<current uid>/<tx.id>-`.
