# Publishing architecture and activation

## Editor workflow

1. Sign in at `/admin` with an existing Supabase account granted this site's
   editorial membership; another site's admin access does not grant access here.
2. Create an entry, or choose **Import original into BlockNote** for an existing
   one. Import can simplify galleries/spacing. The original stays public until
   an edited replacement is deliberately published.
3. Write, upload images or videos, or insert Spotify/VideoPress embeds. **Save draft** is
   explicit and private. Status distinguishes unsaved changes, a newer saved
   draft, and the currently live version.
4. **Publish** / **Update live post** saves current edits when necessary, then
   publishes. Uploads must finish first; revision conflicts stop stale changes.
   **Preview** is optional and neither saves nor publishes; returning to **Write**
   preserves unsaved text.
5. **Unpublish**, beside the publishing controls, removes the entry and revokes
   new original-route reads of its exclusive media. Saved drafts and original
    objects remain. Previously optimized copies may remain natively cached.
6. For a saved unpublished draft or hidden entry, **Delete permanently** opens
   the shared review dialog naming the entry and explaining that
   draft content/history cannot be recovered. Cancel changes nothing. Save or
   discard unsaved edits first; live/original entries must be unpublished first.
   Confirmation removes the working draft, closes its editor/preview and removes
   it from Entries. Images, video, upload reservations, shared references and
   original archival files are not deleted. Content-free publication identity,
   timestamps and a private deletion audit remain.

### Permanent deletion migration

`supabase/migrations/20261213050201_mybrain_delete_posts.sql` follows the existing
publishing migration. Verify the target, backup and ledger before applying it
and deploy the deletion-capable app only after the migration. The deletion RPC
is for authenticated site editors, not the service role.

The new RPC runs with the editor's bearer token, checks site membership again
inside the database, locks the stable identity/draft, and verifies the saved
revision and exact confirmation title. It rejects live `published` **and**
`legacy` rows. Hide, save and delete serialize on the draft row; save/delete also
share the creation lock. A permanent private identity reservation rejects stale
saves and even creation retries with revision zero. Delete replay is not reported
as a new success. Never use the service-role client for this RPC.

The sole stored working version is `mybrain_drafts`; there is no separate draft
revision-history table. Deletion removes that content, not a recoverable archive.
Hidden publication rows remain as content-free tombstones (including never-live
drafts), so an original cannot reappear from repository archival markup. Their
foreign key to working drafts is removed deliberately. Private
`mybrain_private.deleted_posts` retains only UUID, next revision, time and actor
UUID, with no title/document and no browser/table grants. Do not purge these
identity reservations or public tombstones during maintenance.

An uncertain/failed deletion is never automatically retried. The open entry is
locked against saves/publication/deletion until a page reload reconciles the
authoritative inventory; a late save acknowledgement cannot re-add a removed
entry. A network error may mean the deletion committed. Check the saved inventory,
not the presence of an old editor tab, before deciding what happened.

The owner's selected strictly-under-five-minute public text-only outage fallback
is retained. A confirmed hide/delete invalidates the copy in the API's process,
including older in-flight reads; after that, an outage fails closed there until a
successful new anonymous read. Other processes/deployment functions cannot be
invalidated by this local mechanism: if they have not observed the withdrawal,
they may serve the previously public **text only** for strictly less than five
minutes from their last successful read. Failures never extend that bound.
This is not cross-process immediate public-text erasure. Private/editor access
and public media authorization still check live state and never use that copy.
Do not remove CMS configuration after editorial removals. Existing downloads,
native image derivatives, private signed image URLs and database backups retain
their independent lifetimes; this is not an asset/cache or backup purge.

The separate local **Media** inventory/removal implementation has an additional
migration and a default-closed cleanup gate. See [Media library](media-library.md)
for ownership, saved-use/job/capability checks, native-derivative protection and
the required old-instance retirement before any separately approved activation.

Every entry has its own paper container, including the eleven original entries.
New entries appear above originals; original grouping metadata and archival
source remain unchanged. The feed needs no full rebuild to publish
and loads no React/BlockNote browser bundles. Artwork pages stay prerendered.

