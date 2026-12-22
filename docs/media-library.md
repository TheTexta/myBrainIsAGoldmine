# Media library — inspection with file removal disabled by default

The legacy catalogue in the authenticated `/admin` **Media** section inventories
every row in this site's `mybrain_media` upload catalogue. It does not scan or delete bundled artwork,
repository assets, external images, Spotify/VideoPress embeds, or unregistered
bucket objects. It never treats “no current public reference” as proof of safety.
An empty successful inventory explicitly says **No files uploaded yet**.

## Shared media for posts

When Shared media is enabled, open **Images, videos and embeds** in a post to
upload a JPEG, PNG, GIF or WebP up to 20 MiB, or a MP4, WebM, MOV or MKV video
up to 10 GiB and 30 minutes. Videos transfer directly to storage in resumable
parts. To continue after a pause or an interrupted transfer, open the **Shared
media library**, choose **Resume upload** on the pending file, and reselect the
same original. The uploader checks the file fingerprint and skips confirmed
parts. **Retry processing** restarts a failed processing job without uploading
the original again. The library refreshes while visible files are processing.

Choose **Insert** on a ready library file to reuse it in another post. Shared
videos show a file label while writing; **Preview** plays them with the draft
copy. The Media workspace also offers private playback and transfer recovery.
Preview uses temporary read URLs. Reopen it if an expired link stops playing.
Shared files are not eligible for permanent deletion in this workspace.

### Activation and withdrawal

Apply the site migration `202612210001_mybrain_shared_post_media.sql` after the
gallery migration. Configure server-only `DEXTERY_MEDIA_ORIGIN` (canonical HTTPS
API origin) and `DEXTERY_MEDIA_TOKEN` (the `mybrain` project bearer), along with
the existing Supabase service-role configuration. Confirm the upstream `mybrain`
processor accepts the stated formats with a 10 GiB upload ceiling and a 1,800
second duration ceiling. Enable with `DEXTERY_MEDIA_ENABLED=true` only after
verifying the authorized integration. See the shared `media-api.md` contract in
`dextery-infrastructure`. The SDK pin is `95a4794` from `sdk/video/client`;
the client copy adds the site session transport and a lint annotation.

Drafts save only a stable media identity. Publish/Update requires ready files
and grants a unique reference for that publication. A successful commit retires
the previous placement; Unpublish removes the public post and retires its
placement without removing the file or other posts' references. Cached public
image derivatives retain their existing independent lifetime.

If a withdrawal cannot be confirmed, the post's public projection still
changes and the Media workspace's **Check media withdrawals** action retries
the pending references. A failed publish normally releases its staged
references; after a process interruption, this same action can clear abandoned
operations after five minutes. This requires the shared integration and project
credentials to remain available. Disable the flag after finishing withdrawals
if retiring the integration; files in already-published snapshots continue to
play. Existing `/media/:id`, `/gallery-poster/:id`, and gallery uploads retain
their delivery and authorization paths. Gallery videos remain limited to 30
seconds; shared post files cannot be added to the gallery.

Test the enabled path with `MYBRAIN_E2E_SHARED=1 npm run test:e2e -- tests/e2e/shared-media.spec.ts`
using local Chromium and `ffmpeg`. The fixture uses the committed synthetic
clip to serve HLS on loopback. `npm run test:db` covers service-role execution
and the public projection; `npm run test:unit` covers render and proxy boundaries.

No production inventory was read for this implementation. The local protocol
double starts with zero uploads and the isolated migration has no seeded uploads;
these are not evidence that production is empty.

## Inspection and removal

Each row includes UUID, MIME type, size, upload/publication/removal state, saved
draft/publication uses, original/incoming keys, checksum, creation time and
revision. **Inspect image** and **Inspect video** use a private short-lived read URL,
never the public optimizer. Search by entry title, file ID, object key or type.
Video playback is opt-in. **Show previews** requests up to eight ready, active images at a time through the
same authenticated endpoint. Select a thumbnail to reach its inventory row.
Deleted rows remain visible as content-free storage audits.

Videos are inspection-only. **Remove permanently** appears only for an otherwise verified unused image:

- Site ownership was established by the byte-verifying server after both newly
  reserved canonical keys were observed absent. An old/orphaned pre-existing key
  is not adopted or overwritten. A non-secret endpoint/bucket fingerprint binds
  that attestation to its storage target; changing configuration cannot authorize
  removal from another bucket.
- It is ready, checksum-attested, and has **never** been publicly referenced.
- Neither the gallery draft nor its live selection references the upload. The
  inventory and claim share this check under the media-reference lock. Finishing
  removal also clears private gallery metadata and any unpublished still frame.
- Every saved draft and publication document/reference is inspected, including
  nested images, download/inline links, absolute URLs and encoded UUIDs.
  This schema has no separate saved draft-history table. Deletion of a post
  removes its sole working version; private deletion audits contain no document.
  If history or another reference source is added later, update the guards and
  coverage tests before enabling cleanup for that schema.
- No completion job is running or unresolved. Failed/lost completion requests
  preserve their job record rather than pretending no work remains.
- The tracked write capability has expired. Its signing date is fixed before
  the database lease is recorded; a delayed signer cannot extend its lifetime.
- Keys and checksums are complete/canonical. Malformed/ambiguous saved reference
  information blocks cleanup rather than relying on an incomplete scan.

