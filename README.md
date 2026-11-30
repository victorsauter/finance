# Finance

An English-language, local-first budget planner built with React, TypeScript and
Vite. The installable PWA works offline, with optional private Supabase sync.

## Features

- Monthly budgets, empty months and carry-forward with independent identifiers.
- Reorderable income, accounts, expense categories and planned expenses.
- Integer-cent calculations, allocation alerts and an accessible Sankey diagram.
- Local IndexedDB persistence and validated, versioned JSON backup and restore.
- Email sign-in, separate guest/account caches, explicit guest import, offline
  cloud outbox and manual conflict resolution in **Account**.
- Revolut CSV preview, duplicate detection, classification and monthly actuals.
- Persistent system, light and dark themes with a blue-violet glass interface.
- Floating desktop sidebar and mobile dock, iOS safe areas and 44px primary targets.
- Reduced-motion, reduced-transparency and increased-contrast styles.

No bank connection or shared-household service is implemented. No personal
balances, statements or archived screenshots are
included. A fresh installation starts with zero amounts.

## Stack

React 19, Vite and TypeScript. The UI is being rebuilt on Tailwind CSS v4,
shadcn/ui, TanStack Router, `@dnd-kit` and TanStack Table, with Recharts planned
for time series and `d3-sankey` kept for the cash-flow diagram. Data is stored
locally with Dexie and optionally synced through Supabase. See
[ADR 0001](./docs/adr/0001-ui-stack.md) for the decision and alternatives.

## Roadmap

Finance aims to become a personal, open-source household finance tracker:
budgets, savings, loans, investments and net worth over time, using manual entry
and file imports rather than bank connectors. Planned work is listed in
[`docs/ROADMAP.md`](./docs/ROADMAP.md) with one GitHub issue per item; the
storage and wealth direction is in
[ADR 0002](./docs/adr/0002-wealth-tracking.md) (proposed).

## Development

Use a current Node.js release supported by Vite and npm.

```powershell
npm ci
npm run dev
```

Open the local URL printed by Vite.

Without Supabase environment variables, the app stays local-only. To enable
cloud sync, configure `.env.local` using `.env.example` and follow
[`SUPABASE.md`](./SUPABASE.md). Never use a database password or service-role key
in a frontend build. The checked-in Netlify configuration enables the connected
project for production builds and leaves previews local-only.

