# GraphQL Injection Analysis Results

No GraphQL technology detected in this codebase.

Recon (2026-12-08): no GraphQL dependency in `package.json` (no `graphql`, Apollo, Yoga, urql, relay, etc.), no `*.graphql`/`*.gql` schema files, no `/graphql` route, no `gql` templates. The only textual hit is the icon name `'brand-graphql'` in `src/lib/tabler-icon-names.ts`. Supabase is accessed via PostgREST/RPC (`@supabase/supabase-js`), not GraphQL (`pg_graphql` is not used by the client). Phases 2 and 3 skipped.