The shared review dialog identifies the exact image UUID and explains
irreversibility. The protected same-origin JSON DELETE also verifies the UUID
confirmation and expected inventory revision. A site-checked RPC obtains the
same reference lock as all draft/publication writers, rechecks eligibility and
claims the row. It then prevents new saved references, upload capabilities and
completion jobs for that identity. The server verifies original bytes against
size, MIME and SHA-256, inspects the incoming key, removes exactly those owned
objects and verifies absence. Storage retries are disabled for this destructive
client. Only the service-role attestation RPC can finalize the removal audit.
Both existing objects must have fresh ETags before either is deleted. The original
ETag is pinned from its checksum-verified GET and the incoming ETag from its HEAD;
each DELETE sends that exact value as `IfMatch`. Missing ETags prevent all deletion.
A changed version/precondition failure is never retried or downgraded to an
unconditional removal; partial outcomes remain protected for operator review.

An uncertain/partial storage or database result leaves the row quarantined as
`deleting`. **Never automatically retry, release the claim, remove the remaining
object or mark it complete.** Refresh reconciles status; unresolved claims/jobs
need separately approved operator inspection. Other files and shared uses remain
untouched. Post deletion itself never removes any media.

## Derivative boundary

The dedicated private R2 bucket stores incoming uploads and sealed originals,
not managed native-image variants. A tracked never-public image has no application
public/native derivatives: private inspection and draft previews bypass Astro's
optimizer, and public original reads require a live publication.

Any previously public image is protected indefinitely here because Astro/Vercel
native derivatives have independent public caches and no complete
inventory/purge capability in this application. Pre-migration uploads are also
protected by default because their historical ownership, jobs, capabilities and
derivatives cannot be reconstructed safely. There is no “force”, guessed purge,
automatic orphan sweep or bundled/external-file removal.

## Migration and activation handoff

Apply `20261213050202_mybrain_media_removal.sql` only after
`20261213050201_mybrain_delete_posts.sql`, through the separately approved
review/backup/migration procedure. These unreleased versions were renamed to
avoid another site's migration-number collisions.
All changes are site-local; no shared authorization or Worker changes occur.

**The removal gate defaults closed.** Inspection and new job/ownership tracking
can be deployed while removal stays disabled. Before separately approving cleanup:

1. Review target, backup, current schema/reference sources and dedicated bucket
   ownership. Confirm the credential can inspect/delete only this site's objects.
2. Deploy compatible upload/job/reference-guard code. Retire/drain all older
   application instances and deployment URLs that can complete uploads without
   these job records. Do not mix old byte writers with enabled cleanup.
3. Verify real site membership denial, capability expiration, job accounting,
   unused/shared/history protection, storage permissions and derivative boundaries
   on an explicitly approved synthetic acceptance target. Local doubles do not
   establish real R2 behavior. Include provider acceptance of conditional DELETE
   `IfMatch` and rejection of a changed ETag; never substitute unconditional DELETE.
4. Only with separate owner approval enable
   `mybrain_private.media_removal_control.enabled` for its singleton row. The
   migration intentionally does not do this. The application/ordinary editor
   cannot toggle the gate. Re-disable it before any incompatible rollback.

Never backfill `ownership_verified=true` or `ever_public=false` on old records
merely because they currently appear unused. Retain jobs, immutable UUID/key
reservations and audit rows. Native caches, external downloads, previously issued
private read URLs and database backups retain their independent lifetimes.

## Local evidence commands

- `npm run verify -- --fast`: checks and unit tests; no build/install/live access.
- `npm run test:db`: all migrations plus disposable PostgreSQL authorization,
  reference/job/lease tests and real concurrent claim/reference ordering.
- `MYBRAIN_E2E_DEV=1 MYBRAIN_E2E_PORT=14323 node node_modules/@playwright/test/cli.js test tests/e2e/media.spec.ts tests/e2e/deletion.spec.ts`:
  no-build desktop/mobile loopback fixtures. Estimate free disk first; outputs
  remain ignored under `.verify/`, `test-results/` and `.impeccable/review/`.

The synthetic fixtures exercise key-specific byte deletion, cancellation,
protected uses/unknown history/jobs, authorization/origin/revision denial and
partial failure without retry. They never contact production or delete real data.

### Recorded local verification — 2026-12-13

- Astro/TypeScript: zero errors/warnings, with the existing deprecated
  `BeforeUnloadEvent.returnValue` hint.
- Unit tests: **79 passed** across 14 files.
- Disposable PostgreSQL: all three migrations, authorization/reference/job/lease
  assertions, two post save/delete orderings and two media claim/reference
  orderings passed. The cleanup gate was enabled only in that disposable database.
- Development-mode Chromium fixtures: **18 passed** across desktop (1440px) and
  mobile (390px), including existing post-deletion regressions. Fresh screenshots
  were inspected for both layouts; keyboard confirmation/cancellation, focus
  restoration and mobile overflow were checked.
- Mechanical interface detector and `git diff --check`: no findings.
- No build, install, push, deployment, real Auth/R2 acceptance, production read or
  real deletion. Free disk was approximately 2.1 GiB before the final browser run;
  no build output was generated. Only explicitly owned ignored review/log files
  were cleaned; pre-existing ignored products and shared dependencies were left alone.

### Focused follow-up — 2026-12-13

Restored the selected strictly-under-five-minute public text-only outage copy,
with same-process hide/delete invalidation and documented other-process bounds.
Private/media denial does not use that copy. Added mandatory pinned `IfMatch`
on both object deletions, including missing-ETag and changed-version regressions.
Only object-not-found 404s count as missing. An incoming key absent from the
review is checked again at finalization, never sent to DELETE.
Both unreleased migrations were renumbered as above with byte-identical SQL.

Offline checks: **88 unit tests**, isolated DB/real concurrency suite and **20**
desktop/mobile loopback checks passed; TypeScript/diff/interface checks passed
with only the existing beforeunload deprecation hint. No build, install, live
provider access, deployment or real deletion occurred. About 2.9 GiB was free
before the no-build browser run.
