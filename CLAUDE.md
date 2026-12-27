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
  place a page's title, description, label or sub-items are written down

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
- The index (`nav.nav`) is a fixed vertical list on the right, becoming a top
  bar at ≤860px. The current page's entry is marked `aria-current="page"` at
  build time; `main.js`'s scroll-spy writes `true` within a page. CSS matches
  on the attribute's presence, so neither needs to know about the other.
- The home page carries a second list, the **Contents** section
  (`ol.contents`, `src/overview.html`): six numbered subjects, each with a
  gloss and, in the margin, the page or pages it lives on. It is *not*
  generated from `PAGES` and it is not the nav — the nav points at pages,
  this points at subjects, and one subject can span four pages or none. Two
  of the six have no page yet and say so instead of linking. Entries 02 and
  03 also carry `ul.entry__parts`, the named work inside the page, deep-linked
  — the same three names the nav's `subs` render, written a second time.
  **Adding or renaming a page or a sub-item means editing this list by
  hand**, including the `6 sections, 4 written` count in its head; `--check`
  proves every link resolves but cannot know the list is complete.
- The sheet is still: the motion budget is spent in the sky. The one
  exception is the **deck** on the Painting in AI page (`.deck`), which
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
- Output is flat at the repo root and every path is **relative with no leading
  slash**. Pretty URLs (`appdev/index.html`) would break both `media/` hrefs,
  the stylesheet, the script and every nav link.
- Old inbound links like `/#toolselection` are forwarded by a small inline
  script in the home page's `<head>` — a fragment never reaches the server, so
  that is the only place it can be answered.

## Previewing

Serve over HTTP, not `file://` — the ToolSelection figures are fetched from
`raw.githubusercontent.com` and are CORS-blocked from a `null` origin.

```
python3 -m http.server 8731
```