## Static pages

Vercel generates static HTML on first access. Astro's on-demand routes provide
the renderer for incremental static regeneration (ISR). Each build generates
its own server-side refresh token. No deploy hook or database migration is needed.
Set `SITE_URL` to the canonical HTTPS origin at build and runtime, or use
Vercel's project production URL. Previews target their own `VERCEL_URL`.

After a successful post publish, update or unpublish, the API requests fresh
anonymous HTML for `/` and `/index.html`, including posts with shared media.
If both the page refresh and file withdrawal are pending, the editor shows both
warnings. Check the public URLs and retry pending withdrawals in Media.
Gallery publication also refreshes
`/gallery` and `/gallery/`. Saving a draft or deleting an already hidden entry
does not trigger a refresh. Admin, preview, media and poster requests stay live.

A refresh failure leaves the database change committed. The editor warns that
the previous version may still be visible. Check all affected URLs, especially
after hiding content. The next visit after 300 seconds can trigger another
regeneration. This is not a removal deadline. Failed renders can leave earlier
public HTML visible until recovery. For urgent removals, verify the origin is
healthy, redeploy and confirm the public URLs. Never rely on hiding to revoke
previously public copies.

Run `npm run test:vercel` to verify routing. On a staging deployment with
isolated data, request each URL twice, check for a Vercel cache hit, save a
draft and confirm unchanged HTML, then publish and hide a test post and verify
both feed URLs. Publish a gallery change and verify all four URLs.

## Current gate

The owner approved this site's production activation on 2026-10-30 and selected
a new Vercel project with one existing owner account as the initial editor.

- Created Vercel project `my-brain-is-a-goldmine` under `thetextas-projects`.
  Its canonical domain is `my-brain-is-a-goldmine.vercel.app`. **The canonical
  production domain is public**, explicitly approved by the owner on 2026-11-09.
  Vercel Authentication remains enabled with
  `prod_deployment_urls_and_all_previews`: previews and deployment-specific URLs
  remain protected. The persisted setting and anonymous HTTP behavior were
  verified. Node 24 is selected. Application sign-in and site membership remain
  required for editorial access.
- Verified the shared Supabase API target, absence of conflicting `mybrain_*`
  objects/private schema, and a unique confirmed intended owner account.
- Verified the backend host over Tailscale/SSH and production PostgreSQL 15.8.
  A fresh full-database custom archive and globals backup was saved on the host at
  2026-10-31 00:17:43 UTC, in a private directory with mode-600 files. The archive
  listing and full archive-to-SQL read passed; this was not a restore rehearsal.
  Database archive SHA-256:
  `c1f4a809e0c5fcae8f06795c312c6edf7ab915dd4e6c38424e3415fa6c3009b8`.
  The isolated authorization suite also passed on PostgreSQL 15.19; production
  default ACLs and role capabilities were inspected separately.
- Created private R2 bucket `mybrainisagoldmine` in ENAM on 2026-10-31 UTC
  (2026-10-30 local). Verified managed r2.dev access is disabled and there are no
  custom domains. CORS permits only the canonical origin and exact acceptance
  preview origin, with PUT/GET/HEAD and Content-Type. No wildcard preview origins
  or shared Worker changes are used.
- The owner created the R2 credential manually and entered its S3 pair directly
  into Vercel as Sensitive variables. Both Preview and Production scopes are
  verified without decrypting the values; real S3 acceptance is still pending.
  The other six required variables are also configured for both environments.
  Only the two specific Supabase keys were transferred from their owning service;
  privileged values were neither displayed nor written to the checkout.
- Ordinary Cloudflare R2 management works. Account-token discovery still requests
  additional authorization, and user-token permission discovery explicitly rejects
  OAuth. Manual credential provisioning avoids broadening the connection grant.

- Applied the reviewed `mybrain_publishing` migration from revision `37246ee`
  through the migration tool, with bounded lock/statement timeouts. Granted only
  the unique existing account selected by the owner. Verified 11 drafts, 11 legacy
  public projections, one editor, and no media rows. Original entries are unchanged.
