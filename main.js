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

    const start = () => { fit = fitScale(); scale = fit; apply(); };
    if (img.getAttribute('src') === src && img.complete) start();
    else { img.onload = start; img.setAttribute('src', src); }
    closeBtn.focus();
  };

  function close() {
    box.hidden = true;
    document.documentElement.style.overflow = '';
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
   The deck. Twelve paintings in one frame, one a month.

   It plays by itself, and the whole of the work here is making
   that happen without the reader ever waiting on it.

   Two kinds of waiting had to go.

   The first is the page. Twelve plates are about 3.6MB, and
   they are stacked in one frame, so all twelve are in the
   viewport and loading="lazy" defers none of them — the page
   opened on three and a half megabytes before it opened on a
   painting. Only the first plate carries a src now. The other
   eleven carry data-src and are fetched from here, two ahead of
   wherever the reader is, which at five seconds a plate is a
   ten-second head start on a file that takes well under one.

   The second is the turn itself. A deck that advances on a
   timer alone will eventually advance onto a plate that has
   not arrived, and show an empty frame until it does. So the
   timer does not turn the plate; it asks for the next one, and
   the plate turns when that one is ready to be seen. On any
   connection quick enough to keep up this is the same thing,
   and on one that is not, the deck waits on the image instead
   of the reader waiting on the deck.

   Stopping it is Pause, and also every other control: asking
   for a particular plate is asking to look at it, so Previous,
   Next, a graduation and the arrow keys all pause the deck on
   their way. Pause keeps its name in both states and shows
   which one it is in, inked and aria-pressed, rather than
   relabelling itself Play. Nothing stops the deck invisibly. A
   cursor resting on it does not: that is the usual carousel
   manners and it was wrong here, because the deck fills most
   of a desktop window, and a hold the reader cannot see is a
   hold the reader reads as a bug.

   It also stands down while off screen or in a background tab,
   neither of which a reader can see, so that a deck nobody is
   looking at is not quietly running through the whole year.
   ═══════════════════════════════════════════════════════════ */

(() => {
  const decks = Array.from(document.querySelectorAll('.deck'));
  if (!decks.length) return;

  /* A CSS time, in milliseconds, whatever unit it was written in. */
  const ms = (el, prop, fallback) => {
    const v = getComputedStyle(el).getPropertyValue(prop).trim();
    const n = parseFloat(v);
    if (!isFinite(n)) return fallback;
    return v.endsWith('ms') ? n : v.endsWith('s') ? n * 1000 : fallback;
  };

  const pad = (n) => String(n).padStart(2, '0');

  decks.forEach((deck) => {
    const stage  = deck.querySelector('.deck__stage');
    const plates = Array.from(deck.querySelectorAll('.deck__plate'));
    if (!stage || plates.length < 2) return;

    const HOLD = ms(deck, '--deck-hold', 5000);
    const FADE = ms(deck, '--deck-fade', 900);

    let at = plates.findIndex((p) => p.hasAttribute('data-current'));
    if (at < 0) { at = 0; plates[0].setAttribute('data-current', ''); }

    let timer   = 0;      // the next turn, pending
    let going   = 0;      // the plate on its way out of the frame
    let waiting = null;   // the image a turn is currently held up on
    let paused  = false;  // the reader stopped it, and can start it again
    /* The two that are not the reader's doing and that they cannot see, so
       neither one touches the Pause button or pretends to be its state. */
    const away  = new Set(['offscreen']);
    const live  = () => !paused && away.size === 0;

    const wrap = (i) => (i % plates.length + plates.length) % plates.length;
    const shot = (i) => plates[wrap(i)].querySelector('img');
    const here = (img) => img.complete && img.naturalWidth > 0;

    /* Ask for a plate's file. Decoding is asked for too: a 450KB painting
       decoded on the frame it is shown would hitch the turn it is the
       point of. */
    const fetchPlate = (i) => {
      const img = shot(i);
      if (img.dataset.src) {
        img.src = img.dataset.src;
        img.removeAttribute('data-src');
        if (img.decode) img.decode().catch(() => {});
      }
      return img;
    };

    // ── the bar ──
    const bar = document.createElement('div');
    bar.className = 'deck__bar';

    const count = document.createElement('p');
    count.className = 'deck__count num';
    count.setAttribute('aria-atomic', 'true');
    /* Announced only once the reader has taken the deck over. A plate
       turning itself every five seconds is not news worth interrupting
       someone with; a plate they turned is. */
    count.setAttribute('aria-live', 'off');

    const ticks = document.createElement('div');
    ticks.className = 'deck__ticks';

    const buttons = plates.map((plate, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'deck__tick';
      /* The graduation is named by whatever the placard calls the plate —
         a month here — and falls back to its position if a plate has no
         number on it. */
      const no    = plate.querySelector('.deck__plateno');
      const title = plate.querySelector('.deck__title');
      const name  = no && no.textContent.trim() ? no.textContent.trim()
                                                : `Plate ${i + 1}`;
      b.setAttribute('aria-label',
        `${name}${title ? ': ' + title.textContent.trim() : ''}`);
      const track = document.createElement('span');
      track.className = 'deck__track';
      b.appendChild(track);
      ticks.appendChild(b);
      b.addEventListener('click', () => { setPaused(true); show(i, i < at); });
      return b;
    });

    const step = (d) => { setPaused(true); show(at + d, d < 0); };
    const arrow = (label, d) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'deck__step';
      b.textContent = label;
      b.addEventListener('click', () => step(d));
      return b;
    };

    const pauseBtn = document.createElement('button');
    pauseBtn.type = 'button';
    pauseBtn.className = 'deck__step deck__pause';
    pauseBtn.textContent = 'Pause';
    pauseBtn.setAttribute('aria-pressed', 'false');
    pauseBtn.addEventListener('click', () => setPaused(!paused));

    bar.append(count, ticks, pauseBtn, arrow('Previous', -1), arrow('Next', 1));
    deck.appendChild(bar);

    // ── turning ──
    const stopLeaving = () => {
      clearTimeout(going);
      going = 0;
      plates.forEach((p) => p.removeAttribute('data-leaving'));
    };

    const unwait = () => {
      if (!waiting) return;
      waiting.img.removeEventListener('load', waiting.go);
      waiting.img.removeEventListener('error', waiting.go);
      waiting = null;
    };

    const mark = () => {
      count.textContent = `${pad(at + 1)} / ${pad(plates.length)}`;
      buttons.forEach((b, i) => b.toggleAttribute('data-current', i === at));
    };

    function show(i, back) {
      const to = wrap(i);
      clearTimeout(timer);
      unwait();
      if (to !== at) {
        stopLeaving();
        /* Set before the swap. A waiting plate has no transform transition
           of its own, so it takes its new side at once rather than sliding
           across to it — which is what lets Previous run backwards instead
           of replaying the forward move. */
        stage.setAttribute('data-dir', back ? 'back' : 'on');
        const from = plates[at];
        from.removeAttribute('data-current');
        from.setAttribute('data-leaving', '');
        going = setTimeout(stopLeaving, FADE);
        at = to;
        plates[at].setAttribute('data-current', '');
        mark();
      }
      // Stay two ahead of wherever the reader now is.
      fetchPlate(at + 1);
      fetchPlate(at + 2);
      if (live()) wind();
    }

    /* The timer does not turn the plate. It asks for the next one and then
       hands over to whether that plate is there yet. */
    const wind = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const img = fetchPlate(at + 1);
        if (here(img)) { show(at + 1, false); return; }
        const go = () => { waiting = null; if (live()) show(at + 1, false); };
        waiting = { img, go };
        img.addEventListener('load', go, { once: true });
        img.addEventListener('error', go, { once: true });
      }, HOLD);
    };

    function setPaused(on) {
      paused = on;
      /* The name does not change. A toggle that renames itself has to be
         read twice to work out whether it is saying what it will do or
         what it has done; this one says what it governs, and whether it is
         on is carried by the ink and by aria-pressed. */
      pauseBtn.setAttribute('aria-pressed', String(on));
      pauseBtn.toggleAttribute('data-on', on);
      /* Announced to a screen reader only while the deck is standing still.
         A plate turning itself every five seconds is not news worth
         interrupting a reader with; a plate they turned is. */
      count.setAttribute('aria-live', on ? 'polite' : 'off');
      if (on) { clearTimeout(timer); unwait(); }
      else if (live()) wind();
    }

    const pause  = (why) => { away.add(why); clearTimeout(timer); unwait(); };
    const resume = (why) => { if (away.delete(why) && live()) wind(); };

    deck.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      step(e.key === 'ArrowRight' ? 1 : -1);
    });

    document.addEventListener('visibilitychange',
      () => (document.hidden ? pause('tab') : resume('tab')));

    new IntersectionObserver(([e]) => {
      if (e.isIntersecting) resume('offscreen'); else pause('offscreen');
    }, { threshold: 0.25 }).observe(deck);

    mark();
    /* The second plate is wanted before the first turn and should not race
       the first plate for the connection, so it is asked for as soon as
       the first has arrived — or at once, if it already had. */
    const first = shot(at);
    if (here(first)) fetchPlate(at + 1);
    else first.addEventListener('load', () => fetchPlate(at + 1), { once: true });
  });
})();


