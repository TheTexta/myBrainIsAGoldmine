# My brain is a goldmine

Mallory's writing and artwork site, built with Astro and Tailwind CSS, with a
private BlockNote editor in Dexter’s shared CMS workspace at `/admin`.

[Website](https://my-brain-is-a-goldmine.vercel.app/) ·
[Recorded activation and acceptance status](docs/publishing.md#current-gate)

## What it does

- Presents eleven original entries, artwork pages, paper-textured posts, an image
  viewer, and a floating-media gallery.
- Preserves `/index.html`, `/1.html`, `/12.html`, and `/3.html`.
- Lets authorized editors import original entries, write private drafts, upload
  images and MP4/WebM videos, insert Spotify/VideoPress embeds, publish/unpublish, and permanently
  delete unpublished drafts or hidden entries with a named confirmation.
- **Gallery** lets editors choose original or uploaded photos, GIFs and short
  videos for `/gallery`, and mark individual items **Frontpage** to float behind posts.
  See [gallery editing and activation](docs/publishing.md#gallery).
- **Entries**, **Media** and **Gallery** share the workspace header. **Account** opens View
  site, System/Light/Dark appearance and Sign out. The editor follows the selected
  appearance; the public post preview uses the site's paper and type.
- Provides a private **Media** inventory for editor-managed images and videos, with saved
  uses, storage/checksum details and separately confirmed removal of verified
  unused, never-published images. Videos and uncertain/history-dependent files stay protected.
- Uses responsive Astro images and decorative CRT/parallax effects, with
  reduced-motion and media-lifecycle safeguards.

## Run locally

Requires **Node 22.23.4+ within Node 22, or Node 24**, and **npm 9.6.5+**.
With [nvm](https://github.com/nvm-sh/nvm) installed:

```sh
nvm install
nvm use
npm ci
npm run dev
```

Open <http://localhost:4321>. No environment file or backend is needed to view the
original site; `/admin` shows a setup notice. Publishing requires Supabase Auth,
site membership, and private R2 storage: follow [publishing setup](docs/publishing.md)
using an explicitly approved target, not production credentials by default.

For a local standalone build:

```sh
npm run build
HOST=127.0.0.1 PORT=4321 node dist/server/entry.mjs
```

## Development

`npm run check` and `npm run verify` include `check:features` for the
[feature map](verification/features.json), CMS hashes and browser imports.
Update `verification/check.mjs` and `verification/imports.mjs` together from the
infrastructure toolkit. Keep the site session transport in the media client.

```sh
npm run doctor
npm run verify
```

`doctor` reads only the local Node/dependency metadata. `verify` runs lint, Astro
checks, unit tests, then a backend-disabled, network-blocked Node build in
`.verify/dist/`, without loading `.env` files or replacing `dist/`. Use
`npm run verify -- --fast` for checks and unit tests only, or
`npm run build:offline` for just the isolated build.
No command installs dependencies, deploys, or checks production.

Use `npm run lint` for ESLint alone, `npm run lint:fix` for its automatic fixes,
or `npm run test:coverage` for a Vitest report at `coverage/index.html`.

Browser/database requirements, test isolation, build restoration, and Vercel
adapter behavior are in the [development guide](docs/development.md).
See [continuous integration](docs/development.md#continuous-integration) for the
checks that run on pull requests and pushes to `main`.

## Architecture and design

- The feed and gallery are server-rendered; publishing needs no rebuild. Artwork
  pages are prerendered. React/BlockNote loads only in the editor.
- Vercel Web Analytics records public page views on Vercel deployments. The
  private `/admin` editor uses a separate layout without analytics.
- Spotify players load automatically within 300px of the viewport, including on
  first visit. VideoPress loads on request or nearby after the first scroll.
  Both retain direct links without JavaScript.
- Public pages pulse from black to white and back while the page background
  loads, revealing the page immediately when ready. Reduced motion skips the pulse.
- Feed reads share in-flight work and reuse unchanged rendered public documents,
  but always check live publication state. During an outage only a previously
  public text-only copy may survive for strictly less than five minutes since its
  last successful read. Confirmed hide/delete invalidates the same process's copy;
  another process may retain that bounded public text, never private data or media.
- BlockNote JSON, private drafts, and public projections stay separate; server
  checks and site-specific database membership guard editorial actions.
- `src/lib/shared-cms/` pins the shared React workspace and fonts. Update it
  through the [release tooling](docs/development.md#shared-editor-workspace).
  Access requires this site's `mybrain_editors` membership, independent of
  shared workspace releases.
- Originals and archival markup are retained. Astro optimizes public stills;
  private previews bypass optimization, and cached public copies may outlive unpublishing.
- Tailwind v4 omits Preflight, preserving the handmade public presentation and
  BlockNote/Mantine's supplied editor styling. There is no Markdown/MDX publishing flow.

## Documentation

- [Publishing, configuration, and safety](docs/publishing.md)
- [Development, checks, and source map](docs/development.md)
- [Graphics behavior and asset preparation](docs/graphics.md)
- [Image delivery and cache boundaries](docs/image-improvements.md)
- [Design system](DESIGN.md) · [Product constraints](PRODUCT.md)
- [Historical verification and known release exceptions](docs/verification.md)
- [TDAText provenance and license](public/fonts/tdatext/README.md)