- Verified actual production ownership, RLS and effective privileges, including
  Supabase's broader default ACLs. Read-only assertions established anonymous
  draft denial, nonmember private-content/publishing denial, and intended editor
  reads. These database-role checks do not replace a real Auth/browser session.
- Initially committed/pushed the conversion on `astro-blocknote-activation` while
  `main` was still at the original revision. Vercel classified its first Git-triggered deployment
  as Production, unexpectedly. Protection was tightened to **all** URLs and
  independently verified to show Vercel Login before continuing. A separate
  explicit preview (`target: null`) then built successfully from `37246ee`.
- The protected preview passed live original-page content/URL hashes, all 26
  published asset checksums, PSD denial, admin security headers, anonymous API
  denial, and missing/unpublished media denial. It loads no editor bundles on the
  public homepage. Its original seven panels and eleven entries remain intact.
- Initial Vercel builds selected Node 26 from the unbounded package engine despite
  a Node 24 function runtime. The engine range is now bounded to supported Node
  22/24. The next preview from `82029af` explicitly reported the build-version
  change from 26 to 24 and completed successfully, without that adapter warning.

Initial protected acceptance target: revision `82029af1e2e194479197ca157212f66fecf7847c`,
deployment `dpl_5wVeZU8RGYajkdVbtMYwMfauepCZ`, at
`https://my-brain-is-a-goldmine-md8t3blpv-thetextas-projects.vercel.app/admin`.
Only that exact preview and the canonical origin are currently in R2 CORS; the
earlier acceptance preview origin was removed. A one-hour Vercel share capability
was used privately to open the editor in the local acceptance browser; no bypass
token is stored in this repository. For current production acceptance, the owner
must sign in at `https://my-brain-is-a-goldmine.vercel.app/admin` with their normal
Supabase account. Do not substitute
an administrative impersonation or service-role session for that check.

On 2026-11-09, the owner requested merging and pushing `astro-blocknote-activation`
to `main`; it fast-forwarded to `406589c`. The latest observed production deployment
is `dpl_3AyPtVopS6K6RJA9s6RL4MuXNxpF` (`READY`), at
`https://my-brain-is-a-goldmine-jkjoloxn6-thetextas-projects.vercel.app`.
The owner then explicitly approved making production public while retaining
preview/deployment protection. Anonymous checks without cookies or bypass headers
returned actual site content with HTTP 200 on the canonical homepage, HTTP 401
(`Sign in to continue.`) on `/api/admin/posts`, and Vercel login redirects on both
the production deployment-specific URL and the initial acceptance preview URL.
This protection-setting change required no new deployment or promotion.

**Remaining gate:** real sign-in, S3 upload/sealed-byte verification, draft preview,
publish/edit/unpublish and session/concurrency acceptance, plus real embed playback.
Opening production does not establish that these authenticated checks passed.
No shared Worker changes or original retirement occurred; Supabase sign-in,
site-local editorial authorization, RLS, and private storage remain unchanged.

## Configuration

Copy `.env.example` to `.env` locally. Use the same names in the deployment's
environment settings. Never commit values.

| Variable | Purpose |
| --- | --- |
| `SITE_URL` | Exact public origin, e.g. `https://your-site.example`, at build time. Required for custom-domain Host/Origin validation. |
| `PUBLIC_SUPABASE_URL` | Shared Supabase API origin. Browser-visible. |
| `PUBLIC_SUPABASE_ANON_KEY` | Anon/publishable key, never a service-role key. Browser-visible. |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only upload completion attestation; never sent to the editor. |
| `R2_ENDPOINT` | Site credential's R2 S3 endpoint. Server-only. |
| `R2_BUCKET` | Dedicated private site bucket. Server-only. |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | Site-scoped read/write credential for that bucket only. Server-only. |

Vercel's exact `VERCEL_URL` and `VERCEL_PROJECT_PRODUCTION_URL` are also trusted
at build time. Localhost/127.0.0.1 HTTP origins are allowed for development. Do not
replace this with trust for every `*.vercel.app` host or disable origin checks.
Build after changing public variables or trusted origins.