/* ═══════════════════════════════════════════════════════════
   Sea: the shore at the foot of every page. A swell lifts out of
   the dark, steepens, breaks, and runs up the sand as a film of
   foam that drains back and leaves the sand wet behind it. Then
   the next one. Every few waves one carries a shell in and leaves
   it above the waterline; it tips open, a crab walks out and goes
   off sideways into the dark, the sea takes the empty shell back,
   and a few seconds later another wave brings another one. One at
   a time, over and over.

   Nothing here is keyframed. Each wave is given a speed, a reach
   and a shape at birth and then integrated, so the wash stops
   where it stops, and the shell is set down wherever that was.
   Everything that is a real object — the shell, the crab, the
   grain of the sand — is scaled off the figure's own height, so
   a 190px field and a 330px one are the same beach seen from
   two distances rather than two different beaches.
   ═══════════════════════════════════════════════════════════ */

(() => {
  const fig    = document.querySelector('.sea');
  const canvas = fig && fig.querySelector('.sea__canvas');
  if (!fig || !canvas) return;

  const ctx = canvas.getContext('2d');   // not opaque: the night shows through
  if (!ctx) return;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  /* Every tone is read from styles.css and none is restated here, which is
     the same contract the starfield keeps: the night is tuned in one file.
     The fallbacks are the values as written there, for the one case where a
     custom property has not resolved. */
  const css = getComputedStyle(document.documentElement);
  const tone = (name, fallback) => {
    let v = (css.getPropertyValue(name).trim() || fallback).replace('#', '');
    if (v.length === 3) v = v.replace(/./g, (c) => c + c);
    const n = parseInt(v, 16);
    return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
  };
  const DEEP  = tone('--sea-deep', '#0F1E47');
  const SEA   = tone('--sea',      '#27447D');
  const LIT   = tone('--sea-lit',  '#8CC0E4');
  const FOAM  = tone('--foam',     '#E8F4FC');
  const SAND  = tone('--sand',     '#45537F');
  const WET   = tone('--sand-wet', '#26355F');
  const SHELL = tone('--shell',    '#EFE2C8');
  const CRAB  = tone('--crab',     '#CE8B50');
  const rgba = (t, a) => `rgba(${t}, ${a})`;

  /* No two waves are the same blue. The five are read from styles.css like
     everything else; the only thing computed here is each one's crest,
     which is its own body mixed toward --sea-lit, so a wave's highlight
     belongs to that wave and not to a shared white. */
  const mix = (a, b, k) => {
    const A = a.split(',').map(Number), B = b.split(',').map(Number);
    return A.map((v, i) => Math.round(v + (B[i] - v) * k)).join(', ');
  };
  const WAVES = ['--wave-1', '--wave-2', '--wave-3', '--wave-4', '--wave-5']
    .map((n, i) => tone(n, ['#1C3C78', '#27558F', '#2A6E9E', '#3789A9', '#4FA2BE'][i]))
    .map((body) => ({ body, lit: mix(body, LIT, 0.72) }));
  let hue = Math.floor(Math.random() * WAVES.length);

  /* The shore, in fractions of the figure's height. The break sits past the
     middle so the surf and the sand — where everything worth watching
     happens — get the bottom half, and the open water above it is mostly
     there to be dissolved by the mask. */
  const Y_RISE  = 0.04;   // a swell first shows at this depth
  const Y_BREAK = 0.34;   // and falls over at this one
  const Y_SHORE = 0.42;   // the waterline between one wave and the next
  const RUN     = 0.44;   // how far up the sand a wash of reach 1 carries
  const GUARD   = 0.52;   // where the field starts being given to the index

  const TAU = Math.PI * 2;
  const rand = (a, b) => a + Math.random() * (b - a);
  const easeOut  = (u) => 1 - Math.pow(1 - u, 3);
  const easeBoth = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(2 - 2 * u, 3) / 2);

  let W = 0, H = 0, S = 1;              // S: one object-sized unit of this field
  let yRise = 0, yBreak = 0, yShore = 0, runPx = 0;
  let water = null, sandGrad = null, guardGrad = null, grain = null, glow = null;

  let waves = [], specks = [], marks = [], prints = [], glints = [];
  /* One shell and one crab, and then the same one again. They are held in
     arrays because the sea hands them over one at a time and takes them
     back the same way, and a list is what that is; the cap is one, and
     `sendShell` is where it is enforced. A beach that filled up read as a
     collection, and the thing being drawn is an arrival. */
  let shells = [], crabs = [];
  const MAX_CRABS = 1;
  let nextWave = 900, nextShell = 0, wantShell = false, wetTo = 0;
  let raf = null, last = 0, onScreen = true;

  /* ─── the field ─── */

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = fig.clientWidth;
    H = fig.clientHeight;
    if (!W || !H) return;
    canvas.width  = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width  = W + 'px';
    canvas.style.height = H + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    S = Math.max(0.62, Math.min(1.3, H / 300));
    yRise  = H * Y_RISE;
    yBreak = H * Y_BREAK;
    yShore = H * Y_SHORE;
    runPx  = H * RUN;
    wetTo  = yShore;

    /* Water is darker than the night over it and lightens where it
       shallows, which is the whole of why a flat band of blue reads as
       paint and this reads as water. */
    const w = ctx.createLinearGradient(0, 0, 0, yShore);
    w.addColorStop(0,    rgba(DEEP, 0));
    w.addColorStop(0.45, rgba(DEEP, 0.78));
    w.addColorStop(0.88, rgba(DEEP, 0.72));
    w.addColorStop(1,    rgba(SEA,  0.52));
    water = w;

    const s = ctx.createLinearGradient(0, yShore, 0, H);
    /* The beach keeps its tone almost all the way down and then goes in
       a hurry. Faded evenly it came out a sixth of its own strength by
       mid-beach, which put the shell and the crab on an unlit floor. */
    s.addColorStop(0,    rgba(SAND, 0.64));
    s.addColorStop(0.72, rgba(SAND, 0.52));
    s.addColorStop(0.93, rgba(SAND, 0.2));
    s.addColorStop(1,    rgba(SAND, 0));
    sandGrad = s;

    /* The index is fixed over the right of the field at every width it
       exists at, and foam is the brightest thing on the page. Rather than
       keep the composition out of that band, the band is erased on a long
       gradient — far enough from full strength at the left edge of it that
       the eye reads a shore running off into the dark. */
    const g = ctx.createLinearGradient(W * GUARD, 0, W, 0);
    g.addColorStop(0,    'rgba(0, 0, 0, 0)');
    g.addColorStop(0.4,  'rgba(0, 0, 0, 0.56)');
    g.addColorStop(0.72, 'rgba(0, 0, 0, 0.9)');
    g.addColorStop(1,    'rgba(0, 0, 0, 0.96)');
    guardGrad = g;

    /* The light in the water. It is drawn inside the figure for the same
       reason the ice's was: it has to sit under the shapes and still be
       gone before the close's own bottom edge, and one mask over the whole
       figure is what gets both. Centred left of middle and on the break,
       because that is where the composition is — the right of the field
       belongs to the index, and a glow under it would be the one thing
       the guard cannot take back. */
    const lx = W * 0.34, ly = yBreak + (yShore - yBreak) * 0.4;
    const lr = Math.max(W * 0.42, H * 0.9);
    const lg = ctx.createRadialGradient(lx, ly, 0, lx, ly, lr);
    lg.addColorStop(0,    rgba(LIT, 0.14));
    lg.addColorStop(0.42, rgba(LIT, 0.055));
    lg.addColorStop(1,    rgba(LIT, 0));
    glow = lg;

    buildGrain();
    seedGlints();
  }

  /* Sand is not a flat fill. The grain is drawn once into an offscreen
     canvas and stamped each frame, because a thousand dots a frame is the
     one thing on this page that would show up in a profile. */
  function buildGrain() {
    const g = document.createElement('canvas');
    g.width = Math.max(1, Math.round(W));
    g.height = Math.max(1, Math.round(H - yShore));
    const gc = g.getContext('2d');
    const n = Math.round(g.width * g.height / 620);
    for (let i = 0; i < n; i++) {
      const y = Math.random() * g.height;
      // Coarser and brighter up the beach, where the sand is dry.
      gc.fillStyle = rgba(FOAM, 0.016 + 0.05 * (y / g.height));
      gc.fillRect(Math.random() * g.width, y, 1.1 * S, 1.1 * S);
    }
    grain = g;
  }

  /* A scatter of specular glints, so the open water is not empty while the
     waves are between breaks. They sit still and breathe; water this far
     off does not travel visibly. */
  function seedGlints() {
    glints = [];
    const n = Math.round(W / 46);
    for (let i = 0; i < n; i++) {
      glints.push({
        x: Math.random() * W,
        y: rand(yRise, yBreak - 6 * S),
        r: rand(0.5, 1.5) * S,
        ph: rand(0, TAU),
        sp: rand(0.0006, 0.0017)
      });
    }
  }

  /* ─── waves ───
     A wave is five numbers and a shape. `swell` is how long it takes to
     come in, `run` how long the wash takes to reach its mark, `back` how
     long it takes to drain off; `reach` is how far up the sand this
     particular one gets, which is what makes a set look like a set rather
     than a metronome. */
  function spawnWave() {
    const w = {
      t: 0,
      swell: rand(3600, 4800),
      run:   rand(1250, 1750),
      back:  rand(2600, 3500),
      amp:   rand(13, 24),
      k:     rand(0.7, 1.5),
      k2:    rand(2.2, 3.6),
      ph:    rand(0, TAU),
      reach: rand(0.62, 1),
      tilt:  rand(-1, 1),     // the swash line is never level with the page
      broke: false,
      shell: null,
      // Walked through in order, not drawn at random: two neighbours in the
      // same blue read as one wave that stuttered.
      tone: WAVES[hue = (hue + 1) % WAVES.length]
    };
    /* How far up the beach this one gets is also where it leaves what it
       is carrying, so the shells end up at different heights and the sea
       takes the low ones back first. */
    /* A wave carrying something runs a middling way up the beach and no
       further, which is where a shell is found anyway: the strand line,
       not the back of the sand. It is also the only part of the figure a
       reader reliably sees. The sea is the last thing on the page and its
       foot is the page's foot, so a shell left high on the beach sat
       within 80px of the final pixel of the document and was missed by
       anyone who stopped scrolling a moment early. Set here it lands
       around the middle of the field instead, with twice that clearance.

       A shell this far down the beach is inside the band the ordinary
       waves work, so the washes run over it. That is the right way round:
       the shells and the crab are painted before the washes, so the water
       passes over them as a film rather than under them, and an empty
       shell is carried off by the next wave that reaches it instead of
       waiting out its own timer. */
    if (wantShell) {
      w.reach = rand(0.48, 0.66);
      w.shell = { x: rand(0.16, 0.34) * W };
      wantShell = false;
    }
    waves.push(w);
    return w;
  }

  /* The arc has to start almost at once and then keep coming: a reader who
     scrolls to the foot of a page and waits ten seconds for something to
     happen has already gone. So the wave that carries a shell is not waited
     for, it is sent — spawned four fifths of the way through its own run in
     and given a short wash, so it breaks within a second of being asked for
     and sets the shell down inside two. The crab is out by three. After
     that it is just the next wave's turn, every few seconds, until the
     beach is full. */
  function sendShell() {
    // Strictly one at a time: nothing is sent while the last shell is still
    // on the sand or its crab is still walking. The wait is short, because
    // this is a loop and not a queue.
    if (shells.length || crabs.length) { nextShell = 900; return; }
    wantShell = true;
    const w = spawnWave();
    w.t = w.swell * 0.8;
    w.run = rand(900, 1200);
    nextWave = rand(1500, 2400);   // this one counts as its turn's wave
    nextShell = rand(2200, 3400);
  }

  // The wave's own profile, in units of its amplitude: two sines of
  // different frequency, so no crest repeats across the width.
  const wob = (w, x) =>
    Math.sin(w.k * TAU * x / W + w.ph) + 0.42 * Math.sin(w.k2 * TAU * x / W + w.ph * 1.7);

  /* Where the sand starts. Not a horizontal: filled from a flat yShore the
     beach announced itself with a ruled line across the full width, which
     is the same fault the ice's shapes were drawn to y=240 to avoid. A
     shoreline is a curve, and a still one — this is the line the sea
     returns to, not a wave. */
  const shoreOf = (x) =>
    yShore + (Math.sin(x / W * TAU * 1.3 + 0.7) * 3.6
            + Math.sin(x / W * TAU * 3.1 + 2.2) * 1.9) * S;

  function shorePath(to) {
    const stepX = Math.max(10, W / 90);
    ctx.beginPath();
    ctx.moveTo(0, shoreOf(0));
    for (let x = stepX; x <= W; x += stepX) ctx.lineTo(x, shoreOf(x));
    ctx.lineTo(W, shoreOf(W));
    ctx.lineTo(W, to);
    ctx.lineTo(0, to);
    ctx.closePath();
  }

  // How far the wash has got, 0 at the break and 1 at this wave's mark.
  function washR(w) {
    const tw = w.t - w.swell;
    if (tw < 0) return 0;
    if (tw < w.run) return easeOut(tw / w.run);
    return Math.max(0, 1 - easeBoth(Math.min(1, (tw - w.run) / w.back)));
  }

  // The swash line: where the water meets the sand, across the width.
  const leadY = (w, x, r) =>
    yBreak + w.reach * r * runPx
           + wob(w, x * 1.6) * 3.4 * S
           + w.tilt * (x / W - 0.5) * 14 * S;

  function breakUp(w) {
    for (let i = 0; i < 16; i++) {
      const x = Math.random() * W;
      specks.push({
        x, y: yBreak + wob(w, x) * w.amp * S + rand(-2, 2) * S,
        vx: rand(-0.012, 0.012), vy: rand(0.004, 0.03),
        r: rand(0.7, 2.2) * S, a: rand(0.3, 0.75), fade: rand(0.0005, 0.0013)
      });
    }
  }

  /* ─── the arrival ───
     A shell is never placed. It rides its wave's swash line until the wash
     turns, and is left wherever the water left it; a beat later the crab
     comes out and goes its own way, and neither is tied to the other
     again. The wave it rode in on is a different wave every time, so the
     same loop lands somewhere new on every turn of it. */
  function stepShells(dt) {
    for (let i = shells.length - 1; i >= 0; i--) {
      const sh = shells[i];
      sh.t += dt;
      if (sh.state === 'rest' && sh.t > 520) { sh.state = 'open'; sh.t = 0; }
      if (sh.state === 'open') {
        sh.lid = Math.min(1, sh.t / 800);
        if (!sh.hatched && sh.t > 240) {
          sh.hatched = true;
          if (crabs.length < MAX_CRABS) {
            crabs.push({
              x: sh.x - 3 * S, y: sh.y - 1 * S, a: 0, scale: 0.55,
              gait: rand(0, TAU), go: 1400, moving: true, state: 'out', t: 0,
              vx: -rand(0.042, 0.06) * S, vy: rand(0.004, 0.011) * S, drop: 0
            });
          }
        }
        if (sh.t > 800) { sh.state = 'empty'; sh.t = 0; }
      }
      /* Once its crab has gone there is nothing left in it, and nothing
         else happens until the sea has it back. A wash may reach it first;
         if none does, it goes anyway, because the loop is the point. */
      if (sh.state === 'empty' && !crabs.length && sh.t > 1600) {
        sh.state = 'float';
        sh.t = 0;
      }
      if (sh.state === 'float') {
        sh.y -= dt * 0.028 * S;
        sh.a -= dt / 620;
        if (sh.a <= 0) { shells.splice(i, 1); nextShell = rand(2200, 3600); }
      }
    }
  }

  function stepCrabs(dt) {
    for (let i = crabs.length - 1; i >= 0; i--) {
      const c = crabs[i];
      c.t += dt;
      if (c.state === 'out') {
        // Out of the shell: it comes up before it goes anywhere.
        const u = Math.min(1, c.t / 900);
        c.a = u;
        c.scale = 0.55 + 0.45 * u;
        c.x -= dt * 0.006 * S;
        c.y += dt * 0.004 * S;
        if (u >= 1) { c.state = 'walk'; c.t = 0; }
        continue;
      }
      /* Sideways, in bursts. A crab that crossed the field at one speed
         would read as a sprite on a tween; the stop is what makes it an
         animal. Legs only tick while it is actually going, and no two of
         them are in step, because they came out of different shells. */
      c.go -= dt;
      if (c.go <= 0) {
        c.moving = !c.moving;
        c.go = c.moving ? rand(1100, 2400) : rand(220, 520);
        if (c.moving) c.vy = rand(0.003, 0.012) * S;
      }
      if (c.moving) {
        c.gait += dt * 0.016;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        c.drop -= dt;
        if (c.drop <= 0) {
          c.drop = 360;
          prints.push({ x: c.x + rand(-8, 8) * S, y: c.y + 8.5 * S, a: 0.34 });
          prints.push({ x: c.x + rand(-8, 8) * S, y: c.y + 6.5 * S, a: 0.26 });
        }
      }
      /* It walks out of the lit part of the field and the dark takes it.
         The fade is short and late: begun early it spent most of the walk
         as a ghost, and a crab you can barely see is not a crab leaving,
         it is a rendering fault. */
      const edge = Math.min(1, Math.max(0, (c.x - 0.03 * W) / (0.055 * W)));
      const low  = Math.min(1, Math.max(0, (H * 0.97 - c.y) / (H * 0.07)));
      c.a = Math.min(edge, low);
      if (c.a <= 0) crabs.splice(i, 1);
    }
  }

  function step(dt) {
    nextWave -= dt;
    if (nextWave <= 0 && waves.length < 7) {
      spawnWave();
      nextWave = rand(1500, 2400);
    }
    nextShell -= dt;
    if (nextShell <= 0) sendShell();

    let reached = yShore, top = null;
    for (let i = waves.length - 1; i >= 0; i--) {
      const w = waves[i];
      w.t += dt;
      const tw = w.t - w.swell;
      if (tw >= 0 && !w.broke) { w.broke = true; breakUp(w); }
      if (tw >= 0) {
        const r = washR(w);
        const y = leadY(w, W * 0.5, r);
        if (y > reached) { reached = y; top = { w, r }; }
        // Its high-water mark, left on the sand as a lace of foam.
        if (tw > w.run && !w.marked) {
          w.marked = true;
          marks.push({ w, r: w.reach, a: 0.5 });
        }
        // The shell rides the swash out and is set down when it turns.
        if (w.shell) {
          const sx = w.shell.x;
          if (tw < w.run) {
            w.shell.y = leadY(w, sx, r) - 3 * S;
          } else {
            /* Not on the line itself. A draining wash does not file what it
               is carrying along its own edge: it drops it anywhere in the
               last stretch, which is what keeps five shells from reading as
               a string of beads threaded on the swash. Size varies too,
               because they are shells and not one shell drawn five times. */
            shells.push({
              /* Never above the waterline the sand starts at: the scatter
                 is seaward, and a weak wash plus an unlucky draw would
                 otherwise set a shell down on the water. */
              x: sx, y: Math.max(shoreOf(sx) + 7 * S, w.shell.y - rand(1, 22) * S),
              state: 'rest', t: 0, lid: 0, a: 1, hatched: false,
              turn: rand(-0.5, 0.5), scale: rand(0.78, 1.18)
            });
            w.shell = null;
          }
        }
      }
      if (w.t > w.swell + w.run + w.back) waves.splice(i, 1);
    }

    /* Wet sand is a memory of where the sea has just been, and it dries
       from the top of the beach down. One number holds it, because the
       waterline is one number. */
    if (reached > wetTo) wetTo = reached;
    else wetTo = yShore + (wetTo - yShore) * Math.exp(-dt / 7000);

    /* A wash that reaches a shell the crab has already left takes it back
       out. One that still has something in it is spared, which is not
       oceanography: a wave that swallowed a shell two seconds before it
       opened would read as a bug every time it happened. */
    if (top) {
      for (const sh of shells) {
        // Well past it, not merely level with it: a wash that stops at a
        // shell's own line has not picked it up, it has lapped it.
        if (sh.state === 'empty' && leadY(top.w, sh.x, top.r) > sh.y + 11 * S) {
          sh.state = 'float';
          sh.t = 0;
        }
      }
    }

    stepShells(dt);
    stepCrabs(dt);

    for (let i = specks.length - 1; i >= 0; i--) {
      const s = specks[i];
      s.x += s.vx * dt; s.y += s.vy * dt; s.a -= s.fade * dt;
      if (s.a <= 0) specks.splice(i, 1);
    }
    for (let i = marks.length - 1; i >= 0; i--) {
      marks[i].a -= dt / 4200;
      if (marks[i].a <= 0) marks.splice(i, 1);
    }
    for (let i = prints.length - 1; i >= 0; i--) {
      prints[i].a -= dt / 5600;
      if (prints[i].a <= 0) prints.splice(i, 1);
    }
    if (specks.length > 170) specks.splice(0, specks.length - 170);
    // Five crabs printing the sand twice a step fills this fast.
    if (prints.length > 140) prints.splice(0, prints.length - 140);
  }

  /* ─── painting ─── */

  function wavePath(w, yOf, from, to) {
    const stepX = Math.max(10, W / 90);
    ctx.beginPath();
    ctx.moveTo(0, yOf(0));
    for (let x = stepX; x <= W; x += stepX) ctx.lineTo(x, yOf(x));
    ctx.lineTo(W, yOf(W));
    if (to !== undefined) { ctx.lineTo(W, to); ctx.lineTo(0, to); ctx.closePath(); }
  }

  function paintSwell(w) {
    const u = Math.min(1, w.t / w.swell);
    // Accelerating toward the viewer: perspective, not physics.
    const yc = yRise + (yBreak - yRise) * (0.45 * u + 0.55 * u * u);
    const a  = w.amp * (0.22 + 0.78 * u * u) * S;
    const yOf = (x) => yc + wob(w, x) * a;

    /* A wave is a body of water and not a line on it. Each one is filled
       from its own crest down to the sand and left translucent, so the
       swells stack: four of them on the water at once put four depths of
       blue into the same band, which is the whole of what makes a flat
       field read as a sea. Drawn far to near, so the near ones cover the
       far ones rather than the other way about. */
    const body = ctx.createLinearGradient(0, yc - a, 0, yShore);
    body.addColorStop(0,    rgba(w.tone.lit,  0.08 + 0.17 * u));
    body.addColorStop(0.1,  rgba(w.tone.body, 0.2 + 0.38 * u));
    body.addColorStop(0.46, rgba(w.tone.body, 0.09 + 0.19 * u));
    body.addColorStop(1,    rgba(DEEP, 0));
    ctx.fillStyle = body;
    wavePath(w, yOf, 0, yShore + 2);
    ctx.fill();

    // The crest, with the light coming through the back of it.
    ctx.strokeStyle = rgba(w.tone.lit, 0.16 + 0.64 * u * u);
    ctx.lineWidth = (1 + 2.1 * u) * S;
    wavePath(w, yOf);
    ctx.stroke();

    // The lip going over, in the last fifth of the run in.
    if (u > 0.8) {
      ctx.strokeStyle = rgba(FOAM, ((u - 0.8) / 0.2) * 0.82);
      ctx.lineWidth = (1 + 2.4 * S) * ((u - 0.8) / 0.2 + 0.4);
      wavePath(w, (x) => yOf(x) - 0.6 * S);
      ctx.stroke();
    }
  }

  function paintWash(w) {
    const r = washR(w);
    if (r <= 0.001) return;
    const tw = w.t - w.swell;
    const life = tw < w.run ? 1 : Math.max(0, 1 - (tw - w.run) / (w.back * 1.15));
    const yOf = (x) => leadY(w, x, r);

    /* The sheet is a film and not a slab: it carries almost nothing back
       at the break and almost all of it at the edge, where the water is
       actually turning over. Filled flat it read as fog over the bottom of
       the page, which is the one thing a thin sheet of water does not do. */
    const mid = leadY(w, W * 0.5, r);
    const g = ctx.createLinearGradient(0, yBreak, 0, Math.max(yBreak + 6, mid));
    const top = (0.02 + 0.04 * (1 - r)) * life;
    g.addColorStop(0, rgba(FOAM, top * 0.4));
    g.addColorStop(0.6, rgba(FOAM, top));
    g.addColorStop(1, rgba(FOAM, (0.07 + 0.11 * (1 - r)) * life));
    ctx.fillStyle = g;
    wavePath(w, yOf, 0, yBreak - 4 * S);
    ctx.fill();

    /* Its edge, which is the only hard line the sea is allowed, and the
       one that has to carry the whole thing: a swash is read by its lace
       and not by the film behind it. Doubled — a bright hairline over a
       softer, wider one, so it is crisp without being drawn in chalk. */
    ctx.strokeStyle = rgba(FOAM, (0.1 + 0.16 * (1 - r * 0.5)) * life);
    ctx.lineWidth = (2.6 + 2.2 * (1 - r)) * S;
    wavePath(w, yOf);
    ctx.stroke();
    ctx.strokeStyle = rgba(FOAM, (0.4 + 0.5 * (1 - r * 0.5)) * life);
    ctx.lineWidth = 1.15 * S;
    wavePath(w, yOf);
    ctx.stroke();

    /* Foam is granular at its edge. Six specks a frame along the line,
       thrown where the water is actually working, is the difference
       between a lace and a drawn curve. */
    if (life > 0.35 && specks.length < 130) {
      for (let i = 0; i < 3; i++) {
        const x = Math.random() * W;
        specks.push({
          x, y: yOf(x) - rand(0, 5) * S,
          vx: rand(-0.004, 0.004), vy: rand(-0.004, 0.006),
          r: rand(0.5, 1.7) * S, a: rand(0.25, 0.6) * life,
          fade: rand(0.0008, 0.002)
        });
      }
    }
  }

  function paintMarks() {
    for (const m of marks) {
      const yOf = (x) => leadY(m.w, x, m.r);
      ctx.strokeStyle = rgba(FOAM, m.a * 0.34);
      ctx.lineWidth = 1.1 * S;
      wavePath(m.w, yOf);
      ctx.stroke();
    }
  }

  function paintShell(shell) {
    const s = 13 * S * (shell.scale || 1);
    ctx.save();
    ctx.translate(shell.x, shell.y);
    ctx.rotate(shell.turn * 0.25);
    ctx.globalAlpha = shell.a;

    // The shadow it casts on wet sand, which is what sets it down.
    ctx.fillStyle = rgba(WET, 0.5);
    ctx.beginPath();
    ctx.ellipse(0, s * 0.42, s * 1.25, s * 0.34, 0, 0, TAU);
    ctx.fill();

    // The lower valve, and the upper one tipping off it.
    const valve = (lift) => {
      ctx.save();
      ctx.rotate(-lift * 0.9);
      ctx.beginPath();
      ctx.moveTo(-s, s * 0.34);
      ctx.quadraticCurveTo(-s * 0.95, -s * 0.9, 0, -s * 1.05);
      ctx.quadraticCurveTo(s * 0.95, -s * 0.9, s, s * 0.34);
      ctx.closePath();
      const g = ctx.createLinearGradient(0, -s, 0, s * 0.4);
      g.addColorStop(0, rgba(SHELL, 0.95));
      g.addColorStop(1, rgba(SHELL, 0.52));
      ctx.fillStyle = g;
      ctx.fill();
      // Ribs: a scallop is read by its ribs long before its outline.
      ctx.strokeStyle = rgba(WET, 0.3);
      ctx.lineWidth = 0.7 * S;
      for (let i = -2; i <= 2; i++) {
        ctx.beginPath();
        ctx.moveTo(i * s * 0.12, s * 0.3);
        ctx.lineTo(i * s * 0.36, -s * 0.9);
        ctx.stroke();
      }
      ctx.restore();
    };
    if (shell.state === 'rest') { valve(0); }
    else { valve(0); valve(0.55 + 0.45 * (shell.lid || 1)); }
    ctx.restore();
  }

  function paintCrab(crab) {
    const s = 9 * S * crab.scale;
    const g = crab.gait;
    ctx.save();
    ctx.translate(crab.x, crab.y);
    ctx.globalAlpha = crab.a;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Eight legs in two sets of four, so half are always on the sand.
    ctx.strokeStyle = rgba(CRAB, 0.9);
    ctx.lineWidth = 1.25 * S;
    for (let side = -1; side <= 1; side += 2) {
      for (let i = 0; i < 4; i++) {
        const sw = Math.sin(g + ((i + (side > 0 ? 1 : 0)) % 2) * Math.PI);
        const lift = Math.max(0, sw);
        const fan = (i - 1.5) * 0.34;
        const len = s * (1.45 - Math.abs(i - 1.5) * 0.1);
        const hx = side * s * 0.7, hy = (i - 1.5) * s * 0.26;
        ctx.beginPath();
        ctx.moveTo(hx, hy);
        ctx.lineTo(hx + side * len * 0.6, hy - s * 0.72 + fan * s * 0.2);
        ctx.lineTo(hx + side * len + sw * s * 0.4, hy + s * (0.95 - lift * 0.4) + fan * s * 0.5);
        ctx.stroke();
      }
    }

    /* Two claws, held out in front and a little up — a crab walking
       sideways keeps them between itself and wherever it is going. Drawn
       as an arm, a hand and two fingers: raised straight up they read as
       antennae, which is an insect, and an insect is not what came out of
       the shell. The leading one is the bigger, and it opens and closes
       as the crab goes. */
    const claw = (side, size, open) => {
      const bx = side * s * 0.8, by = s * 0.08;
      const ex = bx + side * s * 1.25 * size, ey = by - s * 0.42 * size;
      ctx.strokeStyle = rgba(CRAB, 0.92);
      ctx.lineWidth = 1.9 * S * size;
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.quadraticCurveTo(bx + side * s * 0.75 * size, by + s * 0.12, ex, ey);
      ctx.stroke();
      // The hand, and the gap it opens.
      ctx.fillStyle = rgba(CRAB, 0.96);
      ctx.beginPath();
      ctx.ellipse(ex, ey, s * 0.46 * size, s * 0.3 * size, side * -0.42, 0, TAU);
      ctx.fill();
      ctx.lineWidth = 1.5 * S * size;
      ctx.lineCap = 'round';
      const fx = ex + side * s * 0.62 * size, fy = ey - s * 0.22 * size;
      ctx.beginPath();
      ctx.moveTo(ex + side * s * 0.2 * size, ey - s * 0.12 * size);
      ctx.lineTo(fx, fy - s * 0.2 * open * size);
      ctx.moveTo(ex + side * s * 0.2 * size, ey + s * 0.1 * size);
      ctx.lineTo(fx, fy + s * 0.26 * open * size);
      ctx.stroke();
    };
    claw(-1, 1.1, 0.55 + 0.45 * (0.5 + 0.5 * Math.sin(g * 0.6)));   // leading
    claw(1, 0.8, 0.5);

    // The carapace, wider than it is deep, lit from the sky side.
    const body = ctx.createLinearGradient(0, -s * 0.8, 0, s * 0.8);
    body.addColorStop(0, rgba(SHELL, 0.72));
    body.addColorStop(0.45, rgba(CRAB, 0.98));
    body.addColorStop(1, rgba(CRAB, 0.6));
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.ellipse(0, 0, s * 1.08, s * 0.74, 0, 0, TAU);
    ctx.fill();

    // Eye stalks. Two dots is the whole difference between an animal and
    // a pebble with legs.
    ctx.strokeStyle = rgba(CRAB, 0.9);
    ctx.lineWidth = 1.1 * S;
    ctx.beginPath();
    ctx.moveTo(-s * 0.3, -s * 0.5); ctx.lineTo(-s * 0.36, -s * 1.1);
    ctx.moveTo(s * 0.3, -s * 0.5);  ctx.lineTo(s * 0.36, -s * 1.1);
    ctx.stroke();
    ctx.fillStyle = rgba(SHELL, 0.95);
    ctx.beginPath();
    ctx.arc(-s * 0.36, -s * 1.16, s * 0.2, 0, TAU);
    ctx.arc(s * 0.36, -s * 1.16, s * 0.2, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  function paint(now) {
    ctx.clearRect(0, 0, W, H);

    ctx.fillStyle = water;
    ctx.fillRect(0, 0, W, yShore + 1);
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    for (const gl of glints) {
      const a = 0.06 + 0.14 * (0.5 + 0.5 * Math.sin(now * gl.sp + gl.ph));
      ctx.fillStyle = rgba(LIT, a);
      ctx.fillRect(gl.x, gl.y, gl.r * 3.2, gl.r);
    }

    // Far to near: the array is oldest first, and oldest is nearest.
    for (let i = waves.length - 1; i >= 0; i--) {
      if (waves[i].t < waves[i].swell) paintSwell(waves[i]);
    }

    // The waterline the sea returns to between waves.
    ctx.save();
    shorePath(H);
    ctx.clip();
    ctx.fillStyle = sandGrad;
    ctx.fillRect(0, yShore - 10 * S, W, H - yShore + 10 * S);
    if (grain) ctx.drawImage(grain, 0, yShore);
    if (wetTo > yShore + 1) {
      const g = ctx.createLinearGradient(0, yShore - 6 * S, 0, wetTo);
      g.addColorStop(0, rgba(WET, 0.7));
      g.addColorStop(0.7, rgba(WET, 0.44));
      g.addColorStop(1, rgba(WET, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, yShore - 6 * S, W, wetTo - yShore + 6 * S);
    }
    ctx.restore();

    for (const p of prints) {
      ctx.fillStyle = rgba(WET, p.a);
      ctx.fillRect(p.x, p.y, 1.6 * S, 1.2 * S);
    }

    paintMarks();
    // Up the beach first, so a shell nearer the reader laps the one behind.
    shells.slice().sort((a, b) => a.y - b.y).forEach(paintShell);
    crabs.slice().sort((a, b) => a.y - b.y).forEach(paintCrab);

    for (const w of waves) if (w.t >= w.swell) paintWash(w);

    for (const s of specks) {
      ctx.fillStyle = rgba(FOAM, s.a);
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, TAU);
      ctx.fill();
    }

    // The right of the field goes to the index.
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = guardGrad;
    ctx.fillRect(W * GUARD, 0, W - W * GUARD, H);
    ctx.globalCompositeOperation = 'source-over';
  }

  function frame(now) {
    const dt = Math.min(now - last, 50);
    last = now;
    step(dt);
    paint(now);
    raf = requestAnimationFrame(frame);
  }

  /* The canvas only replaces the still once it is actually running: the
     two have to agree at the instant the script starts, and a `scripting`
     query cannot know when that is. Off-screen and in a background tab it
     stops dead — the still does not come back, because nobody is looking
     at either of them. */
  function start() {
    if (raf || !onScreen || reduced.matches) return;
    fig.dataset.live = '';
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }
  function stop() {
    if (raf) { cancelAnimationFrame(raf); raf = null; }
  }

  new IntersectionObserver(([e]) => {
    onScreen = e.isIntersecting;
    onScreen ? start() : stop();
  }, { threshold: 0 }).observe(fig);

  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  reduced.addEventListener('change', () => {
    if (reduced.matches) {
      // Hand the field back to the still, and leave nothing half-drawn.
      stop();
      fig.removeAttribute('data-live');
      ctx.clearRect(0, 0, W, H);
    } else {
      start();
    }
  });

  let rt;
  window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(resize, 150); });

  resize();
  start();
})();
