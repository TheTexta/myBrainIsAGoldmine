# Local development and verification

The [README](../README.md#run-locally) has the minimal install/run commands.
This guide describes local runtime and test workflows, not production acceptance.

## Runtime and configuration

`package.json` supports Node `^22.23.4 || ^24.0.0` and npm `>=9.6.5`.
`.nvmrc` selects 22.23.4; the recorded Vercel configuration selects Node 24.
The bounded Node range avoids silently using a different build major from the
supported function runtime.

The unconfigured site serves the archival writing and shows a setup notice at
`/admin`. To enable publishing, follow [configuration and authorization](publishing.md#configuration).
Do not add production credentials merely to browse or test the original site.
SQL migrations are not applied by install, development, or build commands.

The default build uses Astro's Node standalone adapter:

```sh
npm run build
HOST=127.0.0.1 PORT=4321 node dist/server/entry.mjs
```

`VERCEL=1` selects the Vercel adapter. Its directory output is supplemented with
exact `1.html`, `12.html`, and `3.html` aliases before the final static copy.
`test:vercel` checks aliases and dynamic/native-image routing locally; it does not
deploy. Exact production/preview origins must be trusted at build time; wildcard
preview-host trust is intentionally absent. Read the
[activation checklist](publishing.md#production-activation-checklist) before deployment.

## Shared editor workspace

`src/pages/admin.astro` imports the shared stylesheet and mounts the browser-only
React `AdminApp`. The release manifest is `src/lib/shared-cms/release.json`.
Use the React pin even though the host framework is Astro. From a reviewed
`dextery-infrastructure` checkout beside this repository:

```sh
node cms/sync.mjs --check myBrainIsAGoldmine ../myBrainIsAGoldmine
node fleet/cms/index.mjs --plan
node fleet/cms/index.mjs --sync myBrainIsAGoldmine
```

The last command updates pinned assets only and requires clean checkouts.
Review the manifest and host changes together. Run `npm run verify` and the
publishing, deletion and media Playwright suites here. The shared `access.ts`
file travels with the pin but is not an application dependency. Authorization
remains in `src/lib/server.ts` and the site’s database policies.

## Checks

Run commands from the repository root after `npm ci`.

| Command | Scope and extra requirements |
| --- | --- |
| `npm run doctor` | Read-only local Node version and direct installed-dependency/lockfile metadata; no environment files, network, installs or writes. |
| `npm run verify` | ESLint + Astro checks + unit tests + isolated offline Node build; no backend/production configuration. |
| `npm run verify -- --fast` | ESLint + Astro checks + unit tests, without a build. |
| `npm run build:offline` | Only the isolated, network-blocked Node build in `.verify/dist/`. |
| `npm run lint` | ESLint for maintained JavaScript, TypeScript, React and Astro code; warnings fail the command. |
| `npm run lint:fix` | Apply available ESLint fixes and report remaining violations. |
| `npm run check` | ESLint followed by Astro/TypeScript checks. |
| `npm run test:unit` | Vitest unit tests. |
| `npm run test:coverage` | The same Vitest suite with V8 coverage for site-owned source TypeScript; text summary and `coverage/index.html`. |
| `npm run test:images:dev` | Isolated development image-audit regression; public Supabase configuration is cleared. |
| `npm run test:e2e` | Desktop/mobile browser coverage with the test build's image cache under `.verify/test-cache`; install Playwright Chromium first. |
| `npm run test:graphics` | Focused Chromium/WebKit graphics coverage. |
| `npm run test:db` | Disposable PostgreSQL 17 authorization suite; requires local Docker. |
| `npm run test:visual` | Archival and reviewed full-page comparisons; requires Chromium, Git history, `tar`, Python 3, and public font/image access. |
| `npm run test:vercel` | Local Vercel build/output checks, without deploying. |
| `npm run build` | Ordinary Node build, unless `VERCEL=1` is set. |
| `npm test` | `check`, `test:unit`, and `test:e2e`; excludes the other suites. |

ESLint checks correctness, including Hooks in the React editor and unhandled or
misused promises in site-owned `.ts` and `.tsx` files under `src/`. Astro
templates and embedded scripts are checked by the Astro plugin and `astro check`.
Generated output, archived `public/` files, and the pinned `src/lib/shared-cms/`
release are outside ESLint's scope. Coverage is informational; it does not include
Astro templates or browser tests and has no CI threshold. The gallery editor
unit tests exercise the real save route with an in-memory RPC double.

Install only Chromium for the default browser suite, or both engines for graphics
and the offline import differential:

```sh
npx playwright install chromium webkit
npm run test:e2e
npm run test:graphics
npx playwright test --config=playwright.legacy-import.config.ts
```

The import differential compares all eleven public entries and malformed/inert
HTML fixtures with the frozen DOMParser reference, including ordered writing/media
and actual BlockNote documents, excluding generated IDs. Its test-only Vite
fixture uses port 4323, builds no app, starts no service doubles, and blocks
non-local browser requests.

### Isolation and build output

- `verify` / `build:offline` disable `.env` loading and strip backend/Vercel
  configuration from child environments. The offline build blocks outbound socket
  connections (including fetch/S3), disables telemetry, and writes build/cache
  output under ignored `.verify/`, not the ordinary `dist/` or `.vercel/` output.
  This is an unconfigured smoke build, **not release or live-service acceptance**.
  It uses installed dependencies without installing or downloading anything.
  Verification's native unit-test config loader and disabled test cache avoid
  writes through a shared `node_modules` symlink. It still needs local build disk
  space; use `--fast` when storage is constrained.

- `test:e2e` and `test:graphics` start localhost Supabase/R2 protocol doubles on
  port 54329 and a fixture-configured app on port 4323. They do not establish real
  Auth/S3 acceptance. Do not run these and the import differential concurrently;
   the configured servers refuse to reuse occupied ports.
- For low-disk deletion acceptance without any build, run
  `MYBRAIN_E2E_DEV=1 node node_modules/@playwright/test/cli.js test tests/e2e/deletion.spec.ts`.
  This uses the same loopback doubles with Astro development mode, disables `.env`
  loading and keeps Vite/Astro caches under `.verify/`, not shared `node_modules`.
  It does not replace release-build acceptance or real Auth/S3 checks.
  If the app port is occupied, set `MYBRAIN_E2E_PORT` to an unused local port;
  never stop or reuse an unrelated server. Other suites' fixed-origin assertions
  still require their documented default port.
  `tests/e2e/media.spec.ts` exercises the separate Media inventory, tracked upload
  jobs/leases, protected files, named removal and partial-storage failure paths.
  See [the default-closed Media rollout](media-library.md) before activation.
- `tests/e2e/cms-controls.spec.ts` holds synthetic sign-in, save, publication,
  preview and removal responses to check one guarded request, active-only pending
  labels, stable control geometry, retained text on rejection and Refresh Media
  focus after removal. The editor's status messages remain separate from the
  operation kind; global busy state must not label sibling actions as saving or
  refreshing. It uses the same loopback doubles and works with `MYBRAIN_E2E_PORT`.
  The writing textbox is named **Entry content** using BlockNote's supported
  `domAttributes.editor` API; no vendor controls or CSS are replaced.
  Successful image removal returns focus after Refresh Media's enabled render
  commits, without taking focus back from an intentionally focused search field.
- `tests/e2e/editor-colors.spec.ts` exercises the real BlockNote Colors menu with
  sequential Tab/arrow navigation at 320px, 390px, a scrolled 720×506px viewport,
  and desktop in both appearances,
  including scrolling to the last background choice, Escape focus/selection,
  retained bold/text/background formatting, private save and preview round-trip.
  Independent menu paths save privately and reload between choices; this also
  verifies persisted formatting without claiming immediate reopen/selection
  behavior during the vendor toolbar's normal-motion closing lifecycle.
  `DocumentEditor` uses the stock `FormattingToolbarController` with a viewport
  max-width through its supported `floatingUIOptions.elementProps` API. This
  allows the vendor toolbar's existing horizontal overflow to scroll instead of
  expanding the page and hiding the menu's off-screen reference. The stock
  placement, z-index (40), portal target, menu collision handling and vendor CSS
  remain intact. A menu-row rule scoped to `.writing-surface` prevents the
  host's header-offset focus margins from scrolling the outer page when a
  menu row receives focus; the vendor's menu scrolling is unchanged. No public
  or shared-workspace styles are overridden. The 720×506px regression checks the
  scrolled layout, not real browser zoom; extension-controlled 200% browser zoom
  requires separate browser acceptance.
- `tests/e2e/editor-links.spec.ts` checks Create link at the same four widths in
  light/dark, with normal motion, actual primary/Control+K shortcuts, sequential
  toolbar focus and pointer activation after native strip scrolling. Dialog,
  URL input and reference must fit the visual viewport; paced URL typing must
  retain focus without outer-page panning. Enter preserves bold/selection and
  applies the exact link; Escape cancels and restores editor focus. Independent
  paths reload the synthetic draft without saving or publishing.
  The editor-local capture hook only reveals the existing `data-test="createLink"`
  reference inside its own `.bn-formatting-toolbar` before that exact shortcut.
  It does not prevent the key, move focus/selection, scroll ancestors or replace
  BlockNote's key handling/popover. This small DOM integration depends on the
  installed toolbar marker; the regression deliberately checks the marker too.
  Returning focus to that link dialog's URL field also reveals its reference,
  matched through the trigger's native `aria-controls`, without trapping Tab.
  The toolbar uses the supported fixed-position strategy so those native focus
  changes do not grow the document's scrollable width and pan the visual
  viewport. Its width cap, z-index, offset/flip/shift middleware and controls are
  unchanged; existing Colors checks remain required.
  Semantic dialog/form sizing, without vendor CSS-class selectors, accounts for
  the popover middleware's 20px viewport
  padding and its 3px border/padding inset; form inputs do not inherit host-header
  scroll margins. Vendor packages, themes, public pages and Colors remain stock.
  Like the Colors test, 720×506px is a layout check, not actual 200% zoom.
- `npm run test:e2e -- tests/e2e/publishing.spec.ts -g video` uses one-second
  synthetic colour clips (`tests/fixtures/clip.mp4` and `clip.webm`). It checks
  container validation for both formats and WebM playback, private preview,
  range responses and withdrawal without requiring a local H.264 decoder.
  `npm run test:db` checks the matching publication rules against PostgreSQL.
- **Rebuild with `npm run build` before using output after browser or adapter
  tests.** Browser builds contain fake public configuration. `test:visual` also
  builds with Supabase disabled; do not mistake it for a configured release build.
- `test:db` requires a local Docker Unix socket and refuses remote endpoints. It
  creates a disposable `postgres:17-alpine` container with networking disabled,
  tmpfs data, no published ports, and no persistent volumes. It never substitutes
  a shared Supabase database and removes its test container afterward.
- `test:visual` deliberately disables Supabase, freezes GIF first frames, and
  excludes player interiors. It compares reviewed Tailwind full-page snapshots
  while retaining differences against original revision
  `2773eda0194d60270857693f32b2efb9f69230e0`. It fetches public fonts/images, so it
  is not an offline test.

Snapshot-update instructions live in [styling implementation](../DESIGN.md#styling-implementation).
Inspect all captures before accepting intentional visual changes. Never regenerate
the original revision or `tests/fixtures/legacy.json` to make a fidelity failure pass.
The browser comparison verifies the original hashes, then accounts for the updated
credit URL and `/1.html` greeting when checking the live page's text and links.

The [verification record](verification.md) documents owner-accepted header overflow
and the later reading-test and visual-reference updates. Focused graphics passes
are not evidence that the complete legacy browser suite is green. Historical
results there are not fresh checks of a new checkout.

### Continuous integration

`.github/workflows/checks.yml` runs lint, Astro checks, unit tests, desktop/mobile
loopback-fixture acceptance, disposable network-disabled PostgreSQL tests, and
Vercel-output validation on pull requests and `main` pushes. The browser checkout
includes the history needed by the frozen archival reference. These jobs receive
no production credentials and never deploy; the aggregate `check` job requires
all four to pass. Only fixture browser failure results are retained for seven
days. GPU-specific, WebKit legacy-import and external-image visual acceptance
remain separate checks, not implied by Chromium CI. Requiring the check in a
repository ruleset needs separate approval.

## Source map

- `src/pages/` — public pages, editor shell, authenticated APIs, and media routes.
- `src/content/legacy.html` / `legacy.ts` — archival markup, stable entry IDs, and
  grouping boundaries. The HTML only repairs a broken closing heading and moves
  off the eager VideoPress helper script; public player deferral is render-only.
- `src/lib/documents.ts` — bounded JSON validation and escaped public rendering.
- `src/lib/deferred-embeds.ts` / `deferred-embeds-client.ts` — public-only inert
  Spotify/VideoPress presentation and small observer/keyboard activation code.
- `src/lib/feed.ts` / `feed-copy.ts` — live anonymous publication reads,
  coalescing/render reuse and attribute-/media-free public outage text for strictly
  less than five minutes. Confirmed hide/delete invalidates this process's copy;
  other processes retain only the bounded public text until expiry or a live read.
  It never reads editor drafts or caches private/media authorization.
- `src/components/admin/` / `src/lib/selected-draft.ts` — isolated editor UI,
  draft revisions, acknowledgements, and publication sequencing; documents stay
  outside React render snapshots.
- `src/lib/import-legacy-document.ts` — ordered, lossy import using BlockNote's
  editor-supplied HTML parser; importing and saving never publish.
- `src/lib/floating-images-layout.ts`, `floating-images-client.ts`, and
  `floating-images.ts` — measured layout, browser/media lifecycle, and collision math.
- `src/styles/` — site-owned Tailwind tokens/styles, isolated from vendor editor CSS.
- `supabase/migrations/` — site-owned SQL requiring separate review and application.
  The disposable database suite applies all migrations in filename order and
  exercises deletion authorization, immutable identities, shared media and real
  concurrent save/delete lock ordering using synthetic data only.
- `public/` — retained original published assets and archival `/style.css`;
  live pages/previews use compiled `src/styles/public.css`. Root PSD sources stay
  outside published output.