The shared Supabase service-role key is privileged across the instance. It is
used only after server-side identity and site-membership verification to mark
byte-verified media ready. All ordinary draft/publication operations use the
editor's bearer token and database authorization. Keep production credentials in
the host's encrypted environment settings and rotate if exposed.

## Database boundary

`supabase/migrations/202610300001_mybrain_publishing.sql` creates only:

- `mybrain_editors`: site membership, initially empty; accounts cannot grant
  themselves access. An editor of another site has no implicit access here.
- `mybrain_drafts`: private working BlockNote JSON, title, stable legacy identity,
  panel/order metadata, and an optimistic-concurrency revision.
- `mybrain_publications`: public projection only. Saving does not modify it;
  publish atomically copies a saved draft. Hidden rows contain no document/title.
- `mybrain_media`: private upload reservations, immutable key, byte count,
  type, SHA-256, and readiness.
- `mybrain_publication_media`: transactional published-reference tracking.

RLS and explicit grants deny anonymous draft/media/membership access and ordinary
authenticated direct writes. Site-checked RPCs save and publish; publish checks
the expected revision and media readiness. The public media RPC returns a key
only while a currently published entry references that ready object.
Save, publish, and unpublish each advance the revision, so a stale tab cannot
restore a version or media access after another tab unpublishes it. Database-side
document validation also protects direct RPC calls, not just the application API.

This is a **site-local** membership boundary, not a rollout of shared cross-project
authorization. Do not redefine Elliot's `is_admin()` or grant access from another
site's metadata/allowlist. A later approved shared-membership migration can replace
this lookup without changing the document/publication separation.

The migration seeds the eleven original entry IDs, not users or editorial grants.
Apply it once through the approved migration process after target verification,
backup, and schema review. It deliberately fails rather than silently overwriting
existing names. After separate approval, a database administrator grants a known
existing Supabase user membership in `mybrain_editors`. Never put user IDs or
credentials into seed files or browser configuration.

On standalone Node, cold/expired outage reads and incomplete/invalid inventories
return HTTP 503 rather than restoring archival entries. A warm process may serve
only its last successfully read anonymous public text, stripped of media, links
and attributes, for strictly less than five minutes during an outage. Failures
never extend the deadline. Successful live reads observe hidden tombstones before
reusing rendered documents; confirmed hide/delete invalidates the same process's
copy. Other processes may retain the bounded public text as described above.
Drafts, private previews and media authorization never use this cache. Standalone feed responses remain `no-store`. Vercel regeneration returns 503 for degraded reads to avoid caching incomplete pages.
Removing all CMS configuration restores the archived original site; **that is not a safe rollback
after editorial removals**. Roll back code with compatible database/R2 state, and
retain private/public snapshots before a production switch.

## Sessions and document safety

- Email/password uses existing Supabase Auth, with no public registration UI.
- Supabase's browser session transport supplies a bearer token to each editor
  endpoint. The server verifies it with Auth and checks site membership on every
  request. Token refresh does not reload an open draft.
- Writes require JSON and an exact same-origin `Origin` header. APIs do not emit
  permissive CORS headers. Editor pages/APIs are non-cacheable and not frameable.
- Failed saves leave the editor open; stale revisions return HTTP 409 rather than
  overwriting another session's changes. Save is manual; leaving with unsaved
  changes warns before navigation. Keep the tab open after an error.
- The owner selected direct publishing on 2026-11-09. Publish/Update saves the
  current draft if needed and publishes its returned revision; Preview is an
  optional read-only view, not a publishing prerequisite. A failed save stops
  publication. A publication response failure keeps the saved draft and reports
  an uncertain publishing outcome rather than retrying or claiming it is live.
- Existing `updated_at` / `published_at` fields distinguish a draft saved since
  publication after reload. This is timestamp-based status, not a claim that
  content differs byte-for-byte. No schema/RPC or authorization change is required.
