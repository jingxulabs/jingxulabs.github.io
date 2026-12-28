# JingWeb

Jing Xu's personal site. Static, hand-written, served by GitHub Pages from the
root of `main` at https://jingxulabs.github.io/ — there is no Action and no
deploy step beyond `git push`.

## The pages are generated — edit `src/`, not the root `.html`

```
python3 build.py          render every page into the repo root
python3 build.py --check   verify the rendered pages without writing
```

Ten pages share one head, one index and one close, so those live once in
`src/` and are stamped into each page by `build.py`. **Never edit
`index.html`, `experimentations.html`, `appdev.html`, `posts.html`,
`questions.html`, `reading.html`, `techjokes.html`, `painting.html`,
`contact.html` or `404.html` directly** — the next build overwrites them.
Edit the partial and rebuild.

- `src/_layout.html` — the shell, with `{{...}}` slots
- `src/_hero.html` — the home page's full sky; the short band is generated
- `src/_close_*.html` — the night close, in parts
- `src/<slug>.html` — one page's sections, verbatim
- `PAGES` in `build.py` — the manifest the nav is rendered from, and the only
  place a page's title, description, label, group or sub-items are written
  down, and its order here is the index's order. A label is escaped at
  render time, so `&` is written plainly here. Labels are **Title Case**;
  product names (ToolSelection, HumanizedAI, The Game Of Life) keep their
  own spelling, and a label must not drift from the heading of the page it
  opens — renaming one means renaming both

`styles.css` and `main.js` are hand-edited as normal. Their `?v=` query is a
content hash stamped by the build, so **do not bump it by hand**; `--check`
fails if a committed page points at a stale hash.

Run `python3 build.py --check` before committing. It proves every link
resolves, every id is unique per page, every fragment the original single
page answered is still answered, and exactly one page carries the full
hero.

## Shape

- Three registers: the night **sky** (hero or short band), the **paper** sheet
  (`main > .measured`, ruled down the left margin), and the night **close**.
- The night is a gradient, not one colour: four stops in `:root`
  (`--night-zenith` … `--night-haze`) and one gradient per night surface
  (`--sky-grad`, `--band-grad`, `--close-grad`). The starfield canvas is
  opaque and covers `.sky`'s background, so `main.js` reads those four
  stops with `getComputedStyle` and rebuilds the sky's gradient itself —
  **retune the night in `styles.css`; never hard-code a night colour in
  `main.js`.**
- **The close is the Contact page, repeated.** Every page ends on the same
  heading, the same name and the same four links, over the same shore: a
  reader meets the index from any page and the way to reach him is always at
  the foot of the one they are on. Only the Contact page carries the
  `id="contact"` landmark, because only one page can. There is no colophon
  under the links and no `--close-quiet` variant any more; `_close_sechead`
  is unconditional in `render_close`.
- The index (`nav.nav`) is a fixed vertical list on the right, becoming a top
  bar at ≤860px. The current page's entry is marked `aria-current="page"` at
  build time; `main.js`'s scroll-spy writes `true` within a page. CSS matches
  on the attribute's presence, so neither needs to know about the other.
- The index has two levels and three kinds of entry. A page is a link. A
  `subs` entry is a place *inside* the page above it, so it is a fragment
  there. A `group` is a heading with no page of its own (`Essays & Speaking`,
  `The Cabinet of Curiosity`) that the pages naming it hang under: it is a
  `p.nav__group`, never a link, because there is nothing to open. Pages
  sharing a group must be **consecutive in `PAGES`** — the heading is emitted
  when the value changes, so splitting a group prints it twice.
  - The two indented kinds are not interchangeable, and `nav__page` is what
    tells them apart. The narrow bar drops the hierarchy: group headings and
    `subs` fragments are hidden, but a grouped page is still a page and stays
    in the row. Hide it and five of the nine become unreachable on a phone.
  - The bar wraps (`flex-wrap`). Nine names have never fitted one row at
    phone width; before, the last of them was clipped against the edge with
    no way to reach it.
