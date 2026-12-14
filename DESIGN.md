---
name: My brain is a goldmine
description: Handmade public presentation, 4px site layout, and vendor-styled BlockNote.
colors:
  public-black: "rgb(0, 0, 0)"
  public-white: "rgb(255, 255, 255)"
  public-ink: "#181818"
  admin-ink: "#000"
  admin-canvas: "#fff"
  admin-paper: "#fff"
  admin-control-border: "#000"
  admin-control-hover: "#e9e9e9"
  admin-muted: "#585858"
  admin-focus: "#000"
  admin-dark-canvas: "#000"
  admin-dark-ink: "#ebebeb"
typography:
  public-writing:
    fontFamily: '"Tinos", serif'
    fontSize: "18px"
    fontWeight: 400
  public-writing-mobile:
    fontFamily: '"Tinos", serif'
    fontSize: "15px"
  public-header:
    fontFamily: '"TDAText", monospace'
    fontSize: "30px"
  public-header-mobile:
    fontFamily: '"TDAText", monospace'
    fontSize: "30px"
  public-gallery-back:
    fontFamily: '"TDAText", monospace'
    fontSize: "20px"
    fontWeight: 400
  public-heading-and-link:
    fontFamily: "inherit"
    fontSize: "32px"
  public-footer:
    fontFamily: "inherit"
    fontSize: "1rem"
  admin-ui:
    fontFamily: '"CMS Text", system-ui, sans-serif'
    fontSize: "1rem"
  admin-heading:
    fontFamily: '"CMS Display", system-ui, sans-serif'
    fontSize: "1.5rem"
  admin-title:
    fontFamily: '"CMS Display", system-ui, sans-serif'
    fontSize: "clamp(1.25rem, 2vw, 1.75rem)"
  admin-detail:
    fontFamily: '"CMS Text", system-ui, sans-serif'
    fontSize: ".875rem"
rounded:
  admin-control: "0"
spacing:
  public-panel-padding: "0"
  public-paragraph-margin: "2rem"
  public-panel-padding-mobile: "0 .25rem"
components:
  public-writing-panel:
    backgroundColor: "{colors.public-white}"
    textColor: "{colors.public-ink}"
    padding: "{spacing.public-panel-padding}"
    width: "660px"
  admin-button:
    backgroundColor: "{colors.admin-paper}"
    textColor: "{colors.admin-ink}"
    rounded: "{rounded.admin-control}"
    padding: ".625rem 1rem"
  admin-button-primary:
    backgroundColor: "{colors.admin-ink}"
    textColor: "{colors.admin-paper}"
    rounded: "{rounded.admin-control}"
    padding: ".625rem 1rem"
  admin-input:
    backgroundColor: "{colors.admin-paper}"
    textColor: "{colors.admin-ink}"
    rounded: "{rounded.admin-control}"
    padding: ".5rem .75rem"
---

# Design System: My brain is a goldmine

## Overview

This records the implementation, not a replacement identity. The public site
retains its handmade black-and-white presentation, glitter, Tinos writing,
collage imagery, original language, and playful interactions.
The owner's latest material choice replaces black post bodies with supplied white
recycled-paper texture and black multiply-blended ink; it does not change artwork panels.

The publishing editor is a separate working surface. Its shared CMS controls and
familiar BlockNote controls do not redefine the public site. Product constraints
remain in `PRODUCT.md`; editor strategy is in `.impeccable/surfaces/admin.md`.

## Colors

Public writing uses near-black `#181818` text on borderless paper-textured white panels over
repeating glitter. `src/assets/textures/white-recycle-paper-texture.jpg` is the
owner-supplied 3000px source, preserved byte-for-byte; native Astro produces a
1320px WebP displayed at a 660px texture period. Each post isolates its ink blend.
Text-only direct children use multiply; media-containing blocks/images/embeds do
not. Prose links and focus outlines are black; text selection is white on black.
The owner's final CRT direction places a transparent, viewport-fixed spatial mask
above all homepage content, including the image viewer. Its scanlines/RGB phosphors
and slight pattern curvature stay screen-locked while assets scroll beneath them.
It does not capture, blur, or warp DOM content. Current strength was accepted after
the overlay change. No bloom, added noise, or extra flicker is introduced. The
original glitter retains its animation and 400px tiling; artwork routes and admin
have no CRT. Mallory's supplied photos, GIF, and silent clip introduce their own
source colours behind posts; the Pinterest placeholders are retired.
Artwork panels and image frames retain their borders. Existing artwork supplies
its own colors. Do not recolor media.