- BlockNote JSON is the source of truth. Size/depth/type bounds and an escaped,
  allowlisted semantic renderer prevent arbitrary editor HTML from executing.
  Spotify/VideoPress are the only supported iframe providers. No client-provided
  HTML is stored or trusted for rendering.
- Original HTML is trusted repository-owned archival content. It is not replaced
  by the lossy editor import until an editor deliberately publishes the saved
  replacement. Publish/Update saves latest edits first; Preview remains optional.
- Preview HTML runs in a sandboxed iframe without same-origin privileges. Draft
  image and video reads use short-lived signed capabilities; do not share preview URLs.
  It is a content preview using the public renderer and Tinos font, not a full
  homepage/shell or multi-entry grouping simulation.

## Gallery

Open **Gallery** in `/admin`. Select a thumbnail to preview it, toggle **In gallery**
and **Frontpage**, and describe the image or clip for screen readers. **Frontpage**
also displays the item behind the homepage posts. Filter the contact sheet by
placement or missing descriptions. The original 16 items start in both places.
**Upload media** adds a private file to Media and opens it with **In gallery**
checked and **Frontpage** off. Existing Media uploads can also be selected.

Use **Apply changes** for each item, then **Save draft** to keep the selection
private or **Publish gallery** to update both pages together. Up to 100 items
can be selected. Publishing an empty gallery clears both surfaces. Removing an
item here does not delete the file or affect posts. Bundled assets remain public
static files even if omitted from the selection.

Photos and GIFs use the 20 MiB image limit. Gallery videos use the post codecs
below, up to 100 MiB and **30 seconds**. The server verifies the sealed checksum,
dimensions and video duration on first selection. GIFs have a first-frame still;
videos use the frame displayed when first added. The server converts these to
small WebP posters, kept in the private gallery metadata. Videos loop muted;
published originals may still contain audio. Offscreen, data-saving and
reduced-motion behavior follows the original floating collection.

**Activation:** after target and backup approval apply
`supabase/migrations/202612140001_mybrain_gallery.sql` after the video migration,
then `202612140002_mybrain_gallery_save.sql` before releasing the app. The second
migration scopes saves to the locked gallery row for PostgREST's `safeupdate`
guard. Verify the original selection, private draft,
Frontpage subset, media and poster access and withdrawal on an isolated preview.
No gallery publication means the bundled collection; configured read failures
omit floats and return a temporary error on `/gallery` rather than restoring
removed items. The unconfigured local site still shows the originals.
The gallery and post publication gates are additive: a post can keep a removed
gallery file public and vice versa. Draft and live gallery uses block removal.
Before reverting to a pre-gallery reader, withdraw gallery-only uploads by
publishing an empty selection and account for the old reader displaying the
original set. Retain the migration and media records.

## Video posts

Open **Images, videos and embeds → Upload video**. Choose MP4 (H.264 with
optional AAC audio) or WebM (VP8/VP9 with optional Opus or Vorbis), up to
100 MiB. Use MP4 for the widest browser support. The original plays directly,
without transcoding. Add a descriptive caption in BlockNote. **Preview** plays
the private clip; reopen Preview if its five-minute playback link expires.
Public players use native inline controls and `preload="none"`.

Before release, verify the database target and backup and apply
`supabase/migrations/20261213050203_mybrain_video.sql` after the Media migration.
It preserves the image limit and existing grants. Post publication grants public
access only to matching, ready media in image/video blocks, including nested blocks.
Each full or single-byte-range request checks current publication before reading
R2. No public bucket or new credentials are required. Verify private playback,
public seeking and withdrawal with an approved clip before accepting rollout.
Once video documents exist, keep a video-aware reader during rollback: an
older renderer cannot parse those posts. Preserve originals and saved documents.

## Private R2 uploads

