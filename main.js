/* ═══════════════════════════════════════════════════════════
   Sky: a static star field with meteors arriving as observations,
   each one spending itself as a burst where it meets the horizon.
   Motion budget for the whole site is spent here and in the horizon
   curve. Nothing below the fold animates on scroll.
   ═══════════════════════════════════════════════════════════ */

(() => {
  const hero   = document.getElementById('sky');
  const canvas = document.getElementById('starfield');
  if (!hero || !canvas) return;

  const ctx = canvas.getContext('2d', { alpha: false });
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  /* Every page but the home page carries a short strip of the same night
     instead of the full hero. The shower has to be re-proportioned for it:
     at hero settings a trail runs up to 440px through a band of about 170,
     twenty-two of them at once, which reads as a storm in a letterbox
     rather than as a sky glimpsed above the page. Fewer, shorter, slower. */
  const BAND = hero.classList.contains('sky--band');
  const TRAIL_LEN  = BAND ? 0.45 : 1;
  const MAX_METEORS = BAND ? 8 : 22;
  const SPAWN_MIN = BAND ? 420 : 110;
  const SPAWN_MAX = BAND ? 900 : 420;

  /* The ground the stars are drawn on. The canvas is opaque, so it covers
     .sky's own background and has to repaint the graded night itself; the
     four stops are read from styles.css rather than restated, so the two
     cannot drift. Fallbacks are the values as written there. */
  const css  = getComputedStyle(document.documentElement);
  const tone = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
  const ZENITH = tone('--night-zenith', '#17295E');
  const NIGHT  = tone('--night',        '#21376F');
  const MID    = tone('--night-mid',    '#2C4578');
  const HAZE   = tone('--night-haze',   '#3B5A93');
  const GLOW   = '224, 166, 68';   // --ochre-sky, for the airglow

  const STAR  = '242, 239, 230';
  const TRAIL = '235, 180, 84';
  const HEAD  = '255, 246, 224';
  const SPARK = '255, 212, 106';   // the ochre accent, pushed toward yellow

  // A burst is the most expensive thing on the page, so it is rationed:
  // one full one at a time, a token one for hits that land during the hold.
  const BURST_HOLD = 620;    // ms before another full burst is allowed
  const SPARK_CAP  = 340;    // live particles, a hard ceiling for slow devices
  const GRAVITY    = 0.00012;

  /* The impact a meteor has: a flattened fountain thrown upward off the
     curve. Kept as a named kind so the sparks and the flash they throw are
     described in one place. */
  const FOUNTAIN = {
    tones: [HEAD, SPARK, TRAIL], flash: [HEAD, SPARK],
    flatten: 0.72, lift: -0.05, speed: 1, flashLife: 300, flashSize: 1
  };

  let W = 0, H = 0, stars = [], meteors = [], sparks = [], flashes = [];
  let raf = null, last = 0, nextSpawn = 700, onScreen = true, burstHold = 0;
  let ground = null, glow = null;   // both in px, so both are built on resize
  let glowCy = 0, glowR = 0;

  const rand = (a, b) => a + Math.random() * (b - a);

  /* The airglow is a circle seen through a vertical squash, because a canvas
     radial gradient is always round and the glow has to lie flat along the
     horizon. Its centre is the bottom edge, so only the dome shows. */
  const GLOW_SQUASH = 0.62;

  function buildGround() {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    if (BAND) {
      // The top of the sky only, and no glow: see --band-grad in styles.css.
      g.addColorStop(0,   ZENITH);
      g.addColorStop(0.6, NIGHT);
      g.addColorStop(1,   MID);
      ground = g;
      glow = null;
      return;
    }
    g.addColorStop(0,    ZENITH);
    g.addColorStop(0.38, NIGHT);
    g.addColorStop(0.72, MID);
    g.addColorStop(1,    HAZE);
    ground = g;

    glowCy = H / GLOW_SQUASH;
    glowR  = Math.max(W * 0.68, H * 0.5);
    const a = ctx.createRadialGradient(W / 2, glowCy, 0, W / 2, glowCy, glowR);
    a.addColorStop(0,    `rgba(${GLOW}, 0.11)`);
    a.addColorStop(0.42, `rgba(${GLOW}, 0.045)`);
    a.addColorStop(1,    `rgba(${GLOW}, 0)`);
    glow = a;
  }

  /* Gradient coordinates are resolved under the transform in force when the
     gradient is painted, which is why the glow is built in squashed space and
     painted under the same squash. Only the dome is filled — past glowR from
     the centre the gradient is transparent, and this runs every frame. */
  function paintGround() {
    ctx.fillStyle = ground;
    ctx.fillRect(0, 0, W, H);
    if (!glow) return;
    ctx.save();
    ctx.scale(1, GLOW_SQUASH);
    ctx.fillStyle = glow;
    ctx.fillRect(0, Math.max(0, glowCy - glowR), W, Math.min(glowR, glowCy));
    ctx.restore();
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = hero.clientWidth;
    H = hero.clientHeight;
    canvas.width  = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width  = W + 'px';
    canvas.style.height = H + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    buildGround();
    seedStars();
    measureHorizon();
    if (reduced.matches) drawStatic();
  }

  /* ─── The horizon as an obstacle ───
     The curve is an SVG polyline in its own coordinates, stretched to the
     hero's width by preserveAspectRatio="none". Its points are read from
     the path in the document rather than restated here, so editing the
     curve's shape moves where meteors land without touching this file. */

  const horizonSvg  = hero.querySelector('.sky__horizon');
  const horizonPath = hero.querySelector('.horizon__curve');
  const VB_W = 1200, VB_H = 200;   // the path's viewBox

  const CURVE = (() => {
    const n = ((horizonPath && horizonPath.getAttribute('d')) || '').match(/-?\d*\.?\d+/g);
    if (!n || n.length < 4) return [];
    const pts = [];
    for (let i = 0; i + 1 < n.length; i += 2) pts.push({ x: +n[i], y: +n[i + 1] });
    return pts;
  })();

  let hzTop = 0, hzH = 0;

  function measureHorizon() {
    if (!horizonSvg) { hzH = 0; return; }
    const r = horizonSvg.getBoundingClientRect();
    hzTop = r.top - hero.getBoundingClientRect().top;
    hzH   = r.height;
  }

  const toCanvasY = (vy) => hzTop + (vy / VB_H) * hzH;

  // Canvas y of the curve at canvas x, or Infinity where there is no line
  // to hit — nothing then collides, and the sky behaves as it always did.
  function horizonY(x) {
    if (!CURVE.length || !hzH || !W) return Infinity;
    const vx = (x / W) * VB_W;
    if (vx <= CURVE[0].x) return toCanvasY(CURVE[0].y);
    for (let i = 1; i < CURVE.length; i++) {
      if (vx <= CURVE[i].x) {
        const a = CURVE[i - 1], b = CURVE[i];
        const t = (vx - a.x) / ((b.x - a.x) || 1);
        return toCanvasY(a.y + (b.y - a.y) * t);
      }
    }
    return toCanvasY(CURVE[CURVE.length - 1].y);
  }

  function seedStars() {
    const target = Math.min(Math.round((W * H) / 3000), 380);
    stars = Array.from({ length: target }, () => ({
      x: Math.random() * W,
      y: Math.random() * H * 0.94,
      r: rand(0.3, 1.35),
      a: rand(0.28, 0.88),
      // Twinkle is barely perceptible by design — a field, not a light show.
      p: Math.random() * Math.PI * 2,
      s: rand(0.0004, 0.0013)
    }));
  }

  // Real showers radiate: every trail points away from one spot on the sky.
  // That is what gives the directions their variety and their coherence.
  const RADIANT = () => ({ x: W * 0.82, y: -H * 0.45 });

  function spawnMeteor() {
    // Scale varies per meteor: a uniform shower reads as an effect,
    // a mixed one reads as a sky.
    const scale = rand(0.55, 1.7);
    const speed = rand(0.30, 0.58) * (0.7 + scale * 0.4);

    const r = RADIANT();

    const x = rand(-W * 0.1, W * 1.1);
    const y = rand(-H * 0.12, H * 0.85);

    let dx = x - r.x, dy = y - r.y;
    const d = Math.hypot(dx, dy) || 1;
    dx /= d; dy /= d;

    // Jitter off the true radial so the fan isn't mechanically perfect.
    const j = rand(-0.22, 0.22), cj = Math.cos(j), sj = Math.sin(j);
    return {
      x, y,
      vx: (dx * cj - dy * sj) * speed,
      vy: (dx * sj + dy * cj) * speed,
      len: rand(110, 260) * scale * TRAIL_LEN,
      scale,
      age: 0,
      life: rand(1900, 3200)
    };
  }

  function drawStars(t) {
    for (const s of stars) {
      const a = reduced.matches ? s.a : s.a * (0.72 + 0.28 * Math.sin(s.p + t * s.s));
      ctx.fillStyle = `rgba(${STAR}, ${a.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawMeteor(m) {
    // Quick fade in, a long bright plateau, then out. The plateau is what
    // keeps a shower looking populated rather than flickering.
    const k = m.age / m.life;
    const alpha = Math.min(k / 0.12, 1) * (1 - Math.max(0, (k - 0.65) / 0.35));
    if (alpha <= 0) return;

    const s = m.scale || 1;
    const mag = Math.hypot(m.vx, m.vy) || 1;
    const tx = m.x - (m.vx / mag) * m.len;
    const ty = m.y - (m.vy / mag) * m.len;

    const g = ctx.createLinearGradient(m.x, m.y, tx, ty);
    g.addColorStop(0,    `rgba(${HEAD},  ${alpha.toFixed(3)})`);
    g.addColorStop(0.12, `rgba(${TRAIL}, ${alpha.toFixed(3)})`);
    g.addColorStop(0.45, `rgba(${TRAIL}, ${(alpha * 0.42).toFixed(3)})`);
    g.addColorStop(1,    `rgba(${TRAIL}, 0)`);

    ctx.strokeStyle = g;
    ctx.lineWidth = 1.35 * s;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(m.x, m.y);
    ctx.lineTo(tx, ty);
    ctx.stroke();

    // White-hot head — what actually makes a meteor read as one.
    ctx.fillStyle = `rgba(${HEAD}, ${(alpha * 0.9).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(m.x, m.y, 1.15 * s, 0, Math.PI * 2);
    ctx.fill();
  }

  /* ─── Impact ───
     A meteor that reaches the curve is spent there: it becomes a burst
     rather than crossing onto the paper. Sparks radiate with an upward
     bias and gravity brings them back down, so the shape is a fountain
     over the horizon and not a symmetrical ball. */

  function burst(x, y, scale, kind) {
    // Full bursts are rate limited. A hit arriving inside the hold still
    // registers, as a handful of sparks, so the cause stays visible.
    const full = burstHold <= 0 && sparks.length < SPARK_CAP;
    const n = full ? Math.round(rand(26, 38) * (0.7 + scale * 0.3)) : Math.round(rand(5, 9));
    if (full) {
      burstHold = BURST_HOLD;
      flashes.push({ x, y, age: 0, life: kind.flashLife, scale, kind });
    }

    for (let i = 0; i < n; i++) {
      const a  = rand(0, Math.PI * 2);
      const sp = rand(0.08, 0.23) * (0.75 + scale * 0.35) * (full ? 1 : 0.65) * kind.speed;
      const vx = Math.cos(a) * sp;
      const vy = Math.sin(a) * sp * kind.flatten + kind.lift;

      const t = Math.random();
      sparks.push({
        x, y, vx, vy,
        age: 0,
        life: rand(780, 1250) * (full ? 1 : 0.7),
        r: rand(0.7, 1.7) * (0.8 + scale * 0.2),
        tone: t < 0.18 ? kind.tones[0] : t < 0.8 ? kind.tones[1] : kind.tones[2]
      });
    }
  }

  function drawFlashes(dt) {
    for (let i = flashes.length - 1; i >= 0; i--) {
      const f = flashes[i];
      f.age += dt;
      if (f.age > f.life) { flashes.splice(i, 1); continue; }
      const k = f.age / f.life;
      const r = (10 + 46 * k) * f.scale * f.kind.flashSize;
      const a = (1 - k) * 0.62;
      const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, r);
      g.addColorStop(0,    `rgba(${f.kind.flash[0]}, ${a.toFixed(3)})`);
      g.addColorStop(0.45, `rgba(${f.kind.flash[1]}, ${(a * 0.55).toFixed(3)})`);
      g.addColorStop(1,    `rgba(${f.kind.flash[1]}, 0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(f.x, f.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawSparks(dt) {
    ctx.lineCap = 'round';
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      s.age += dt;
      if (s.age > s.life) { sparks.splice(i, 1); continue; }
      s.vy += GRAVITY * dt;
      s.x  += s.vx * dt;
      s.y  += s.vy * dt;

      // Holds its brightness, then drops away: sparks, not a slow dissolve.
      const k = s.age / s.life;
      const a = Math.pow(1 - k, 1.5);
      // Streaked along its own velocity, so fast sparks are longest and the
      // burst has the grain of the meteor that made it.
      ctx.strokeStyle = `rgba(${s.tone}, ${a.toFixed(3)})`;
      ctx.lineWidth = s.r;
      ctx.beginPath();
      ctx.moveTo(s.x - s.vx * 44, s.y - s.vy * 44);
      ctx.lineTo(s.x, s.y);
      ctx.stroke();
    }
  }

  function frame(now) {
    const dt = Math.min(now - last, 50);
    last = now;
    if (burstHold > 0) burstHold -= dt;

    paintGround();
    drawStars(now);

    nextSpawn -= dt;
    if (nextSpawn <= 0 && meteors.length < MAX_METEORS) {
      meteors.push(spawnMeteor());
      nextSpawn = rand(SPAWN_MIN, SPAWN_MAX);
    }

    for (let i = meteors.length - 1; i >= 0; i--) {
      const m = meteors[i];
      m.age += dt;
      const prevY = m.y;
      m.x += m.vx * dt;
      m.y += m.vy * dt;

      // Descending across the curve, from above it, within the frame: a hit.
      // Meteors that spawn below the curve never satisfy the first test.
      if (m.vy > 0 && m.x >= 0 && m.x <= W) {
        const hy = horizonY(m.x);
        if (prevY < hy && m.y >= hy) {
          burst(m.x, hy, m.scale || 1, FOUNTAIN);
          meteors.splice(i, 1);
          continue;
        }
      }

      if (m.age > m.life || m.x < -m.len || m.y > H + m.len) meteors.splice(i, 1);
      else drawMeteor(m);
    }

    drawSparks(dt);
    drawFlashes(dt);

    raf = requestAnimationFrame(frame);
  }

  function drawStatic() {
    paintGround();
    drawStars(0);
    // Frozen streaks: the shower is still legible without motion. Seven of
    // them crowd a band, so it keeps the first three — enough to read as a
    // shower, few enough to stay a margin.
    const frozen = [[0.82, 0.14, 1.4], [0.55, 0.28, 0.8], [0.93, 0.48, 1.1], [0.34, 0.52, 0.6],
                    [0.68, 0.62, 1.25], [0.2, 0.2, 0.9], [0.46, 0.08, 0.7]];
    (BAND ? frozen.slice(0, 3) : frozen).forEach(([fx, fy, s]) => {
      drawMeteor({ x: W * fx, y: H * fy, vx: -0.5, vy: 0.3, len: 190 * s * TRAIL_LEN, scale: s, age: 500, life: 2000 });
    });
  }

  function start() { if (!raf && onScreen && !reduced.matches) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  // Bursts are discarded rather than frozen: coming back to the hero should
  // not resume a shower of half-finished sparks from minutes ago.
  function stop()  { if (raf) { cancelAnimationFrame(raf); raf = null; } sparks = []; flashes = []; burstHold = 0; }

  // Costs nothing once the hero has scrolled away.
  new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; onScreen ? start() : stop(); },
                           { threshold: 0 }).observe(hero);
  document.addEventListener('visibilitychange', () => document.hidden ? stop() : start());
  reduced.addEventListener('change', () => { stop(); reduced.matches ? drawStatic() : start(); });

  let rt;
  window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(resize, 150); });

  resize();
  start();
})();


/* ═══════════════════════════════════════════════════════════
   Section index: marks where you are, and flips to the sky palette
   while the hero is on screen.
   ═══════════════════════════════════════════════════════════ */

(() => {
  const nav = document.querySelector('.nav');
  if (!nav) return;

  const links = Array.from(nav.querySelectorAll('a'));

  /* The index points at two kinds of thing now: other pages, and places on
     this one. Only the second kind has an id to track, and the distinction
     has to be made by asking rather than by assuming — `.slice(1)` on
     "posts.html" yields the key "osts.html", which matches nothing and is
     the kind of bug that leaves no trace. */
  const frag = (a) => {
    const href = a.getAttribute('href') || '';
    return href.startsWith('#') ? href.slice(1) : null;
  };
  const inPage = links.filter((a) => frag(a));
  const byId = new Map(inPage.map((a) => [frag(a), a]));

  const spy = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const a = byId.get(e.target.id);
      // Nothing is cleared without a replacement in hand. The page's own
      // entry is marked at build time, and an intersecting section with no
      // link of its own must not be able to wipe it.
      if (!a) continue;
      links.forEach((l) => l.removeAttribute('aria-current'));
      a.setAttribute('aria-current', 'true');
    }
  }, { rootMargin: '-45% 0px -50% 0px' });

  // Only top-level entries drive the active marker; a nested project link
  // would fight its own section for it.
  inPage.filter((a) => !a.classList.contains('nav__sub')).forEach((a) => {
    const el = document.getElementById(frag(a));
    if (el) spy.observe(el);
  });

  // Two readouts of where the page is, sharing one scroll listener.
  //
  // 1. The index flips to the sky palette over either night ground: the hero
  //    at the top of the page, the close at the bottom. Asking whether the
  //    ground itself is mostly on screen is the wrong question — it was
  //    close enough for a 100svh hero, but the close is only a few hundred
  //    pixels tall, so it is 45% visible long before it reaches the index,
  //    and the list would go star-white over paper. What matters is what sits
  //    behind the index, so that is what is measured: the list's own midpoint
  //    against each ground's box. Exact in both layouts — the side rail at
  //    50%, and the top bar on a phone.
  //
  // 2. The mark on the margin rule: how far through the paper the reader is.
  //
  // Both run straight off the scroll event rather than through a
  // requestAnimationFrame. They are three rect reads, and coalescing them
  // into a frame meant holding a 'queued' flag that latches forever the one
  // time a frame is dropped — which is precisely how a readout fails
  // silently. Writes are guarded instead: nothing is set unless the value it
  // would be set to has actually changed, so a scroll that moves the page a
  // pixel does no style work at all.
  const grounds = [document.getElementById('sky'), document.querySelector('.close')].filter(Boolean);
  const measured = document.querySelector('.measured');
  let wasNight = null;
  let wasIdx = null;
  let wasFlat = null;

  const readout = () => {
    if (grounds.length) {
      const n = nav.getBoundingClientRect();
      const y = n.top + n.height / 2;
      const onNight = grounds.some((g) => {
        const r = g.getBoundingClientRect();
        return r.top <= y && r.bottom >= y;
      });
      if (onNight !== wasNight) {
        wasNight = onNight;
        nav.classList.toggle('nav--onsky', onNight);
      }
    }

    if (measured) {
      const r = measured.getBoundingClientRect();
      // A page shorter than the window never scrolls, so the fraction below
      // saturates at 1 on the first read and the mark sits at the foot of the
      // rule for good. There is no position to report, so none is shown.
      const flat = r.height > 0 && r.height <= innerHeight;
      if (flat !== wasFlat) {
        wasFlat = flat;
        measured.classList.toggle('measured--flat', flat);
      }
      if (r.height > 0 && !flat) {
        // Against the middle of the window, so the mark reads against what is
        // being looked at rather than the top edge of it.
        const p = (innerHeight / 2 - r.top) / r.height;
        const idx = Math.min(1, Math.max(0, p)).toFixed(3);
        if (idx !== wasIdx) {
          wasIdx = idx;
          measured.style.setProperty('--idx', idx);
        }
      }
    }
  };

  readout();
  addEventListener('scroll', readout, { passive: true });
  addEventListener('resize', readout);
  // Opening a fold moves everything under it.
  document.addEventListener('toggle', readout, true);

  // A link to a block the reader has collapsed should open it, otherwise the
  // jump lands on a closed header with nothing under it.
  const reveal = (id) => {
    const target = document.getElementById(id);
    if (!target) return null;
    // `:scope >` matters: sections are no longer folded, so an unscoped
    // lookup from #projects would reach down and throw open ToolSelection's
    // first sub-fold — a block the reader never asked for.
    const own = target.querySelector(':scope > details');
    if (own) own.open = true;
    let up = target.closest('details');
    while (up) {
      up.open = true;
      up = up.parentElement && up.parentElement.closest('details');
    }
    return target;
  };

  // Only the same-page links have anything to reveal; a link to another page
  // is the browser's business, and asking for an id that lives over there
  // would just find nothing.
  inPage.forEach((a) => a.addEventListener('click', () => reveal(frag(a))));

  if (location.hash.length > 1) {
    const t = reveal(decodeURIComponent(location.hash.slice(1)));
    if (t) requestAnimationFrame(() => t.scrollIntoView());
  }
})();


/* ═══════════════════════════════════════════════════════════
   ToolSelection figures, read from the experiment repository.

   Every measured number in #toolselection carries a data-eval key
   instead of being transcribed into the prose. The keys resolve against
   the eval JSON that the pipeline itself wrote, fetched from the repo at
   read time, so the page cannot drift from the data it describes.

   Two deliberate constraints:
     1. The static HTML holds the last known value. A failed fetch leaves
        the page exactly as published rather than showing holes, so this
        degrades to the old behaviour offline.
     2. Nothing is fetched until the section is near the viewport. A
        reader who never scrolls to it pays nothing.

   The derivations below are the page's claims stated as code. Where a
   figure is a macro-average over the five generated splits, that is what
   GEN encodes — the same pooling DATA.md reports, not a re-aggregation.
   ═══════════════════════════════════════════════════════════ */

(() => {
  const section = document.getElementById('toolselection');
  if (!section || !('fetch' in window)) return;

  const REPO = 'jingxulabs/ToolSelection';
  const REF  = 'main';            // tracks the repo; pin to a SHA to freeze
  const BASE = `https://raw.githubusercontent.com/${REPO}/${REF}/`;

  // Only files the derivations actually read. rerank_sweep carries the same
  // depth-100 numbers as fusion_sweep at a hundredth of the size, so the
  // 197 KB sweep is deliberately not fetched.
  const FILES = {
    corpus:   'data/corpus/corpus_stats.json',
    baseline: 'data/eval/retrieval_baseline.json',
    encoder:  'data/eval/encoder_sweep.json',
    rerank:   'data/eval/rerank_sweep.json',
    sig:      'data/eval/significance_backfill.json',
    bm25:     'data/eval/bm25_fusion.json',
    headroom: 'data/eval/doc_quality_headroom.json',
  };

  // The five generated splits the section macro-averages over. dev_A is the
  // MetaTool anchor and is excluded on purpose: pooling it in would mix a
  // benchmark-labelled split into a generated-split mean.
  const GEN = ['standard_L2', 'standard_L3', 'standard_L4',
               'splitD_separable', 'splitD_inseparable'];

  const RERANKER = 'BAAI/bge-reranker-large';
  const DEPTH    = 'depth_100';   // the depth every reranking row is measured at

  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

  /* ─── Formatters ───
     Each key declares how it reads, so a ratio never renders as a count. */
  const fmt = {
    int:  (v) => v.toLocaleString('en-US'),
    f1:   (v) => v.toFixed(1),
    f3:   (v) => v.toFixed(3),
    sign: (v) => (v < 0 ? '−' : '+') + Math.abs(v).toFixed(3),
    neg:  (v) => '−' + Math.abs(v).toFixed(3),
    pct0: (v) => (v * 100).toFixed(0) + '%',
    pct1: (v) => (v * 100).toFixed(1) + '%',
  };

  /* ─── Derivations ───
     Keyed by the data-eval attribute in the markup. Each returns a raw
     number plus the formatter it should be read through. */
  function derive(d) {
    const cs = d.corpus, enc = d.encoder.runs, rs = d.rerank.splits;
    const pools = d.baseline.test_A.pools;
    const claims = d.sig.tested_claims;
    const dq = d.headroom.POOLED_generated.by_doc_quality;

    // Encoder sweep: four configurations, each a macro-average over GEN.
    const RUN = {
      base: 'MiniLM-L6-v2/v0 (base)',   // shipped baseline
      text: 'all-MiniLM-L6-v2/v3',      // document text only
      enc:  'gte-large/v0',             // encoder only
      both: 'gte-large/v3',             // both, the shipped winner
    };
    const em = (arm, k) => mean(GEN.map((s) => enc[RUN[arm]][s][k]));

    const r100at199  = pools.pool_199.dense['recall@100'];
    const r100at3551 = pools.pool_3551.dense['recall@100'];

    const denseR1   = mean(GEN.map((s) => rs[s].dense['R@1']));
    const replaceR1 = mean(GEN.map((s) => rs[s].rerank[RERANKER][DEPTH]['R@1']));

    const replace = claims['§7 replacement (zscore depth100 a1)'].POOLED_generated;
    const fuse    = claims['§8 fusion (zscore depth100 a0.2)'].POOLED_generated;
    const bm      = d.bm25.significance.POOLED_generated.full_vs_dense;

    const m = {
      'catalog.total':       [cs.catalog_total, 'int'],
      'catalog.labeled':     [cs.labeled_tools, 'int'],
      'catalog.distractors': [cs.catalog_by_source['apis.guru'], 'int'],
      'catalog.ratio':       [cs.distractor_ratio, 'f1'],
      'catalog.pairs':       [cs.intents_total, 'int'],
      'catalog.heldout':     [cs.heldout_tools, 'int'],

      'pool.r100.at199':  [r100at199, 'f3'],
      'pool.r100.at3551': [r100at3551, 'f3'],
      'pool.r100.drop':   [r100at199 - r100at3551, 'neg'],
      'pool.unreachable': [1 - r100at3551, 'pct0'],

      'enc.l3.r10': [enc[RUN.both].standard_L3['R@10'], 'f3'],
      'enc.l4.r10': [enc[RUN.both].standard_L4['R@10'], 'f3'],

      'rr.dense.r1':   [denseR1, 'f3'],
      'rr.replace.r1': [replaceR1, 'f3'],

      'sig.replace.p':    [replace.mcnemar_p, 'f3'],
      'sig.fuse.dmrr':    [fuse.d_mrr, 'sign'],
      'sig.fuse.mrr_lo':  [fuse.mrr_ci95[0], 'sign'],
      'sig.fuse.mrr_hi':  [fuse.mrr_ci95[1], 'sign'],
      'sig.fuse.p':       [fuse.mcnemar_p, 'f3'],

      'bm25.d_r1': [bm['d_R@1'], 'sign'],
      'bm25.p':    [bm.mcnemar_p, 'f3'],

      'dq.weak.items': [dq.dq0_none.share_of_items + dq.dq1_poor.share_of_items, 'pct1'],
      'dq.weak.miss':  [dq.dq0_none['share_of_miss@10'] + dq.dq1_poor['share_of_miss@10'], 'pct1'],
      'dq.good.items': [dq.dq3_4_good.share_of_items, 'pct0'],
      'dq.good.miss':  [dq.dq3_4_good['share_of_miss@10'], 'pct0'],
      'dq.ratio':      [d.headroom.gold_vs_catalog_dq.dq1_poor.representation_ratio, 'f3'],
    };

    for (const [arm, keys] of Object.entries({
      base: 'enc.base', text: 'enc.text', enc: 'enc.enc', both: 'enc.both',
    })) {
      m[`${keys}.r1`]  = [em(arm, 'R@1'), 'f3'];
      m[`${keys}.r10`] = [em(arm, 'R@10'), 'f3'];
      m[`${keys}.r25`] = [em(arm, 'R@25'), 'f3'];
    }
    // The two factors read as deltas against the shared baseline.
    for (const arm of ['enc', 'text', 'both']) {
      m[`enc.d.${arm}`] = [em(arm, 'R@1') - em('base', 'R@1'), 'sign'];
    }
    return m;
  }

  /* ─── Paint ─── */
  const prov = document.getElementById('eval-prov');
  const setState = (s, txt) => {
    if (!prov) return;
    prov.dataset.state = s;
    if (txt) prov.querySelector('.prov__txt').innerHTML = txt;
  };

  async function load() {
    setState('loading');

    const names = Object.keys(FILES);
    const data = {};
    const parts = await Promise.all(names.map((n) =>
      fetch(BASE + FILES[n], { cache: 'default' })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${FILES[n]}: ${r.status}`))))
    ));
    names.forEach((n, i) => { data[n] = parts[i]; });

    const m = derive(data);
    const targets = section.querySelectorAll('[data-eval]');
    let painted = 0, missing = 0;

    for (const el of targets) {
      const entry = m[el.dataset.eval];
      if (!entry || !Number.isFinite(entry[0])) { missing++; continue; }
      const next = fmt[entry[1]](entry[0]);
      // Mark only the figures the repo has actually moved since publication.
      if (next !== el.textContent.trim()) el.classList.add('num--moved');
      el.textContent = next;
      painted++;
    }

    const link = `<a href="https://github.com/${REPO}/tree/${REF}/data/eval">data/eval</a>`;
    setState('live',
      `${painted} figure${painted === 1 ? '' : 's'} in this section read live from ${link} ` +
      `in the experiment repository${missing ? `, ${missing} unresolved` : ''}. ` +
      `Nothing here is transcribed by hand.`);
  }

  // Fetch once, a screenful before the section arrives.
  const io = new IntersectionObserver((entries, obs) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    obs.disconnect();
    load().catch((err) => {
      // The published values are already on the page; say so and leave them.
      setState('stale',
        'The repository could not be reached, so the figures below are the ' +
        'last published values rather than a live read.');
      if (window.console) console.warn('ToolSelection eval load failed:', err);
    });
  }, { rootMargin: '600px 0px' });

  io.observe(section);
})();


/* ═══════════════════════════════════════════════════════════
   Screenshot viewer. A screenshot of an interface is unreadable
   at the width of a text column, so each one is a link to the
   file. Without this script that link is the browser's own image
   view, which already zooms; with it, the same link opens the
   file here instead, fitted to the window and steppable up to
   three times its own pixels.

   The dialog is built on first use. A reader who never opens one
   never pays for it, and there is no inert markup in the document
   for one that may never be wanted.
   ═══════════════════════════════════════════════════════════ */

(() => {
  const views = Array.from(document.querySelectorAll('.shot__view'));
  if (!views.length) return;

  const MAX  = 3;      // 300% of the file's own pixels; past that it is mush
  const STEP = 1.5;
  const PAD  = 32;     // .lightbox__stage padding, both sides

  let box, bar, stage, img, cap, pct, inBtn, outBtn, fitBtn, closeBtn;
  let fit = 1, scale = 1, opener = null, panned = false;

  const build = () => {
    box = document.createElement('div');
    box.className = 'lightbox';
    box.hidden = true;
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'Screenshot');

    bar = document.createElement('div');
    bar.className = 'lightbox__bar';

    cap = document.createElement('p');
    cap.className = 'lightbox__cap';

    const btn = (label, aria) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'lightbox__btn';
      b.textContent = label;
      b.setAttribute('aria-label', aria);
      return b;
    };
    outBtn   = btn('−', 'Zoom out');
    inBtn    = btn('+', 'Zoom in');
    fitBtn   = btn('Fit', 'Fit the screenshot to the window');
    closeBtn = btn('Close', 'Close the screenshot');

    pct = document.createElement('span');
    pct.className = 'lightbox__pct';
    // The figure is what changes as you zoom, so it is the live region.
    pct.setAttribute('aria-live', 'polite');

    stage = document.createElement('div');
    stage.className = 'lightbox__stage';

    img = document.createElement('img');
    img.className = 'lightbox__img';

    bar.append(cap, outBtn, pct, inBtn, fitBtn, closeBtn);
    stage.append(img);
    box.append(bar, stage);
    document.body.append(box);

    outBtn.addEventListener('click', () => zoomTo(scale / STEP));
    inBtn.addEventListener('click', () => zoomTo(scale * STEP));
    fitBtn.addEventListener('click', () => zoomTo(fit));
    closeBtn.addEventListener('click', close);

    // Clicking the plate behind the image dismisses; clicking the image
    // toggles between fitted and its own pixels, which is the one step
    // most readers actually want.
    stage.addEventListener('click', (e) => {
      if (e.target === stage) close();
    });
    img.addEventListener('click', () => {
      // A pan ends with a click on the image. Toggling the zoom there would
      // undo the pan the reader just made.
      if (panned) { panned = false; return; }
      zoomTo(Math.abs(scale - fit) < 1e-3 ? Math.min(1, MAX) : fit);
    });

    box.addEventListener('keydown', onKey);
    addPanning();
  };

  const fitScale = () => Math.min(
    1,
    (stage.clientWidth  - PAD) / img.naturalWidth,
    (stage.clientHeight - PAD) / img.naturalHeight
  );

  const apply = () => {
    img.style.width = (img.naturalWidth * scale) + 'px';
    pct.textContent = Math.round(scale * 100) + '%';
    outBtn.disabled = scale <= fit  + 1e-3;
    inBtn.disabled  = scale >= MAX  - 1e-3;
    fitBtn.disabled = Math.abs(scale - fit) < 1e-3;
    box.classList.toggle(
      'lightbox--pannable',
      stage.scrollWidth > stage.clientWidth || stage.scrollHeight > stage.clientHeight
    );
  };

  // Zoom about the middle of what is on screen, so the detail being read
  // stays roughly under the eye instead of sliding off to a corner.
  const zoomTo = (next) => {
    next = Math.min(MAX, Math.max(fit, next));
    if (Math.abs(next - scale) < 1e-4) return;
    const cx = stage.scrollLeft + stage.clientWidth  / 2;
    const cy = stage.scrollTop  + stage.clientHeight / 2;
    const ratio = next / scale;
    scale = next;
    apply();
    stage.scrollLeft = cx * ratio - stage.clientWidth  / 2;
    stage.scrollTop  = cy * ratio - stage.clientHeight / 2;
  };

  const addPanning = () => {
    let dragging = false, sx = 0, sy = 0, sl = 0, st = 0;
    img.addEventListener('pointerdown', (e) => {
      if (!box.classList.contains('lightbox--pannable')) return;
      dragging = true; panned = false;
      sx = e.clientX; sy = e.clientY;
      sl = stage.scrollLeft; st = stage.scrollTop;
      box.classList.add('lightbox--panning');
      img.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    img.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) panned = true;
      stage.scrollLeft = sl - dx;
      stage.scrollTop  = st - dy;
    });
    const end = () => { dragging = false; box.classList.remove('lightbox--panning'); };
    img.addEventListener('pointerup', end);
    img.addEventListener('pointercancel', end);
  };

  function onKey(e) {
    if (e.key === 'Escape')                  { close(); return; }
    if (e.key === '+' || e.key === '=')      { zoomTo(scale * STEP); return; }
    if (e.key === '-' || e.key === '_')      { zoomTo(scale / STEP); return; }
    if (e.key === '0')                       { zoomTo(fit); return; }
    if (e.key !== 'Tab') return;
    // Hold focus inside the dialog: behind it the page is still there and
    // tabbing onto it would be tabbing onto something nobody can see.
    const stops = Array.from(box.querySelectorAll('button:not(:disabled)'));
    if (!stops.length) return;
    const first = stops[0], last = stops[stops.length - 1];
    if (e.shiftKey && document.activeElement === first) { last.focus();  e.preventDefault(); }
    else if (!e.shiftKey && document.activeElement === last) { first.focus(); e.preventDefault(); }
  }

  const open = (link) => {
    if (!box) build();
    opener = link;
    const src = link.getAttribute('href');
    const thumb = link.querySelector('img');
    const figure = link.closest('figure');
    const caption = figure && figure.querySelector('figcaption');

    img.alt = thumb ? thumb.alt : '';
    cap.textContent = caption ? caption.textContent.replace(/\s+/g, ' ').trim() : '';
    box.hidden = false;
    document.documentElement.style.overflow = 'hidden';
    /* Said out loud, because the page behind this dialog may have something
       running on it that should not be. The deck is the one that does: the
       focus it loses to the dialog's close button is, to the deck, a reader
       who has looked away, and it would start turning plates behind a
       reader who is in fact looking at one of them full size. */
    document.dispatchEvent(new CustomEvent('viewer:open'));

    const start = () => { fit = fitScale(); scale = fit; apply(); };
    if (img.getAttribute('src') === src && img.complete) start();
    else { img.onload = start; img.setAttribute('src', src); }
    closeBtn.focus();
  };

  function close() {
    box.hidden = true;
    document.documentElement.style.overflow = '';
    document.dispatchEvent(new CustomEvent('viewer:close'));
    if (opener) opener.focus();
    opener = null;
  }

  // Re-fit on resize: a window that got smaller should not leave the
  // screenshot stranded wider than the stage with no way back to fitted.
  let rt;
  window.addEventListener('resize', () => {
    if (!box || box.hidden) return;
    clearTimeout(rt);
    rt = setTimeout(() => {
      const wasFitted = Math.abs(scale - fit) < 1e-3;
      fit = fitScale();
      scale = wasFitted ? fit : Math.max(fit, scale);
      apply();
    }, 150);
  });

  views.forEach((link) => link.addEventListener('click', (e) => {
    // Let a modified click do what the reader asked: open the file itself.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    open(link);
  }));
})();


/* ═══════════════════════════════════════════════════════════
   The deck. Two paintings of one scene in one frame, turning
   on their own.

   The sheet is otherwise still — the motion budget is spent in
   the sky — so this one exception is fenced. It holds while the
   keyboard is inside it, while it is off screen, while the tab
   is in the background, behind the open viewer, and from the
   first frame under reduced motion, where it becomes a plate
   the reader turns by hand.

   A cursor resting on it used to stop it too, which is the
   usual carousel manners and was wrong here. The deck fills
   most of the window on a desktop, so reading the page with the
   mouse anywhere near the middle of it meant a slideshow that
   never once turned — and nothing on screen said why. A hold
   the reader cannot see is a hold the reader will read as a
   bug. Hold is a button now, and only a button.

   Three things worth saying about how it is wired:

     1. The durations are not written here. --deck-hold and
        --deck-fade live in styles.css, beside the transition
        they also drive, and are read back off the element —
        the same arrangement the starfield has with the four
        night stops. Retune the deck in one place.

     2. A plate's turn is timed on a clock this module keeps
        itself, and the gauge under it is a separate animation
        started, paused and resumed in step. The obvious tidier
        design — animate the gauge and turn the plate on its
        finish event — was written first and taken out: an
        animation is driven by the frame loop, which is the one
        part of a browser a page cannot count on. Throttled in
        a background tab, suspended in a headless render, it
        leaves an animation with no start time, reporting a
        currentTime of zero forever, and a deck that never
        turns. The gauge may stall; the deck does not depend on
        it, and the two are only ever started together.

     3. The bar is built here rather than shipped in the
        markup: a deck that never turns should not leave
        controls for it lying in the document. With no script
        at all the two plates cycle on a CSS animation instead
        — see @media (scripting: none) in styles.css.
   ═══════════════════════════════════════════════════════════ */

(() => {
  const decks = Array.from(document.querySelectorAll('.deck'));
  if (!decks.length || !Element.prototype.animate) return;

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  /* A CSS time, in milliseconds, whatever unit it was written in. */
  const ms = (el, prop, fallback) => {
    const v = getComputedStyle(el).getPropertyValue(prop).trim();
    const n = parseFloat(v);
    if (!isFinite(n)) return fallback;
    return v.endsWith('ms') ? n : v.endsWith('s') ? n * 1000 : fallback;
  };

  const pad = (n) => String(n).padStart(2, '0');

  decks.forEach((deck) => {
    const plates = Array.from(deck.querySelectorAll('.deck__plate'));
    if (plates.length < 2) return;

    const FADE = ms(deck, '--deck-fade', 1100);
    const TURN = ms(deck, '--deck-hold', 5000) + FADE;

    let at = plates.findIndex((p) => p.hasAttribute('data-current'));
    if (at < 0) { at = 0; plates[0].setAttribute('data-current', ''); }

    let timer = 0;        // the turn, pending
    let going = 0;        // and the plate on its way out of the frame
    let gauge = null;     // the tick drawing it
    let since = 0;        // when this plate's time was last running
    let spent = 0;        // and how much of it had already gone by then
    let held  = false;    // the reader asked it to stay

    /* Everything other than Hold that stops it, by name, because there is
       more than one and they overlap: a pointer resting on a deck that has
       also scrolled out of view must not start it again when only one of the
       two ends. It begins suspended — the observer below says when the deck
       is on screen, and a deck three screens down should never have been
       running. */
    const away = new Set(['offscreen']);
    const live = () => !held && away.size === 0;

    // ── the bar ──
    const bar = document.createElement('div');
    bar.className = 'deck__bar';

    const count = document.createElement('p');
    count.className = 'deck__count num';
    count.setAttribute('aria-atomic', 'true');

    const ticks = document.createElement('div');
    ticks.className = 'deck__ticks';

    const buttons = [];
    const fills = plates.map((plate, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'deck__tick';
      const title = plate.querySelector('.deck__title');
      b.setAttribute('aria-label',
        `Plate ${i + 1}${title ? ': ' + title.textContent.trim() : ''}`);
      const track = document.createElement('span');
      track.className = 'deck__track';
      const fill = document.createElement('span');
      fill.className = 'deck__fill';
      track.appendChild(fill);
      b.appendChild(track);
      ticks.appendChild(b);
      buttons.push(b);
      // Asking for a particular plate is asking to look at it. Turning it
      // away again a few seconds later would be answering a different
      // question, so a jump holds the deck where it was sent.
      b.addEventListener('click', () => { hold(true); show(i); });
      return fill;
    });

    const holdBtn = document.createElement('button');
    holdBtn.type = 'button';
    holdBtn.className = 'deck__hold';
    holdBtn.addEventListener('click', () => hold(!held));

    bar.append(count, ticks, holdBtn);
    deck.appendChild(bar);

    // ── turning ──
    const run = () => {
      if (gauge) gauge.play();
      else {
        gauge = fills[at].animate(
          [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }],
          { duration: TURN, easing: 'linear', fill: 'forwards' }
        );
      }
      since = performance.now();
      clearTimeout(timer);
      // What is left of this plate, not another whole turn: coming back
      // from a hold owes the reader the remainder of what they stopped.
      timer = setTimeout(() => show(at + 1), Math.max(0, TURN - spent));
    };

    const freeze = () => {
      clearTimeout(timer);
      timer = 0;
      if (since) { spent += performance.now() - since; since = 0; }
      if (gauge) gauge.pause();
    };

    const reset = () => {
      clearTimeout(timer);
      timer = 0; since = 0; spent = 0; gauge = null;
      fills.forEach((f) => f.getAnimations().forEach((a) => a.cancel()));
    };

    const mark = () => {
      count.textContent = `${pad(at + 1)} / ${pad(plates.length)}`;
      buttons.forEach((b, i) => b.toggleAttribute('data-current', i === at));
    };

    /* Which way a plate leaves is the only thing that says a turn happened:
       three of these are the same composition and two more are the same
       horizon, so a plate that merely dissolved into the next looked like
       one picture changing its mind. The outgoing plate is marked for the
       length of the fade and then released — released, because a plate
       still carrying the mark would come back in from the wrong side. */
    const stopLeaving = () => {
      clearTimeout(going);
      going = 0;
      plates.forEach((p) => p.removeAttribute('data-leaving'));
    };

    function show(i) {
      reset();
      stopLeaving();
      const from = plates[at];
      from.removeAttribute('data-current');
      at = (i + plates.length) % plates.length;
      plates[at].setAttribute('data-current', '');
      if (from !== plates[at]) {
        from.setAttribute('data-leaving', '');
        going = setTimeout(stopLeaving, FADE);
      }
      mark();
      if (live()) run();
    }

    function hold(on) {
      held = on;
      holdBtn.textContent = on ? 'Play' : 'Hold';
      holdBtn.toggleAttribute('data-held', on);
      /* The count is announced to a screen reader only while the deck is
         standing still. A plate turning itself every seven seconds is not
         news worth interrupting a reader with; a plate the reader turned
         is. */
      count.setAttribute('aria-live', on ? 'polite' : 'off');
      if (on) { freeze(); return; }
      /* Pressing Play is an instruction, not a preference. A reader with
         the keyboard in the bar is asking for the deck to run even though
         focus is one of the things that stops it, so the hold that the
         asking itself put on it is lifted along with the one they just
         released. Without this, Play does nothing until focus leaves the
         deck, which reads as a dead button. The suspensions that are not
         the reader's doing — off screen, background tab, the open viewer —
         are left alone. */
      away.delete('focus');
      if (live()) run();
    }

    const pause = (why) => { away.add(why); freeze(); };
    /* Only a suspension that was actually standing is worth lifting: run()
       on an already running deck would push the turn back by however long
       the plate had been up, every time it was called. */
    const resume = (why) => { if (away.delete(why) && live()) run(); };

    deck.addEventListener('focusin',  () => pause('focus'));
    deck.addEventListener('focusout', () => resume('focus'));

    deck.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      hold(true);
      show(at + (e.key === 'ArrowRight' ? 1 : -1));
    });

    document.addEventListener('visibilitychange',
      () => (document.hidden ? pause('tab') : resume('tab')));

    // A plate being read full size in the viewer is a plate that must still
    // be there when the viewer closes.
    document.addEventListener('viewer:open',  () => pause('viewer'));
    document.addEventListener('viewer:close', () => resume('viewer'));

    new IntersectionObserver(([e]) => {
      if (e.isIntersecting) resume('offscreen'); else pause('offscreen');
    }, { threshold: 0.25 }).observe(deck);

    // A reader who has asked for less motion gets a still plate and the
    // means to turn it. If they ask mid-visit the deck stops; if they stop
    // asking it stays stopped, because by then the Play button is theirs.
    mark();
    hold(reduced.matches);
    reduced.addEventListener('change', (e) => { if (e.matches) hold(true); });
  });
})();
