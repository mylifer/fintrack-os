# XXE Analysis Results: FinTrack OS

No vulnerabilities found.

## Recon notes (2026-12-08)

No XML parser library is installed or used: no `xml2js`, `fast-xml-parser`, `@xmldom/xmldom`, `libxmljs`, `sax`, `DOMParser`/`parseFromString` or `XMLHttpRequest.responseXML` anywhere in `src/` or `public/sw.js`. There is nothing that can resolve a DTD or an external entity.

The two XML/HTML-ish readers are regex-based:

- `src/lib/utils/xlsx.ts` (client-side statement import): `fflate.unzipSync` and then regex extraction of `<t>`/`<c>`/`<v>` content. `decodeXml()` only maps the five predefined entities and numeric character references; `<!DOCTYPE>`/`<!ENTITY>` declarations are ignored and never expanded. The file comes from the user's own device and is parsed in their own browser. Not XXE. (Side note, not XXE: `String.fromCodePoint` throws a `RangeError` on a numeric reference above 0x10FFFF, and `unzipSync` has no decompressed-size cap. Both can only fail the user's own import.)
- `src/lib/inflation/tcmb.ts` (`/api/tufe`, server-side): `parseTcmbTufe()` runs a fixed regex over the HTML fetched from the hardcoded `TCMB_TUFE_URL`. It extracts only digits and does no entity or DTD processing. Not XXE.

`pdfjs-dist` (client-side PDF parsing) has its own XFA XML parser, which does not fetch external entities and runs in the user's browser. Not in scope.