Use a **new dedicated private bucket**, with r2.dev and public custom domains
disabled. Do not reuse another site's bucket or bind this bucket to the shared
Worker. The site always serves published originals through `/media/<uuid>`.
This route and `/gallery-poster/<uuid>` are the anonymous origins for the
optional [shared proxy](#shared-media-delivery).

Configure CORS only for the exact approved site origin and explicitly required
local/preview origins. Allow `PUT`, `GET`, `HEAD` and `Content-Type`; do not use a
wildcard origin. Browser PUTs use a ten-minute signed URL and do not forward the
Supabase token to R2.

1. Authenticate and reserve an ID in the database.
2. Upload the original to private `incoming/<uuid>`.
3. Completion checks the declared byte count. JPEG/PNG/GIF/WebP images are limited
   to 20 MiB, with signature, metadata and 100 million total pixel checks including
   GIF frames. For videos the server checks the container, primary codecs, dimensions
   and a video keyframe before sealing. SVG and unsupported formats are rejected.
4. Seal those bytes at `originals/<uuid>.<extension>` with a create-only write.
   Read back and verify SHA-256 before marking the reservation ready.
5. An old signed PUT can only change the incoming object, never the sealed original.
6. Publication atomically registers references. Anonymous `/media/<uuid>` reads
   check current published references before streaming from private R2; these
    original responses are not cached. The owner separately approved native Astro
    optimization for published images on 2026-11-09: optimized copies use normal
    public caching and may remain accessible after unpublishing. Unpublishing
    denies new original-route reads, not cached optimized copies, downloads already
    held elsewhere, or a previously issued five-minute editor read URL. Private
    draft previews never enter the optimizer. See `image-improvements.md`.

Incoming, sealed, orphaned, and unpublished objects are **not automatically deleted**.
The separately gated Media section can explicitly remove only verified unused,
never-public editor-managed images; videos, uncertain or previously public objects stay
protected. See [the removal boundary and activation handoff](media-library.md).
Reservations preserve IDs, sizes, keys, and checksums for recovery. If completion
fails, retain the open draft and reservation; retry the completion endpoint with
the same ID, or retry the upload. A browser reload does not automatically resume
an in-flight upload. Cleanup, retention policies, and migration to a separate
published delivery bucket/Worker require a separately reviewed operation.

## Shared media delivery

The default is local delivery. With `MYBRAIN_SHARED_MEDIA=1` at build and
runtime, public pages on `https://my-brain-is-a-goldmine.vercel.app` prefix
uploaded media and gallery poster paths with
`https://media.dextery.dev/mybrain`. The shared `dextery-assets`
Worker fetches the same path from this site's canonical origin without cookies,
authorization or caching. Keep both site endpoints serving directly to avoid
a redirect loop. Existing links, document paths, preview hosts, signed editor
reads, bundled artwork and external embeds stay unchanged. Astro still creates
and caches responsive derivatives of published stills as described above.

Rollout needs separate approval. Publish and verify the infrastructure Worker
first. Compare a known public original and poster with their proxied versions,
including HEAD, video seeking (206/416), `no-store` and private/withdrawn
denials. Only then enable the production variable and redeploy. Check the feed,
viewer, gallery and a private preview; confirm withdrawal denies the original
on both hosts. To roll back, restore the previous site deployment or unset the
variable and rebuild before rolling back the Worker. No object copy, database
migration or change to bucket access is needed.

## Production activation checklist

1. Confirm the repository/hosting project and exact canonical/preview origins.
2. Review the SQL and isolated role tests; verify no conflicting `mybrain_*`
   objects and back up the intended database.
3. Obtain approval to apply the migration and separately grant the intended
   account membership. Verify nonmembers/other-site admins remain denied.
4. Obtain approval to provision the private bucket, scoped credential, and narrow
   CORS. Verify public access is disabled. No shared Worker change is required.
5. Configure public and server-only environment values, then build a preview.
6. Verify original-route fidelity; use a real authorized account to save a draft,
   confirm anonymous draft/media denial, upload a real image, publish, read back
   identical bytes, edit without publishing, unpublish, and verify original-route
   access is revoked. Previously optimized copies may remain natively cached.
7. Verify real embed playback, logout/expired-session behavior, and concurrent
   edit conflicts. Browser fixtures do not replace these acceptance checks.
8. Only after approval promote/deploy. Keep database/R2 backups and the compatible
   rollback build; do not remove the old content, originals, or grants implicitly.