Admin uses the pinned `src/lib/shared-cms/workspace.css` tokens. Account offers
System, Light and Dark. Focus uses the current ink; alerts use the CMS danger color.

## Typography

Public writing uses Tinos regular, with existing bold/italic variants, reducing
to 15px at 480px and below. Intentional paragraph/break spacing is doubled;
automatic line wrapping keeps its normal leading. The shared site heading is
one unbroken line using the owner's `text-3xl sm:text-6xl lg:text-7xl xl:text-8xl`
scale. Post `h1` elements use the local `text-4xl` edit. The owner explicitly chose to push the local removal
of automatic title fitting as-is; narrow/real-font overflow remains an accepted
release exception. Regression tests preserve the chosen responsive scale rather
than asserting automatic fitting. Its face is now self-hosted TDAText regular,
also used by the gallery's Back to posts button at 20px. The unmodified font and
OFL license live under `public/fonts/tdatext/`; no runtime GitHub font fetch is used.
The public footer, writing and artwork lettering are unchanged.
Post titles keep normal wrapping. Paper writing selection is
black background/white text; the surrounding dark presentation keeps white/black selection.

Admin uses Red Hat Text and Red Hat Display from the shared CMS pin.
Typography is not forced onto the 4px layout scale. BlockNote retains its supplied
editing typography, spacing, and controls, using its theme prop. The content-only
preview loads public CSS and Tinos; it does not reproduce the whole homepage.

## Layout

Preserve public page compositions and local overrides. Centered writing panels
are 660px border-box, switching to 70vw rounded down to 4px at 660px and below.
Each entry has its own paper panel, rather than grouping several entries on one
sheet. Panels retain zero outer margins; the transparent parent uses flex centering,
the latest local `gap-32` between posts (128px) and `pt-16` before the first (64px). These spaces reveal
sparkles; the paper variable/background is local to each panel, never the body/feed.
The owner explicitly kept the later local `p-0` edit: desktop post padding is zero,
and the existing mobile `px-1` override retains 4px horizontal padding.
Post headings, paragraphs and top-level lists share a 1rem horizontal margin.
List text uses a further 1.5rem hanging indent for markers. The introductory
artwork panel retains its different box-sizing/centering, with the owner's local
padding removal preserved too.
Shared images normally use 90% width; collage rules remain local.

Admin uses a `minmax(15rem, 22%)` entry column and flexible writing area. Below
48rem, entries precede the editor without stretching the collapsed picker
into empty space. Account holds the site link, appearance and sign-out.
Save and Publish/Update share a two-column action row; Unpublish is directly visible
below them, not inside a dropdown. Controls retain at least 44px touch targets, and
insertion tools use a native disclosure. The inventory collapses after selection
and can be reopened explicitly. No vendor editor geometry is overridden.

## Elevation & Depth

The root canvas is solid black so overscroll does not inherit a paper-coloured
underlay. Page-specific backgrounds remain on the body and paper stays on posts.
Body isolation keeps negative-z floating media above the body's own background,
without transforms or a new positioning container that would move the cat/CRT.
Public pages also declare a black browser theme and dark color scheme, without
changing the explicitly white post paper or the admin's independent appearance.
When the active homepage CRT is a direct body child, a vertical-only document clip
keeps it off the exposed overscroll canvas. Its horizontal expansion preserves
the existing header overflow. No transform or new fixed-position containing block
is added; moving the canvas into the native viewer disengages the body clip.

Shared public/admin styles use borders instead of shadows. Public depth comes
from original layered imagery, blend modes, glitter, and the footer fade.
BlockNote's supplied interface styling remains separately scoped.

Homepage stacking is glitter, document-sized floating-image layer, native writing/
cat/controls, then the viewport CRT overlay. The floating photographs use small,
uncropped, borderless rectangles; they do not become post/gallery content. They
bounce outside post rectangles and along full-document edges, never viewport
edges on scroll. Native Astro handles their responsive delivery. Ordinary page
compositing moves the CRT into open native dialogs to stay above them without input capture.
Glitter parallax moves the sparkle texture at two-thirds scroll speed, while posts
and floats keep normal scrolling and the CRT stays screen-locked. Apply only a
background-position offset, not a transform on content; reduced motion opts out.