| Command | Purpose |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` | TypeScript checks and production PWA build |
| `npm run preview` | Serve the production build locally |
| `npm run lint` | Static analysis |
| `npm test` | Unit and integration tests |
| `npm run test:watch` | Unit tests in watch mode |
| `npm run test:e2e` | Chromium desktop and emulated iPhone browser tests |
| `npm run icons` | Regenerate the web and iOS app icons from `brand/finance-icon.svg` |

Install the browser once before running end-to-end tests:

```powershell
npx playwright install chromium
npm run build
npm run test:e2e
```

The iPhone project emulates a mobile viewport in Chromium; it is not a native
Safari/WebKit test.

The account tests need the sign-in form, which only exists when the build has
Supabase variables. Without them they fail on the missing "Email address" field.
Use placeholder values for a local run (nothing is contacted, the tests mock the
network):

```powershell
$env:VITE_SUPABASE_URL = 'https://example.supabase.co'
$env:VITE_SUPABASE_PUBLISHABLE_KEY = 'placeholder'
npm run build
npm run test:e2e
```

### App icon

The logo master is `brand/finance-icon.svg` (1024 px, full-bleed square). Do not
edit the derived files by hand; change the master and run `npm run icons`
(it renders the SVG in headless Chromium through Playwright):

- `public/finance-icon.svg`: favicon, the same drawing in a rounded square.
- `public/finance-icon-192.png` and `public/finance-icon-512.png`: opaque
  full-bleed PNGs with the symbol scaled to 85% so it stays inside the maskable
  safe zone. The same files serve the manifest `any` and `maskable` icons and
  the apple-touch-icon.
- `ios/Finance/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png`: the iOS
  app icon, a single 1024 px PNG without alpha (iOS applies its own mask).

### Layout checks

`e2e/layout.spec.ts` opens the four pages at fifteen widths (both sides of every
breakpoint, 360 to 1920 px), in light and dark, with a default and a busy
budget, plus the signed-in account. It fails on horizontal overflow, elements
past the right edge, overlapping siblings, content leaving its card, clipped
text, the mobile header, dock or sidebar covering controls, overlapping Sankey
labels, and on a title or container whose left edge differs between pages. To
look at the result, run the preview or dev server and capture screenshots (an
optional third argument narrows the widths, e.g. `360,768,1440`):

```powershell
npm run dev
node scripts/capture-viewports.mjs http://localhost:5173 captures
```

Styles are Tailwind utilities plus the design tokens in `src/index.css`; see [`src/components/README.md`](./src/components/README.md) for the page anatomy.

## Installation and hosting

Build with `npm run build` and serve `dist` over HTTPS. The current configuration
expects an origin-root deployment, not a repository subpath. Configure the host
to return `index.html` for application routes such as `/transactions` and
`/backup`. Localhost can be used without HTTPS for development.

On iPhone, open the site in Safari and choose **Share > Add to Home Screen**.
On desktop Chromium, use the browser's install action. Open the application online
once so its service worker can cache the application shell before offline use.

## Kubernetes

The repository includes a production Docker image, an Nginx configuration for
client-side routes, and Kustomize manifests under `k8s/`. See
[`DEPLOYMENT.md`](./DEPLOYMENT.md) for the prerequisite infrastructure and safe
deployment sequence. Never commit a kubeconfig or any Kubernetes secret.

## Revolut CSV import

Open **Transactions**, select a CSV statement, review the
preview and confirm the import. Assign expense categories or correct the
expense, income and transfer classification afterward.

- Required columns: `Description`, `Amount`, `Currency`, `State`, and either
  `Started Date` or `Completed Date`. Common French headings are also supported.
- Comma, semicolon and tab delimiters are accepted; the file limit is 10 MB.
- Only completed transactions are imported. Reimport pending transactions after
  they settle.
- Stable fingerprints prevent duplicates within a file and across overlapping
  statements.
- Non-EUR transactions remain visible but are not converted or counted in EUR totals.
- Imported actuals remain separate from planned expenses. An import can be undone
  immediately, and individual transactions can be deleted.

Files are parsed locally and are not uploaded. Confirmed transaction records,
including their source filename, sync only after you enable account sync.

## Data and backups

Budgets, imported transactions and classification are stored in IndexedDB.
Theme preferences are stored separately in local storage. Clearing site data,
changing browser or changing the site's origin does not transfer these records.
Signed-in accounts can explicitly enable cloud sync to recover their latest
synced data on another device. Guest data is never uploaded just by signing in.
Browsers, especially iOS, may evict local data: export JSON backups regularly
using the **Backup** page and keep them outside the browser.

Restore validates the document version, identifiers and references before showing
a preview. Existing data is replaced only after confirmation. Version 1 budget
backups are migrated to the current transaction-aware schema.

```mermaid
flowchart LR
  UI[React interface] --> Context[Application state]
  Context --> Domain[Budget and transaction rules]
  Context --> Repository[BudgetRepository]
  Repository --> Storage[(Guest or account IndexedDB)]
  Storage <-->|Opt-in account sync| Cloud[(Supabase Auth + private document)]
  Context <--> Backup[Validated JSON backup]
```

Domain rules live in `src/domain`, persistence in `src/data`, application state
and themes in `src/app`, screens in `src/features`, and design tokens and
responsive styles in `src/styles`.

## Restoration

The application sources and existing tests were recovered from the successful
edits and file snapshots in the original September 2026 conversation export,
including the completed glass-interface redesign. The missing Lucide dependency
was restored, PNG installation icons were regenerated from the recovered SVG,
and a new npm lockfile was generated. The old lockfile and exact original PNG
binaries were not available. Conversation exports, original financial prototype
values and private screenshots are intentionally excluded.
