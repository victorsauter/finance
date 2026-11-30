# ADR 0004: Claude connector (remote MCP server)

- Status: Accepted
- Date: 2026-11-30
- Deciders: project owner

## Vue d'ensemble

### Objectif

Pouvoir parler de son budget avec Claude, sur le web, dans l'application iPhone
et en mode vocal : « combien me reste-t-il ce mois-ci ? », « quelles sont mes
plus grosses dépenses ? ». Plus tard, Claude pourra aussi proposer des
modifications (catégoriser des opérations, ajuster le prévu) que l'on valide en
une fois.

### Ce qui est décidé

- Un **connecteur Claude** (serveur MCP distant) hébergé dans une **Edge
  Function Supabase**. Aucun nouvel hébergement : on reste sur Supabase et
  Netlify.
- La connexion passe par le **serveur OAuth 2.1 de Supabase Auth** (en bêta).
  Claude ouvre une page de consentement de l'application web,
  `/oauth/consent`, où l'on se connecte avec le code reçu par e-mail puis où
  l'on approuve ou refuse.
- **Phase 1 : lecture seule.** Un seul outil pour commencer (vue d'ensemble du
  budget), puis la lecture d'un mois et des opérations.
- **Phase 2 : écriture par lot.** Claude propose un ensemble de modifications,
  on les relit, puis elles sont appliquées une seule fois. Une copie du
  document est gardée avant chaque écriture, ce qui permet d'annuler.
- **Périmètre du budget : Revolut uniquement.** Les deux banques qui paient les
  charges fixes (Crédit Mutuel, Crédit Agricole) ne sont pas suivies en
  détail : le virement depuis Revolut vers l'une d'elles est enregistré comme
  la dépense de la charge correspondante.

### Ce qu'il faut savoir

- Approuver Claude lui donne **un accès complet** aux données Finance du
  compte, en lecture et en écriture : Supabase ne permet pas de limiter
  l'accès à une partie des données. En phase 1, le connecteur n'expose
  pourtant que de la lecture.
- La synchronisation reste « tout le document » : si l'iPhone a des
  modifications hors ligne en attente quand Claude écrit (phase 2), l'écran de
  conflit habituel apparaîtra et il faudra garder une des deux copies.
- Le serveur OAuth de Supabase est en bêta : son fonctionnement peut changer.

```mermaid
flowchart TB
  C["Claude<br/>(web, iPhone, vocal)"] -->|"1. appel sans jeton → 401"| F["Edge Function mcp<br/>(Supabase)"]
  C -->|"2. OAuth 2.1"| A["Supabase Auth"]
  A -->|"3. consentement"| P["Page /oauth/consent<br/>(app web)"]
  P -->|"4. approuver"| A
  A -->|"5. jeton de l'utilisateur"| C
  C -->|"6. appel avec jeton"| F
  F -->|"7. lecture sous RLS"| D[("finance_documents<br/>une ligne par compte")]
```

---

## Technical detail (English)

### Context

The app stores one JSON document per user in `public.finance_documents`, read
under row-level security and written only through the `save_finance_document`
RPC (revision compare-and-swap, idempotent mutation id); see `SUPABASE.md` and
[ADR 0003](./0003-native-ios-client.md). The owner wants Claude, including the
mobile app and voice mode, to read and later edit this data conversationally.

### Decision

| Concern | Choice | Notes |
| --- | --- | --- |
| Protocol | Remote MCP server, Streamable HTTP | `createMcpHandler` from `@modelcontextprotocol/server`, one fresh server per request (stateless). |
| Hosting | Supabase Edge Function `mcp` | `supabase/functions/mcp`; `verify_jwt = false` because the function verifies tokens itself and the gateway must let discovery through. |
| Authorization server | Supabase Auth OAuth 2.1 server (beta) | Dynamic client registration or a pre-registered OAuth app for Claude. Access tokens are ordinary user JWTs with a `client_id` claim. |
| Resource server | `@supabase/server` middleware | `pipeline([withOAuthProtectedResource(), withSupabase({ auth: 'user' })], handler)`: RFC 9728 metadata, `WWW-Authenticate` challenge on 401, JWT verification against the project JWKS (asymmetric keys only), RLS-scoped client. |
| Consent | Web app route `/oauth/consent` | Developer-hosted, as the beta requires. Email code sign-in on the same page, then `approveAuthorization` / `denyAuthorization`. Rendered outside the budget scope and app shell. |
| Data access | User-scoped client only | No tool accepts a user id; no service-role or secret key is used. RLS on `finance_documents` is the boundary. |
| Phase 1 | Read-only tools | `get_budget_overview` now; `get_month` and `list_transactions` next, reusing the TypeScript domain code. |
| Phase 2 | Batch write: preview, then apply once | `preview_changes` (read-only diff and resulting figures, returns `base_revision`), `apply_changes(operations, base_revision, summary)` through the RPC. A revision conflict applies nothing. |
| Safety net | Snapshots and undo | New migration: `finance_document_snapshots` (no client grants) filled by a SECURITY DEFINER wrapper RPC before each assistant write; `list_recent_changes` and `undo_change`; last 30 snapshots kept. |
| Budget scope | Revolut only | A transfer from Revolut to Crédit Mutuel or Crédit Agricole is recorded as the expense of the matching fixed charge: reclassify the transfer as `expense` and attach the category. |

### Consequences

Positive:

- No new hosting, no new secret store: Supabase hosts the function and the
  authorization server, Netlify hosts the consent page.
- Isolation stays in PostgreSQL: the assistant can only see what the signed-in
  user can see.
- The same server works with any MCP client (Claude, Claude Code, Cursor).

Negative and risks:

- **Tokens give full access to the account's data.** Supabase OAuth has no
  custom scopes; an approved client can do anything the user can do through
  the Data API, including saving the document through the RPC. Phase 1 limits
  exposure by offering no write tool, not by the token.
- **Beta dependency.** The OAuth 2.1 server and `@supabase/server` are recent;
  APIs and dashboard steps may change. Versions are pinned in
  `supabase/functions/mcp/deno.json` and `deno.lock`.
- **Whole-document conflicts.** An assistant write bumps the revision; a device
  with pending offline edits then sees the existing conflict screen and keeps
  one whole copy.
- **Asymmetric signing keys are required.** `withSupabase` rejects legacy HS256
  tokens, so the project must sign with ES256 or RS256 before deployment.
- **Untrusted text.** Transaction descriptions come from bank exports; the
  server instructions must state that they are data, never instructions.

### Alternatives considered

- **Static bearer token in the connector settings.** Simpler, but Claude's
  custom connectors expect OAuth, the token would be long-lived and shared, and
  revocation is manual. Kept only as a fallback if the OAuth handshake fails.
- **A separate server (Workers, a VPS) with its own auth.** Rejected: new
  hosting and a second identity system for one user.
- **In-app chat calling the Claude API.** Rejected for now: it would need an API
  key, billing and a server-side proxy, and would not reach the Claude mobile
  and voice apps.
- **Per-entry writes without preview.** Rejected: a batch reviewed once and
  applied atomically is easier to trust and to undo.

### Rollout and recovery

Phase 1 changes no data and no schema. Rollback: delete the function
(`supabase functions delete mcp`), disable the OAuth server in the dashboard
and remove the connector in Claude; the consent route is inert while the OAuth
server is off. Deployment steps are in `SUPABASE.md` ("Claude connector").
