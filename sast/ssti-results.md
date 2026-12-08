# SSTI Analysis Results

No vulnerabilities found.

## Recon notes (2026-12-08)

No server-side template engine exists. `package.json` has no EJS, Nunjucks, Handlebars, Pug, Mustache, Liquid, Eta, or lodash `_.template`. The repo has no `.hbs`/`.ejs`/`.njk`/`.pug`/`.liquid`/`.tmpl` files, and there are no `renderString`/`compile` calls, `new Function(...)` or `eval(...)` in `src/` or `public/sw.js`. (The only hit is a CSP comment in `src/proxy.ts`.)

All rendering is React/JSX: Next.js App Router server components and client components. Its output is escaped by default, so it is not a template-string evaluator. Any raw-HTML sinks there are XSS scope, not SSTI. Server routes (`src/app/api/**`, `src/app/auth/callback/route.ts`) return only `NextResponse.json(...)` or `NextResponse.redirect(...)`. Supabase email templates are not kept in this repo (`supabase/` holds only `migrations/` and `fresh-install/`).

0 candidate rendering sites, so Phases 2 and 3 were skipped.
