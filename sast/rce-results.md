# RCE Analysis Results

No vulnerabilities found.

## Scope notes

These locations were searched:
- `src/` (including `src/proxy.ts`, `src/app/api/**`, `src/app/auth/callback/route.ts` and `src/lib/server/**`)
- `public/sw.js`
- `scripts/`
- the root config files

### OS command sinks
There are none. Nothing uses `child_process`, `exec`/`execSync`/`spawn`, `shelljs` or `execa`. The only script, `scripts/copy-ocr-assets.mjs`, is a build-time file copy with no shell call.

### Code evaluation sinks
- There are no `eval(`, `new Function(`, `vm.run*` calls, string-argument `setTimeout`/`setInterval` calls, or `require(var)`.
- Every dynamic `import()` in `src/` uses a string literal.
- The only `new Worker(...)` is the fixed pdf.js worker URL (`src/lib/statement-import/pdf-text.ts:72`).
- `'unsafe-eval'` is added to the CSP only in dev (`src/proxy.ts:60`).

### Unsafe deserialization sinks
There are none. No `js-yaml`, `node-serialize` or `serialize-javascript` is used. Untrusted input is parsed with `JSON.parse` or Zod, and files are parsed in the browser with pdf.js, tesseract or fflate.
- pdfjs-dist is v6.4.299, which postdates the fix for CVE-2024-4367 (font-matrix eval).
- That CVE would be a client-side issue anyway, not server RCE.

### Database
The plpgsql dynamic SQL is covered in `sast/sqli-results.md`. Its identifiers and values are bound safely, and no function runs user-supplied code.