## Shapes

Post panels are borderless; artwork panels, links, and images retain solid borders.
The viewer X is unboxed, with a square keyboard-focus outline. Admin buttons and inputs
have square corners and shared 1px borders. Site-owned artwork offsets and borders use
the 4px scale. Do not impose it on third-party editor UI or distort image
aspect ratios to make intrinsic dimensions land on that scale.

## Components

Public header wording and optional navigation action are preserved. Large links
retain glitter hover; the footer credit is a smaller borderless exception.
The header action, gallery Back button, and viewer X use black backgrounds and
white foregrounds, inverting instantly on hover and keyboard focus. The Back
button has no border, underline, or boxed focus outline; its fill inversion is
the focus indication. Footer markup and styling retain their previous treatment.
Published prose links are inline and underlined. Cat toggles, mirror layers,
image swaps, and GIF dimensions are individual artwork behavior, not tokens for
new components.

The operational editor keeps a plain writing surface, neutral controls, visible
focus outlines, entry selection, and explicit save/publication status. Save draft
is private and secondary. Publish/Update is the primary action and saves latest
edits before publishing directly. Write/Preview switches the content view;
previewing never saves and is not a prerequisite for publication. Unpublish is a
directly visible secondary button; confirmation and the save-before-unpublish
safeguard remain. No automatic background saving or BlockNote CSS overrides are added.

Post images open a native fullscreen dialog with only the enlarged image and a
single X close button. Black/white and square 4px geometry match the site; the
close control inverts on hover. Escape/X restores focus and scroll. Mobile viewer
inset is also half desktop (8px/16px). GIFs remain animated; no arrows, counter, or
caption bar are added. Cat and artwork navigation do not open the viewer. The cat
is a labeled native toggle with a pointer cursor in both states, explicitly anchored
at the left edge independently of centered post alignment.

## Do's and Don'ts

- Do use original pages and asset checksums as fidelity references.
- Do isolate editor styling from public presentation.
- Do retain page-specific layout and interaction exceptions.
- Don't substitute a new identity, palette ramp, or typography system.
- Don't silently replace live content with a lossy editor import.
- Don't promote legacy accessibility/geometry quirks into new component rules.

## Styling implementation

Tailwind v4 runs through `@tailwindcss/vite`. `src/styles/tailwind.css` imports
the theme and utilities without Preflight, so no broad reset changes original
prose defaults or BlockNote/Mantine. Repeated semantic rules use Tailwind
`@apply`; isolated artwork geometry remains ordinary CSS.

Site-owned spacing and fixed dimensions use integer steps of `--spacing: .25rem`
(4px at the default root size). Public site borders use 4px, or zero when absent.
Fluid artwork offsets use CSS `round()` with that same step rather than being
replaced by fixed desktop coordinates. Full-size anchors, centering, image aspect
ratios, typography, and third-party player/editor internals remain proportional.

`src/styles/public.css` is emitted as a shared URL for both live public pages and
sandboxed draft previews. `/style.css` remains an untouched archival asset and is
not loaded by either. `src/lib/shared-cms/workspace.css` supplies the admin
theme and controls. Host rules in `src/styles/admin.css` target the layout; never add
`.bn-*` / `.mantine-*` overrides, global control rules, or a custom BlockNote theme
to force the editor onto the site scale. Tailwind needs no BlockNote adapter or
compatibility switch. The supplied Mantine view remains in use.

Public still-image variants use native Astro `Image` / `getImage()`; no global
Astro responsive styles override the Tailwind artwork rules. Intrinsic image
attributes plus `height: auto` preserve aspect ratios. Cafe/collage backgrounds
use responsive CSS `image-set()` sources without changing their compositions.
GIFs remain original. Optimization changes delivery, not BlockNote styling or
stored content; see `docs/image-improvements.md` for caching and privacy boundaries.

`test:visual` compares reviewed full-page screenshots in
`tests/fixtures/tailwind-visuals/`, retaining full-page comparison artifacts against
the original Git revision as historical evidence. To deliberately create new
styling snapshots, run `npm run test:visual -- --update-baseline`, inspect all
eight desktop/mobile captures, then rerun without that flag. Never regenerate
`tests/fixtures/legacy.json` from the current app to accept a styling change.

Sources: `src/styles/`, `src/layouts/SiteLayout.astro`, shared public
components/pages, and `src/components/admin/`. Original reference: `public/style.css`.