- The close ends in **the sea** (`src/_close_sea.html`, `.sea`): a canvas
  shore, run by the last module in `main.js`. A swell lifts out of the dark,
  steepens, breaks a little over a third of the way down and runs up the sand
  as a film of foam that drains back and leaves the sand wet. Every few
  waves one carries a shell in and sets it above the waterline, it tips
  open, and a crab comes out and walks off sideways into the dark at the
  left; the sea takes the empty shell back, and a few seconds later it
  happens again. **One shell and one crab at a time** — `sendShell` sends
  nothing while either is still in play, and an empty shell whose crab has
  gone floats off on its own if no wash reaches it first, because otherwise
  the loop stalls on it. None of it is keyframed: a wave gets a speed, a
  reach, a shape and a blue at birth, and the shell is left wherever that
  wash stopped, which is somewhere new every turn. Five rules:
  - **No colour in `main.js`.** The thirteen tones (`--sea-deep` … `--crab`,
    `--wave-1` … `--wave-5`) are read from `styles.css` with
    `getComputedStyle`, like the starfield's four night stops. Retune the
    sea there. The one thing computed is a wave's crest, its own blue mixed
    toward `--sea-lit`.
  - **The first shell lands inside two seconds and the crab is out by
    three.** `sendShell` does not wait for the next wave, it sends one
    already four fifths of the way through its run in. A foot-of-the-page
    animation that takes ten seconds to do anything is watched by nobody.
  - **The figure dissolves at both ends.** The top is open water becoming
    night, the bottom is the close's own edge, which on a window taller than
    the page meets the root's flat night. One mask over the whole figure gets
    both, and it covers the still as well as the canvas so the two never
    disagree about where the sea ends.
  - **Nothing bright right of about 0.52 of the width.** The index is fixed
    over that band and foam is the brightest thing on the site, so the field
    is erased on a long horizontal gradient inside the canvas rather than
    composed around.
  - **No ruled horizontals.** The sand is clipped to a curved waterline and
    the still's beach is a path, for the reason the old ice drew every shape
    to y=240: a flat edge across the full width is a line, not a shoreline.
  `.sea` carries a **still** (`.sea__still` plus `.sea__cast`) for readers
  with no script and for `prefers-reduced-motion`. `main.js` sets `data-live`
  on the figure once the canvas is actually painting, and that is what puts
  the still away: an attribute rather than a `scripting` query, because only
  the script knows the instant it started. The water half stretches and the
  shell and crab do not, which is why they are two elements.
  `.contact`'s bottom padding is not air under a last line: every term of it
  is a little over the matching term of `.sea`'s own height, so the links
  clear the water at every window rather than only at the one it was
  eyeballed at. Shrink it and the last link lands in the surf.
- The sheet is still: the motion budget is spent in the sky. The one
  exception is the **deck** on the 2027 Calendar Painted in AI page
  (`src/painting.html`, `.deck`), which
  plays on its own until the reader presses Pause — or any other control,
  since asking for a plate is asking to look at it. Pause keeps its name in
  both states and says which one it is in with ink and `aria-pressed`,
  rather than relabelling itself Play. The deck also stands down while off
  screen or in a background tab, which are the two holds the reader cannot
  see and so the two that never touch the button. It deliberately does
  **not** hold on hover: the deck fills most of a desktop window, so that
  read as a slideshow that never turned. Its two durations
  (`--deck-hold`, `--deck-fade`) live in `styles.css` and `main.js` reads
  them off the element, so **retune the deck there, not in the script.**
  Only the first plate carries a `src`; the rest carry `data-src` and are
  fetched two ahead, and a turn waits on the next file rather than showing
  an empty frame — which is also why `@media (scripting: none)` shows the
  first plate alone, with no CSS cycle behind it. The bar under it is built
  by the script, so a deck that cannot be turned has no inert controls.
- The deck is a **calendar**: twelve plates in `src/painting.html`, in
  order, each placarded with its month in `.deck__plateno`. The graduations'
  labels are read from that element, so a plate's month is written down once.
  Nine scenes, three of them asked for twice, with each month given the
  plate that already suited it. Changing the count means the count in the
  section head, the rail note, the `aria-label` and the page's `description`
  in `PAGES`. A plate taller than it is wide carries
  `deck__plate--upright`, which keeps the frame from growing to meet it.
- **Posts carry their own text.** `src/posts.html` holds each LinkedIn post
  in full, in the author's own words and with the author's own line breaks:
  those breaks are not wrapping, they are the shape of the argument, so they
  are kept as `<br>` and a run of numbered or bulleted lines becomes a list.
  The LinkedIn link stays under each entry, demoted, because the thread under
  a post is the one part that cannot be reprinted. The count in the section
  head is written down in the page, not derived.
- Output is flat at the repo root and every path is **relative with no leading
  slash**. Pretty URLs (`appdev/index.html`) would break both `media/` hrefs,
  the stylesheet, the script and every nav link.
- Old inbound links like `/#toolselection` are forwarded by a small inline
  script in the home page's `<head>` — a fragment never reaches the server, so
  that is the only place it can be answered.

## Counting visits

Pages serves no logs and the repo's Insights > Traffic tab counts views of
the *repository*, not of the site, so a visit can only be counted from the
browser. `GOATCOUNTER` in `build.py` holds the GoatCounter site code and is
the only place it is written down; `render_analytics` stamps one async tag
into every page's `{{analytics}}` slot, and an empty string emits nothing at
all. No cookie, no stored id, so no consent banner, and the script counts
nothing from `localhost` or `file://`, which keeps the preview server out of
the numbers. The dashboard is at `<code>.goatcounter.com`.

## Previewing

Serve over HTTP, not `file://` — the ToolSelection figures are fetched from
`raw.githubusercontent.com` and are CORS-blocked from a `null` origin.

```
python3 -m http.server 8731
```
