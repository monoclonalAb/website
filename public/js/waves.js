// The waves: ASCII across Home and in each reading page's gutters. The
// background field samples at 12Hz (spread progressively across frames so it
// never stalls), while pointer wakes, koi, scrolling and divider drags render
// at the display's full refresh rate (up to 240fps+) via instanced WebGL with
// a Canvas 2D sprite-atlas fallback.
//
// The field is a CPU sampling of Maxime Heckel's Dithered Waves, not a
// sine-wave approximation. Source: blog.maximeheckel.com /
// Widgets/Retro/waves.ts (MIT, © 2024 Maxime Heckel). Classic noise:
// webgl-noise (MIT, © 2011–2016 Stefan Gustavson / Ashima Arts). Full notices
// and source links: public/waves/LICENSE.txt.
"use strict";

(() => {
  const script = document.currentScript;
  const GLYPHS = ".,:;+xX#MW@'";
  const GLYPH_COUNT = GLYPHS.length;
  const FIRST_HEAVY = GLYPHS.indexOf("x");
  const clamp = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const mix = (a, b, t) => a + (b - a) * t;

  // Precomputed tables for bit-exact classic 2D Perlin noise (mod 289).
  const PERM = new Int16Array(578);
  const GX = new Float32Array(289);
  const GY = new Float32Array(289);
  for (let i = 0; i < 578; i++) {
    const m = i % 289;
    PERM[i] = ((m * 34 + 1) * m) % 289;
  }
  for (let i = 0; i < 289; i++) {
    let gx = (i / 41 - Math.floor(i / 41)) * 2 - 1;
    const gy = Math.abs(gx) - 0.5;
    gx -= Math.floor(gx + 0.5);
    const norm = 2.3 * (1.79284291400159 - 0.85373472095314 * (gx * gx + gy * gy));
    GX[i] = norm * gx;
    GY[i] = norm * gy;
  }

  function noise(x, y) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    let mx = ix % 289;
    if (mx < 0) mx += 289;
    let my = iy % 289;
    if (my < 0) my += 289;
    const px0 = PERM[mx];
    const px1 = PERM[mx + 1];
    const h00 = PERM[px0 + my];
    const h10 = PERM[px1 + my];
    const h01 = PERM[px0 + my + 1];
    const h11 = PERM[px1 + my + 1];
    const n00 = GX[h00] * fx + GY[h00] * fy;
    const n10 = GX[h10] * (fx - 1) + GY[h10] * fy;
    const n01 = GX[h01] * fx + GY[h01] * (fy - 1);
    const n11 = GX[h11] * (fx - 1) + GY[h11] * (fy - 1);
    const nx0 = n00 + (n10 - n00) * u;
    const nx1 = n01 + (n11 - n01) * u;
    return nx0 + (nx1 - nx0) * v;
  }

  function fbm(x, y) {
    let value = -0.2;
    let amplitude = 1;
    // Keep the source's eight octaves, 2.5 frequency and 0.35 persistence.
    for (let octave = 0; octave < 8; octave++) {
      const n = noise(x, y);
      value += amplitude * (n < 0 ? -n : n);
      x *= 2.5;
      y *= 2.5;
      amplitude *= 0.35;
    }
    return value;
  }

  function waveDensity(x, y, time) {
    // Source: fbm(p - fbm(p + fbm(p - time * 0.05))).
    const t = time * 0.05;
    const inner = fbm(x - t, y - t);
    const warp = fbm(x + inner, y + inner);
    return fbm(x - warp, y - warp);
  }

  // Pre-scaled 8×8 Bayer dither threshold: (BAYER[i] / 64 - 0.5) * 0.12.
  const BAYER = Float32Array.from(
    [
      0, 48, 12, 60, 3, 51, 15, 63, 32, 16, 44, 28, 35, 19, 47, 31, 8, 56, 4,
      52, 11, 59, 7, 55, 40, 24, 36, 20, 43, 27, 39, 23, 2, 50, 14, 62, 1, 49,
      13, 61, 34, 18, 46, 30, 33, 17, 45, 29, 10, 58, 6, 54, 9, 57, 5, 53, 42,
      26, 38, 22, 41, 25, 37, 21,
    ],
    (v) => (v / 64 - 0.5) * 0.12,
  );

  // Precomputed pow(x, 1.4) for x in [0, 1] -> avoids Math.pow per cell.
  const POW14 = new Float32Array(256);
  for (let i = 0; i < 256; i++) POW14[i] = Math.pow(i / 255, 1.4);

  // One shallow sheet of water spans every page. Height lives at
  // each character, velocity between neighbours. Pushing one cell sends
  // water into the next, so strokes merge rather than drawing separate rings.
  // Fixed 60Hz steps keep the physics identical at any refresh rate; sub-frame
  // interpolation lets the glyphs glide smoothly at 120–240fps+.
  const STEP = 1000 / 60;
  const PAD = 10; // Let waves die out beyond the visible edges.
  const WAKE_MS = 4500;
  const LAYERS = ["height", "prevHeight", "vx", "vy", "dx", "prevDx", "dy", "prevDy"];

  // Absorb outgoing waves in the padding. The screen edge isn't a wall.
  function edgeLoss(row, col, maxR, maxC) {
    const edge = Math.min(row, maxR - row, col, maxC - col);
    return 0.025 * Math.max(0, PAD - edge);
  }

  // Carry a wake sideways without blurring its finer ripples. Use both
  // neighbours (second-order advection) and keep the old left sample.
  function drift(layer, start, end, flow) {
    const west = 0.5 * flow * (flow + 1);
    const east = 0.5 * flow * (flow - 1);
    let left = layer[start - 1];
    for (let i = start; i < end; i++) {
      const here = layer[i];
      layer[i] = here + west * (left - here) + east * (layer[i + 1] - here);
      left = here;
    }
  }

  class Water {
    path = [];
    pathHead = 0;
    onset = null; // Time of the first push in this pointer stroke or drop.
    last = null; // Only the pointer needs its previous position remembered.
    lastStir = null;
    cells = null;
    pigment = null;
    time = 0;

    reset() {
      this.path.length = 0;
      this.pathHead = 0;
      this.onset = this.last = this.lastStir = this.cells = this.pigment = null;
    }

    // During a lull, draw with the 12 Hz texture. The same fixed steps
    // still run between samples. A tap or tail stroke wakes both halves.
    needsFrame() {
      return this.pathHead < this.path.length || this.pigment !== null || this.cells !== null;
    }

    // Push outwards like a fingertip, but along the whole word. Moving
    // water instead of adding it leaves a trough behind the crest.
    press({ left, right, y, strength }, pitchX, pitchY) {
      const { stride, rowsTotal, vx, vy } = this.cells;
      const centre = y / pitchY;
      for (let col = PAD; col < stride - PAD; col++) {
        const x = (col - PAD + 0.5) * pitchX;
        const nearest = Math.max(left, Math.min(x, right));
        const dx = (x - nearest) / pitchX;
        if (Math.abs(dx) > 12) continue;
        for (let row = PAD; row < rowsTotal - PAD; row++) {
          const dy = row - PAD + 0.5 - centre;
          if (Math.abs(dy) > 10) continue;
          const push = strength * Math.exp(-dx * dx / 18 - dy * dy / 12);
          const i = row * stride + col;
          vx[i] += dx * push;
          vy[i] += dy * push;
        }
      }
    }

    // Spread the push along the entire stroke, even on a fast sweep.
    stir(point, pitchX, pitchY) {
      if (point.word) return this.press(point.word, pitchX, pitchY);
      // The reading marker, noses and tail tips each trace their own
      // stroke. Never connect them to the pointer or to each other.
      this.lastStir = point.time;
      const origin = point.barFrom || point.fishFrom;
      const continuing = !point.newStroke && this.last && !this.last.drop && point.time - this.last.time < 160;
      const from = origin || (continuing && !point.drop ? this.last : point);
      if (!origin) {
        // A drop and the pointer stroke that led up to it are separate
        // disturbances, even when their waves reach a fish together.
        if (from === point) this.onset = point.time;
        this.last = point;
      }
      const dx = point.x - from.x;
      const dy = point.y - from.y;
      const length = Math.hypot(dx, dy);
      if (origin && !length) return;
      const steps = Math.max(1, Math.ceil(length / 10));
      // A long post can scroll a screenful while the bar barely moves.
      // Carry the rows with both the bar and the paper passing under it.
      const span = point.barFrom ? point.barFrom.width / pitchX : 0;
      const carry = (dy + (point.scrollDelta ?? 0)) / (steps * 300);
      // A fin sweeps a wider patch sideways. Carry the rows with it
      // without pushing out a strong circular crest on every stroke.
      // A deeper fish moves less surface water. Scale only its new
      // stroke, not the ripples already travelling across the pond.
      const coupling = point.coupling ?? 1;
      const drag = point.fishFrom ? 0.58 * coupling : 0.72;
      const pressure = point.fishFrom ? 0.35 * coupling : 1;
      // A narrower drop excites the fine ripples behind its crest.
      const spread = point.fishFrom ? 9 : point.drop ? 4.5 : 6;
      const radius = point.fishFrom ? 7 : 6;
      const aspect = point.barFrom ? 1 : pitchY / pitchX;
      const push = point.drop ? 2.6 : from === point ? 0.48 : pressure * length / (steps * 72);
      const impulse = push * spread / 2;
      const dragX = drag * dx / (steps * 65);
      const dragY = drag * dy / (steps * 65);
      const { stride, rowsTotal, vx, vy } = this.cells;
      const maxRow = rowsTotal - 1;
      const maxCol = stride - 1;
      for (let n = 1; n <= steps; n++) {
        const t = n / steps;
        const x = (from.x + dx * t) / pitchX + PAD - 0.5;
        const y = (from.y + dy * t) / pitchY + PAD - 0.5;
        const r0 = Math.max(0, Math.ceil(y - radius));
        const r1 = Math.min(maxRow, Math.floor(y + radius));
        const right = x + span;
        const c0 = Math.max(0, Math.ceil(x - radius));
        const c1 = Math.min(maxCol, Math.floor(right + radius));
        // Only the last step hits the bottom. Send one soft current back up.
        const reflection = point.reflect && n === steps ? 0.18 : 0;
        for (let row = r0; row <= r1; row++) {
          const ry = row - y;
          const ry2 = (ry * aspect) ** 2;
          const rowOff = row * stride;
          for (let col = c0; col <= c1; col++) {
            const cx = col - Math.max(x, Math.min(col, right));
            const weight = Math.exp(-(cx * cx + ry2) / spread);
            const i = rowOff + col;
            if (span) {
              // Move the marks directly. A gentler current sends the ripple
              // on without turning whole rows into heavy characters.
              const shift = weight * carry;
              this.cells.dy[i] += shift;
              vy[i] += 0.25 * shift - weight * reflection;
              continue;
            }
            if (point.bow) {
              // Just ahead of the nose, split the current to either side
              // of the direction of travel. Leave the face behind it alone.
              const ahead = (cx * dx + ry * dy) / length;
              const side = (ry * dx - cx * dy) / length;
              const bow = 1.3 * weight * clamp(ahead);
              vx[i] += bow * (0.3 * dragX - side * dragY);
              vy[i] += bow * (0.3 * dragY + side * dragX);
              continue;
            }
            // Velocity lives on the edge. Use the pressure difference across
            // it so a drop sends water out without leaving a swirl at its centre.
            const east = Math.exp(-((cx + 1) ** 2 + ry2) / spread);
            const south = Math.exp(-(cx * cx + ((ry + 1) * aspect) ** 2) / spread);
            vx[i] += weight * dragX + (weight - east) * impulse;
            vy[i] += weight * dragY + (weight - south) * impulse / aspect;
          }
        }
      }
    }

    // Fixed timesteps keep the wake moving at the same speed on slow frames.
    advance(now, columns, rows, pitchX, pitchY, maxLag = 100) {
      if (!this.needsFrame()) return null;
      if (!this.cells) {
        const stride = columns + PAD * 2;
        const rowsTotal = rows + PAD * 2;
        const size = stride * rowsTotal;
        this.cells = { stride, rowsTotal, alpha: 1 };
        for (const name of LAYERS) this.cells[name] = new Float32Array(size);
        this.time = now - STEP;
      }
      const c = this.cells;
      const {
        stride,
        rowsTotal,
        height,
        prevHeight,
        vx,
        vy,
        dx,
        prevDx,
        dy,
        prevDy,
      } = c;
      this.time = Math.max(this.time, now - maxLag);
      while (this.time + STEP <= now + 0.01) {
        prevHeight.set(height);
        prevDx.set(dx);
        prevDy.set(dy);
        this.time += STEP;
        while (
          this.pathHead < this.path.length &&
          this.path[this.pathHead].time <= this.time
        ) {
          this.stir(this.path[this.pathHead++], pitchX, pitchY);
        }
        if (this.pathHead >= this.path.length && this.pathHead > 0) {
          this.path.length = 0;
          this.pathHead = 0;
        }
        // Lettering has its own faster, short-lived pulse. For pond waves,
        // match speeds in pixels, not cells: rows are taller than columns.
        const pond = this.lastStir !== null;
        const speedX = pond ? 0.37 : 0.34;
        const speedY = pond ? speedX * pitchX / pitchY : 0.34;
        const retention = pond ? 0.982 : 0.96;
        const maxR = rowsTotal - 1;
        const maxC = stride - 1;
        // Use the surrounding water to estimate pressure. Short waves
        // travel more slowly, trailing the main crest from a single splash.
        // Keep the true surface in prevHeight until we have the new flow.
        if (pond) {
          const vertical = Math.min(1, pitchX / pitchY) ** 2;
          for (let r = 1; r < maxR; r++) {
            const base = r * stride;
            for (let i = base + 1; i < base + maxC; i++) {
              const h = prevHeight[i];
              const across = prevHeight[i - 1] + prevHeight[i + 1] - 2 * h;
              const down = prevHeight[i - stride] + prevHeight[i + stride] - 2 * h;
              height[i] = h + 0.12 * (across + vertical * down);
            }
          }
        }
        for (let r = 1; r < maxR; r++) {
          const base = r * stride;
          for (let col = 0; col < maxC; col++) {
            const i = base + col;
            const hi = height[i];
            const drag = retention - edgeLoss(r, col, maxR, maxC);
            vx[i] = drag * vx[i] + speedX * (hi - height[i + 1]);
            vy[i] = drag * vy[i] + speedY * (hi - height[i + stride]);
          }
        }
        for (let r = 1; r < maxR; r++) {
          const base = r * stride;
          for (let col = 1; col < maxC; col++) {
            const i = base + col;
            const inflow = speedX * (vx[i - 1] - vx[i]) + speedY * (vy[i - stride] - vy[i]);
            // Smooth short ripples faster than a broad swell.
            const h = prevHeight[i];
            const change = pond ? 0.1 * (height[i] - h) : -0.02 * h;
            height[i] = h + inflow + change - edgeLoss(r, col, maxR, maxC) * h;
            // Each glyph follows the local current, then drifts back to its cell.
            dx[i] = 0.935 * dx[i] + (vx[i - 1] + vx[i]) * (1 / 12);
            dy[i] = 0.935 * dy[i] + (vy[i - stride] + vy[i]) * (1 / 12);
          }
        }
        // One gentle current across both halves. It varies with the row
        // and the tab's clock, and only carries motion already in the water.
        if (pond) {
          for (let r = 1; r < maxR; r++) {
            const y = (r - PAD + 0.5) * pitchY;
            const flow = 0.025 * noise(y / 600 + 0.5, this.time / 12000 + 1.5);
            const start = r * stride + 1;
            const end = r * stride + maxC;
            drift(height, start, end, flow);
            drift(vx, start, end, flow);
            drift(vy, start, end, flow);
            drift(dx, start, end, flow);
            drift(dy, start, end, flow);
          }
        }
        if (this.pigment && !this.pigment.step(c, this.time)) this.pigment = null;
      }
      c.alpha = clamp((now - this.time) / STEP);
      if (
        !this.pigment && this.lastStir !== null &&
        now - this.lastStir > WAKE_MS &&
        this.pathHead >= this.path.length
      ) {
        this.reset();
        return null;
      }
      return c;
    }
  }

  const water = new Water();
  // The visible water mixes every wake. Sample just the pointer's part
  // on the left, so a koi can never startle itself with its own tail.
  const incoming = new Water();

  // Pulses from the lettering share the wake's character changes but run
  // faster and stay on Home when the reader follows a link.
  const PULSE_MS = 1150;
  const PULSE_SPEED = 2;
  const FOCUS_FADE_MS = 700;
  const alphabet = document.querySelector(".alphabet");
  const curtain = document.querySelector(".curtain");
  const navigation = performance.getEntriesByType("navigation")[0]?.type;
  const back = navigation === "back_forward";
  // Land on open water even on a phone without koi or a browser
  // without cross-document transitions.
  const returning = back || (navigation !== "reload" && document.referrer.startsWith(location.origin + "/"));
  if (curtain && returning) curtain.closest(".hero").dataset.returning = "";
  let unfolding = !returning && curtain && waitForCurtain();

  // WebKit can report no CSS animations before the first frame. The pulse
  // and koi must agree on whether the curtain actually played.
  async function waitForCurtain() {
    await new Promise(requestAnimationFrame);
    await Promise.allSettled(curtain.getAnimations().map((animation) => animation.finished));
    unfolding = null;
    invalidateHomeBounds();
  }

  // Shared cached bounds for Home's alphabet rows so neither canvas forces
  // synchronous layout on every frame.
  const homeBounds = {
    valid: false,
    lastMeasureFrame: -1,
    rows: [],
    words: [],
    names: [],
    open: 0,
    observer: null,
  };

  function invalidateHomeBounds() {
    homeBounds.valid = false;
  }

  function measureHomeBounds(frameId, force, now) {
    if (homeBounds.valid && !force) return;
    if (homeBounds.lastMeasureFrame === frameId) return;
    homeBounds.lastMeasureFrame = frameId;
    homeBounds.valid = true;

    const rowEls = document.querySelectorAll(".alphabet .row");
    const { rows, words, names } = homeBounds;
    rows.length = rowEls.length;
    words.length = 0;
    names.length = 0;
    for (let i = 0; i < rowEls.length; i++) {
      const row = rowEls[i];
      const rect = row.getBoundingClientRect();
      let left = Infinity;
      let right = -Infinity;
      let spread = 0;
      // Follow both ends of the actual type, not the space reserved for
      // a fully spread link. Only the name and links survive the grey fade.
      for (const el of row.querySelectorAll(
        ".upper-text, .before, .lower > span, .prefix-text, .word, .suffix, .accent",
      )) {
        const box = el.getBoundingClientRect();
        left = Math.min(left, box.left);
        right = Math.max(right, box.right);
        if (el.matches(".word")) {
          words.push(box);
          // Follow the live 0.15em spread, including a half-finished hover.
          const style = getComputedStyle(el);
          spread = clamp((parseFloat(style.letterSpacing) || 0) / (0.15 * parseFloat(style.fontSize)));
        }
        if (el.matches(".accent")) {
          // Follow the capitals, not the empty leading above and below.
          const inset = box.height * 0.15;
          const name = {
            el, left: box.left, right: box.right,
            top: box.top + inset, bottom: box.bottom - inset,
          };
          // Keep the ink close to the outer strokes, but extend ZHENG's
          // clear area up to ERIC so no wave marks show between the lines.
          words.push({
            left: name.left + 4, right: name.right - 4,
            top: names[0]?.bottom ?? name.top + 6, bottom: name.bottom - 6,
          });
          names.push(name);
        }
      }

      // The row, not the pointer, pushes outwards as the letters part.
      // On the way back, leave the water to settle on its own.
      const before = rows[i];
      const focused = row.querySelector(".link:focus-visible");
      let focus = before?.focus;
      if (focused && focus?.until !== Infinity) focus = { frameId, since: now, until: Infinity };
      if (!focused && focus?.until === Infinity) focus.until = now + FOCUS_FADE_MS;
      rows[i] = {
        left, right, top: rect.top, bottom: rect.bottom, focus,
        spread, calm: force ? spread : before?.calm || 0,
      };
      if (!force && before && left < before.left && right > before.right &&
          (focused || row.querySelector(".link:hover"))) {
        rows[i].from = { left: before.left, right: before.right };
      }
    }
    const grip = document.querySelector(".divider:not([hidden]) span");
    if (grip) {
      const box = grip.getBoundingClientRect();
      rows.push(box);
      words.push(box);
    }
  }

  function clearance(x, y, bounds) {
    let dist2 = Infinity;
    for (let i = 0; i < bounds.length; i++) {
      const box = bounds[i];
      const dx = x < box.left ? box.left - x : x > box.right ? x - box.right : 0;
      const dy = y < box.top ? box.top - y : y > box.bottom ? y - box.bottom : 0;
      const d2 = dx * dx + dy * dy;
      if (d2 < dist2) {
        dist2 = d2;
        if (dist2 <= 144) return 0; // <= 12px: fully masked, skip sqrt
      }
    }
    if (dist2 >= 4624) return 1; // >= 68px: fully clear, skip sqrt
    return (Math.sqrt(dist2) - 12) * (1 / 56);
  }

  // Pigment lives on Home's water grid, not in the wake saved between pages.
  // The mask is never displayed: one alpha sample per cell tells us how
  // much of a real letter stroke is touching the water there.
  const DISSOLVE_MS = 2500;
  class NameInk {
    constructor(columns, rows, pitchX, pitchY, top) {
      const canvas = document.createElement("canvas");
      canvas.width = columns + 2 * PAD;
      canvas.height = rows + 2 * PAD;
      const mask = canvas.getContext("2d");
      mask.setTransform(1 / pitchX, 0, 0, 1 / pitchY, PAD, PAD);
      for (const { el, left, bottom } of homeBounds.names) {
        const style = getComputedStyle(el);
        mask.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        mask.fillText(el.textContent, left, bottom - top);
      }
      this.source = mask.getImageData(0, 0, canvas.width, canvas.height).data;
      this.amount = new Float32Array(canvas.width * canvas.height);
      this.previous = new Float32Array(this.amount.length);
      this.held = 0;
      this.drying = 0;
      const [first, last] = homeBounds.names;
      this.cx = PAD + (last.left + last.right) / (2 * pitchX);
      this.cy = PAD + ((first.bottom + last.top) / 2 - top) / pitchY;
    }

    step({ stride, rowsTotal, vx, vy }, time) {
      // The grey letters take 360ms to clear. Stop feeding immediately
      // on leaving, but carry the last ink for another 2.5 seconds.
      this.drying = homeBounds.open === 1 ? 0 : this.drying + STEP;
      if (this.drying >= DISSOLVE_MS) return false;
      // Release more ink and let it travel longer, not faster. Half the
      // extra colour arrives in ten seconds, with no hard stop after that.
      this.held = this.drying ? 0 : this.held + STEP;
      const buildup = this.held / (this.held + 10000);
      const flow = 0.075 + 0.15 * buildup;
      const retention = 0.982 + 0.016 * buildup;
      const { amount, previous: next, source } = this;
      next.fill(0);
      const t = time * 0.00055;
      for (let row = 1; row < rowsTotal - 1; row++) {
        for (let col = 1; col < stride - 1; col++) {
          const i = row * stride + col;
          const feed = this.drying ? 0 : source[4 * i + 3] / 255;
          if (!feed && amount[i] < 0.001) continue;

          // Let the ink curl out from the type and into the current
          // stirred by the pointer and the tips of the koi's tails.
          const x = col - this.cx;
          const y = row - this.cy;
          const drift = 0.20 / Math.sqrt(9 + x * x + y * y);
          const u = Math.tanh(x * drift - 0.09 + 0.36 * noise(x / 8 + t, y / 7) +
            0.45 * (vx[i - 1] + vx[i]));
          const v = Math.tanh(y * drift + 0.36 * noise(x / 7, y / 8 - t) +
            0.45 * (vy[i - stride] + vy[i]));

          // Carry ink downstream. Diffuse a little of what stays behind
          // in all four directions to soften the edges of each strand.
          const ink = Math.min(1, amount[i] + flow * feed) * retention;
          const a = Math.abs(u);
          const b = Math.abs(v);
          const dx = u < 0 ? -1 : 1;
          const dy = v < 0 ? -stride : stride;
          next[i + dx] += ink * a * (1 - b);
          next[i + dy] += ink * (1 - a) * b;
          next[i + dx + dy] += ink * a * b;
          const rest = ink * (1 - a) * (1 - b);
          const spread = 0.035 * rest;
          next[i] += rest - 4 * spread;
          next[i - 1] += spread;
          next[i + 1] += spread;
          next[i - stride] += spread;
          next[i + stride] += spread;
        }
      }
      this.amount = next;
      this.previous = amount;
      return true;
    }
  }

  // Artwork competes for water cells, never for screen pixels. One winner
  // replaces each wave glyph. Priority keeps details like eyes on tight bends.
  function markGrid(cells, columns, rows, spacing, pitchY) {
    const total = columns * rows;
    if (!cells.stamps || total > cells.stamps.length) {
      cells.stamp = 0;
      cells.stamps = new Uint32Array(total);
      cells.glyphs = new Int8Array(total);
      cells.tints = new Uint8Array(total);
      cells.alphas = new Float32Array(total);
      cells.sheen = new Float32Array(total);
      cells.transmission = new Float32Array(total);
      cells.scores = new Float32Array(total);
    }
    // A stamp avoids clearing every cell between frames.
    if (++cells.stamp > 0xffffffff) {
      cells.stamps.fill(0);
      cells.stamp = 1;
    }
    const { stamp, stamps, glyphs, tints, alphas, scores } = cells;
    return function mark(x, y, glyph, tint, alpha, priority = alpha, sheen = 1, transmission = 0) {
      const cx = x / spacing;
      const cy = y / pitchY;
      const col = Math.floor(cx);
      const row = Math.floor(cy);
      if (col < 0 || col >= columns || row < 0 || row >= rows) return;
      const i = row * columns + col;
      const dx = col + 0.5 - cx;
      const dy = row + 0.5 - cy;
      const score = priority - (dx * dx + dy * dy);
      if (stamps[i] === stamp && scores[i] >= score) return;
      stamps[i] = stamp;
      scores[i] = score;
      glyphs[i] = glyph;
      tints[i] = tint;
      alphas[i] = alpha;
      cells.sheen[i] = sheen;
      cells.transmission[i] = transmission;
    };
  }

  // A reading gutter is a crop of Home, not a smaller copy. Keep the
  // noise and dither on the same columns, counting in from either edge.
  function computeWaveRow(row, target, columns, rows, sample, fullColumns, left, fromCol = 0, toCol = columns) {
    const time = 8 + sample / FIELD_HZ; // Paper's starting frame is at eight seconds.
    const y = 0.5 - (row + 0.5) / rows + (left ? 2.3 : 0);
    const first = left ? 0 : fullColumns - columns;
    const rowBase = row * columns;
    const bayerRow = (row & 7) << 3;
    for (let column = fromCol; column < toCol; column++) {
      const source = first + column;
      const u = (source + 0.5) / fullColumns;
      const x = (u - 0.5) * (814 / 897) + (left ? 1.7 : 0);
      const ink = 1 - clamp(waveDensity(x, y, time)) + BAYER[bayerRow + (source & 7)];
      target[rowBase + column] = clamp(ink * 1.4 - 0.48);
    }
  }

  // The padding lets the lens sample both sides of an edge cell.
  function heightAt(sheet, col, row) {
    const i = (row + PAD) * sheet.stride + col + PAD;
    return mix(sheet.prevHeight[i], sheet.height[i], sheet.alpha);
  }

  // Light from the upper left catches one face of a ripple and shades
  // the other. Keep a little of the crest even when it's side-on.
  function scaleLight(height, dx, dy) {
    const facing = -0.6 * dx - 0.8 * dy;
    return 0.2 * Math.tanh(3 * facing) - 0.08 * Math.tanh(4 * height);
  }

  function rippleInk(ink, ripple) {
    return ripple === 0 ? ink : mix(ink, ripple > 0 ? 1 : 0, Math.abs(ripple));
  }

  function waveGlyphId(ink, ripple = 0) {
    ink = rippleInk(ink, ripple);
    const density = POW14[(clamp(ink) * 255 + 0.5) | 0];
    if (density < 0.025) return -1;
    // Paper's light-biased ramp: 80% punctuation, only the darkest 20% x/X/#/M/W.
    return density < 0.8
      ? Math.min(4, (density / 0.16) | 0)
      : FIRST_HEAVY + Math.min(4, ((density - 0.8) / 0.04) | 0);
  }

  // Fin and water share the same ramp from punctuation to heavy ink.
  // Pick one character between them, retaining a dot even over empty water.
  function finGlyph(glyph, ink, height, transmission) {
    const waterGlyph = waveGlyphId(ink, Math.tanh(4 * height));
    return Math.round(mix(glyph, Math.max(0, waterGlyph), transmission));
  }

  // Parse any CSS colour string into [r, g, b] bytes using a 1×1 canvas.
  const swatch = document
    .createElement("canvas")
    .getContext("2d", { willReadFrequently: true });
  function parseColor(css) {
    if (!css || !swatch) return [0, 0, 0];
    swatch.clearRect(0, 0, 1, 1);
    swatch.fillStyle = css;
    swatch.fillRect(0, 0, 1, 1);
    const d = swatch.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2]];
  }

  // Build an offscreen white glyph strip for WebGL tinting, shared by both sides.
  const glyphAtlases = new Map();
  function makeGlyphAtlas(fontSize, fontFamily, scale, force = false) {
    const key = `${fontSize}|${fontFamily}|${scale}`;
    if (!force) {
      const cached = glyphAtlases.get(key);
      if (cached) return cached;
    }
    const cellW = Math.ceil(fontSize * 1.4);
    const cellH = Math.ceil(fontSize * 1.6);
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(GLYPH_COUNT * cellW * scale));
    c.height = Math.max(1, Math.round(cellH * scale));
    const ctx = c.getContext("2d");
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.fillStyle = "#ffffff";
    ctx.font = `${fontSize}px ${fontFamily}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (let i = 0; i < GLYPH_COUNT; i++) {
      ctx.fillText(GLYPHS[i], (i + 0.5) * cellW, cellH * 0.5);
    }
    const atlas = { canvas: c, cellW, cellH };
    if (glyphAtlases.size >= 4) glyphAtlases.clear();
    glyphAtlases.set(key, atlas);
    return atlas;
  }

  // Instanced WebGL renderer (WebGL2 or WebGL1 + ANGLE_instanced_arrays).
  function createWebGLRenderer(canvas) {
    const opts = {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: true,
    };
    let isGL2 = true;
    let gl = canvas.getContext("webgl2", opts);
    let ext = null;
    if (!gl) {
      isGL2 = false;
      gl = canvas.getContext("webgl", opts);
      if (!gl) return null;
      ext = gl.getExtension("ANGLE_instanced_arrays");
      if (!ext) return null;
    }

    const vsSrc = `
      attribute vec2 aCorner;
      attribute vec3 aPos;
      attribute vec4 aColor;
      uniform vec2 uViewport;
      uniform vec2 uCell;
      uniform float uGlyphCount;
      varying vec2 vUv;
      varying vec4 vColor;
      void main() {
        vec2 px = aPos.xy + aCorner * uCell;
        vec2 ndc = (px / uViewport) * 2.0 - 1.0;
        gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
        vUv = vec2((aPos.z + aCorner.x + 0.5) / uGlyphCount, aCorner.y + 0.5);
        vColor = aColor;
      }
    `;
    const fsSrc = `
      precision mediump float;
      uniform sampler2D uAtlas;
      varying vec2 vUv;
      varying vec4 vColor;
      void main() {
        float a = texture2D(uAtlas, vUv).a * vColor.a;
        gl_FragColor = vec4(vColor.rgb * a, a);
      }
    `;

    let program, quadBuf, posBufObj, colBufObj, atlasTex;
    let locCorner, locPos, locColor, uViewport, uCell, uGlyphCount;
    let gpuCap = 0;
    let cellW = 16;
    let cellH = 18;
    let atlasKey = "";
    let lost = false;

    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) return null;
      return s;
    };

    const init = () => {
      const vs = compile(gl.VERTEX_SHADER, vsSrc);
      const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
      if (!vs || !fs) return false;
      program = gl.createProgram();
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;

      locCorner = gl.getAttribLocation(program, "aCorner");
      locPos = gl.getAttribLocation(program, "aPos");
      locColor = gl.getAttribLocation(program, "aColor");
      uViewport = gl.getUniformLocation(program, "uViewport");
      uCell = gl.getUniformLocation(program, "uCell");
      uGlyphCount = gl.getUniformLocation(program, "uGlyphCount");

      quadBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]),
        gl.STATIC_DRAW,
      );
      posBufObj = gl.createBuffer();
      colBufObj = gl.createBuffer();
      atlasTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, atlasTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

      gl.useProgram(program);
      gl.uniform1f(uGlyphCount, GLYPH_COUNT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.clearColor(0, 0, 0, 0);
      gpuCap = 0;
      atlasKey = "";
      return true;
    };

    if (!init()) return null;

    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      lost = true;
    });
    canvas.addEventListener("webglcontextrestored", () => {
      lost = false;
      init();
    });

    const setDivisor = (loc, d) =>
      isGL2 ? gl.vertexAttribDivisor(loc, d) : ext.vertexAttribDivisorANGLE(loc, d);

    return {
      resize(w, h, scale) {
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        if (!lost) gl.viewport(0, 0, canvas.width, canvas.height);
      },
      setFont(fontSize, fontFamily, scale, force = false) {
        if (lost) return;
        const key = `${fontSize}|${fontFamily}|${scale}`;
        if (!force && key === atlasKey) return;
        atlasKey = key;
        const atlas = makeGlyphAtlas(fontSize, fontFamily, scale, force);
        cellW = atlas.cellW;
        cellH = atlas.cellH;
        gl.bindTexture(gl.TEXTURE_2D, atlasTex);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          atlas.canvas,
        );
      },
      draw(posArr, colArr, count, width, height) {
        if (lost) return;
        gl.clear(gl.COLOR_BUFFER_BIT);
        if (count === 0) return;

        gl.useProgram(program);
        gl.uniform2f(uViewport, width, height);
        gl.uniform2f(uCell, cellW, cellH);

        gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
        gl.enableVertexAttribArray(locCorner);
        gl.vertexAttribPointer(locCorner, 2, gl.FLOAT, false, 0, 0);
        setDivisor(locCorner, 0);

        gl.bindBuffer(gl.ARRAY_BUFFER, posBufObj);
        if (count > gpuCap) {
          gpuCap = Math.max(count, (gpuCap * 1.5) | 0, 256);
          gl.bufferData(gl.ARRAY_BUFFER, gpuCap * 12, gl.DYNAMIC_DRAW);
          gl.bindBuffer(gl.ARRAY_BUFFER, colBufObj);
          gl.bufferData(gl.ARRAY_BUFFER, gpuCap * 4, gl.DYNAMIC_DRAW);
          gl.bindBuffer(gl.ARRAY_BUFFER, posBufObj);
        }
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, posArr.subarray(0, count * 3));
        gl.enableVertexAttribArray(locPos);
        gl.vertexAttribPointer(locPos, 3, gl.FLOAT, false, 0, 0);
        setDivisor(locPos, 1);

        gl.bindBuffer(gl.ARRAY_BUFFER, colBufObj);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, colArr.subarray(0, count * 4));
        gl.enableVertexAttribArray(locColor);
        gl.vertexAttribPointer(locColor, 4, gl.UNSIGNED_BYTE, true, 0, 0);
        setDivisor(locColor, 1);

        if (isGL2) {
          gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
        } else {
          ext.drawArraysInstancedANGLE(gl.TRIANGLE_STRIP, 0, 4, count);
        }
      },
    };
  }

  // Fallback Canvas 2D sprite-atlas renderer (used only if WebGL is unavailable).
  function createCanvas2DRenderer(canvas) {
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    const sheets = new Map();
    let fontSize = 11;
    let fontFamily = "sans-serif";
    let scale = 1;
    let cellW = 16;
    let cellH = 18;
    let fontKey = "";

    const getSheet = (r, g, b) => {
      const k = (r << 16) | (g << 8) | b;
      let sheet = sheets.get(k);
      if (!sheet) {
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(GLYPH_COUNT * cellW * scale));
        c.height = Math.max(1, Math.round(cellH * scale));
        const sctx = c.getContext("2d");
        sctx.setTransform(scale, 0, 0, scale, 0, 0);
        sctx.fillStyle = `rgb(${r},${g},${b})`;
        sctx.font = `${fontSize}px ${fontFamily}`;
        sctx.textAlign = "center";
        sctx.textBaseline = "middle";
        for (let i = 0; i < GLYPH_COUNT; i++) {
          sctx.fillText(GLYPHS[i], (i + 0.5) * cellW, cellH * 0.5);
        }
        sheet = c;
        sheets.set(k, sheet);
      }
      return sheet;
    };

    return {
      resize(w, h, s) {
        scale = s;
        canvas.width = Math.max(1, Math.round(w * s));
        canvas.height = Math.max(1, Math.round(h * s));
        ctx.setTransform(s, 0, 0, s, 0, 0);
      },
      setFont(size, family, s, force = false) {
        const key = `${size}|${family}|${s}`;
        if (!force && key === fontKey) return;
        fontKey = key;
        fontSize = size;
        fontFamily = family;
        scale = s;
        cellW = Math.ceil(size * 1.4);
        cellH = Math.ceil(size * 1.6);
        sheets.clear();
      },
      draw(posArr, colArr, count, width, height) {
        ctx.clearRect(0, 0, width, height);
        const sw = Math.round(cellW * scale);
        const sh = Math.round(cellH * scale);
        const hw = cellW * 0.5;
        const hh = cellH * 0.5;
        let lastA = -1;
        for (let i = 0; i < count; i++) {
          const p3 = i * 3;
          const c4 = i * 4;
          const a = colArr[c4 + 3];
          if (a !== lastA) {
            ctx.globalAlpha = a / 255;
            lastA = a;
          }
          const sheet = getSheet(colArr[c4], colArr[c4 + 1], colArr[c4 + 2]);
          ctx.drawImage(
            sheet,
            posArr[p3 + 2] * sw,
            0,
            sw,
            sh,
            posArr[p3] - hw,
            posArr[p3 + 1] - hh,
            cellW,
            cellH,
          );
        }
        ctx.globalAlpha = 1;
      },
    };
  }

  // Share a clock, not a still frame. Even a cached page can pick the
  // current 12Hz sample without waiting for the previous page to save it.
  const FIELD_HZ = 12;
  function waveStart() {
    const now = performance.timeOrigin + performance.now();
    try {
      const saved = Number(sessionStorage.getItem("waves.start"));
      if (saved > 0 && saved <= now) return saved;
      sessionStorage.setItem("waves.start", String(now));
    } catch { /* The waves still work without storage. */ }
    return now;
  }
  const startMs = waveStart() - performance.timeOrigin;
  let globalFrameId = 0;

  // Pass the moving water itself to the next document. Save only at
  // navigation, not every frame, and never include Home's opening pulse.
  // Back can reveal a cached page before pagehide. Save the water and
  // both swimming poses together, before the incoming page reads either.
  const leavePage = "onpageswap" in window ? "pageswap" : "pagehide";
  const wakeKey = "waves.wake";
  function saveWake() {
    const { cells, time, last, lastStir, path, pathHead } = water;
    // Don't serialize an entire surface just for a breeze.
    if (pathHead === path.length && (lastStir === null || time - lastStir >= WAKE_MS)) return;
    try {
      const wake = { cells, time, last, lastStir, path: path.slice(pathHead) };
      sessionStorage.setItem(wakeKey, JSON.stringify(wake, (_, value) =>
        value instanceof Float32Array ? new Uint8Array(value.buffer).toBase64() : value
      ));
    } catch { /* Storage or binary encoding may be unavailable. */ }
  }

  function resumeWake(now, columns, rows) {
    try {
      const saved = sessionStorage.getItem(wakeKey);
      if (!saved) return;
      sessionStorage.removeItem(wakeKey);
      const { cells, time, last, lastStir, path } = JSON.parse(saved);
      if (!Number.isFinite(time) || !Array.isArray(path)) return;
      const age = now - (path.at(-1)?.time ?? lastStir);
      if (!(age >= 0 && age < WAKE_MS)) return;
      if (cells) {
        if (cells.stride !== columns + PAD * 2 || cells.rowsTotal !== rows + PAD * 2) return;
        for (const name of LAYERS) {
          const layer = new Float32Array(Uint8Array.fromBase64(cells[name]).buffer);
          if (layer.length !== cells.stride * cells.rowsTotal) return;
          cells[name] = layer;
        }
      }
      Object.assign(water, { cells, time, last, lastStir, path, pathHead: 0 });
    } catch { /* A missing or unreadable wake leaves the water still. */ }
  }

  /** Read-only native progress; animation changes glyphs, never scroll position. */
  function start(field) {
    const canvas = field.querySelector("canvas");
    if (!canvas) return;
    const renderer =
      createWebGLRenderer(canvas) || createCanvas2DRenderer(canvas);
    if (!renderer) {
      field.dataset.fallback = "";
      return;
    }

    const side = field.dataset.side === "left" ? "left" : "right";
    const leftSide = side === "left";
    const home = field.hasAttribute("data-opening");
    const hero = home ? field.closest(".hero") : null;
    const root = document.documentElement;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const darkScheme = window.matchMedia("(prefers-color-scheme: dark)");
    const forced = window.matchMedia("(forced-colors: active)");

    let frame = 0;
    let active = false;
    let width = 0;
    let halfWidth = 0;
    let height = 0;
    let scale = 0;
    let progress = 0;
    let scrollable = false;
    let time = 0; // Active time for the koi; don't advance them in a hidden tab.
    let lastTick = 0;
    let left = 0;
    let top = 0;
    let dirty = true;
    let open = 0;
    let splitAnimating = false;
    let splitValue = 50;

    // Quiet the dark water just beyond a spread row. Let the moving crest
    // through, and let neighbouring pockets overlap without adding together.
    const pockets = [];
    function calmAt(x, y) {
      let calm = 0;
      for (const row of pockets) {
        const dx = (x - row.right - 32) / 120;
        const dy = (y - (row.top + row.bottom) / 2) / 88;
        const weight = Math.max(0, 1 - dx * dx - dy * dy);
        calm = Math.max(calm, row.calm * weight * weight);
      }
      return calm;
    }

    // Tint the actual crest from a keyboard press, then keep a few drifting
    // strands of ink beside the row. A later mouse wave stays its usual colour.
    const currents = [];
    function focusInk(x, y, highlight) {
      let ink = 0;
      for (const row of currents) {
        const dx = leftSide ? row.left - x : x - row.right;
        const dy = y - (row.top + row.bottom) / 2;
        if (dx < -24 || dx > 340 || Math.abs(dy) > 120) continue;
        const crest = highlight * row.flash * clamp(1.5 - Math.abs(dy) / 80) * clamp((340 - dx) / 80);
        const strand = clamp(1 - ((dx - 64) / 105) ** 2 - (dy / 55) ** 2);
        const drift = strand && noise(dx / 48 - time, dy / 27 + time * 0.3);
        const current = strand * clamp(0.46 + drift);
        ink = Math.max(ink, row.tint * Math.max(crest, current));
      }
      return ink;
    }

    // The opening and the spreading rows press the same water on each half.
    let pulse = null;
    function pressType(x1, x2, y, strength, now) {
      // Each new sweep extends the fade without restarting the water.
      pulse ??= { water: new Water(), start: now, last: now };
      if (!unfolding) pulse.last = now;
      pulse.water.path.push({
        word: { left: x1 - left, right: x2 - left, y: y - top, strength },
        time: (now - pulse.start) * PULSE_SPEED,
      });
    }
    if (home) {
      const source = leftSide ? ".upper .insert" : ".lower .insert";
      alphabet.addEventListener("animationstart", ({ animationName, target }) => {
        if (!unfolding || animationName !== "make-room" || !target.matches(source)) return;
        if (alphabet.matches(":focus-within") || !target.getAnimations().length) return;
        const rect = target.getBoundingClientRect();
        // The four links open together. Each gets half the force of a name.
        pressType(rect.left, rect.right, rect.top + rect.height / 2, leftSide ? 2.5 : 1.25, performance.now());
      });
    }

    // Cached theme values (updated only on resize, theme change, or init).
    let fontFamily = "sans-serif";
    let unreadRGB = [200, 197, 188];
    let readRGB = [22, 23, 27];
    let accentRGB = [217, 22, 32];
    let inkRGB = [22, 23, 27];
    let fixedRGB = null;
    let lightSign = -1;

    const readTheme = () => {
      const computed = getComputedStyle(field);
      fontFamily = computed.fontFamily || "sans-serif";
      unreadRGB = parseColor(computed.getPropertyValue("--rule").trim());
      readRGB = parseColor(
        computed.getPropertyValue(home ? "--paper" : "--ink").trim(),
      );
      accentRGB = parseColor(computed.getPropertyValue("--accent").trim());
      inkRGB = parseColor(computed.getPropertyValue("--ink").trim());
      // A glint shows more of the paper, or more of the pale ink on dark.
      lightSign = !home && darkScheme.matches ? 1 : -1;
      fixedRGB = leftSide
        ? parseColor(computed.color)
        : home
          ? readRGB
          : null;
      if (home && hero) {
        const s = Number(getComputedStyle(hero).getPropertyValue("--split"));
        if (!Number.isNaN(s) && s > 0) splitValue = s;
      }
      dirty = true;
    };

    // Double-buffered wave ink arrays + progressive row cursor.
    let ink = new Float32Array(0);
    let nextInk = new Float32Array(0);
    let inkReady = false;
    let nextRow = 0;
    let nextSample;

    // Reusable per-frame instance buffers (zero allocations during animation).
    const marks = {};
    let posArr = new Float32Array(0);
    let colArr = new Uint8Array(0);

    const ensureCapacity = (total) => {
      if (ink.length < total) {
        ink = new Float32Array(total);
        nextInk = new Float32Array(total);
        posArr = new Float32Array(total * 3);
        colArr = new Uint8Array(total * 4);
      }
    };

    let overType = false;
    const stir = (event) => {
      const drop = event.type === "click";
      if (!active || (!drop && event.pointerType === "touch")) return;
      const x = event.clientX - left;
      const y = event.clientY - top;
      if (x < 0 || x >= halfWidth * 2 || y < 0 || y >= height) return;
      if (drop) {
        // Only the exposed water takes a drop. Leave the type and controls alone.
        if (!event.detail || event.button || event.defaultPrevented || unfolding) return;
        if (event.target.closest?.("a, button, input, select, textarea, dialog")) return;
        if (!home && x >= width && x < halfWidth * 2 - width) return;
      }
      if (home) {
        const bounds = open === 1 ? homeBounds.words : homeBounds.rows;
        if (event.target.closest?.(".accent, .link") || !clearance(event.clientX, event.clientY, bounds)) {
          // Break both wakes. Don't join the next stroke across the letters.
          overType = true;
          return;
        }
      }
      const point = { x, y, drop, newStroke: overType, time: performance.now() - startMs };
      overType = false;
      water.path.push(point);
      if (field.koiFrame) incoming.path.push(point);
    };

    // Grow the entire grid gradually. Jumping from 7px to 11px spacing
    // at 600px erased half a fish just as it came into view.
    const density = () => clamp((halfWidth - 260) / 260);
    const fontSize = () => Math.round(6 + 5 * density());
    const paint = (now, forceDraw) => {
      const growth = density();
      const fullColumns = Math.max(1, Math.floor(halfWidth / (7 + 4 * growth)));
      const spacing = halfWidth / fullColumns;
      const columns = Math.max(1, Math.round(width / spacing));
      const pitchY = 8.5 + 4.5 * growth;
      const rows = Math.ceil(height / pitchY);
      const total = columns * rows;
      ensureCapacity(total);
      renderer.setFont(fontSize(), fontFamily, scale);

      const waveTime = now - startMs;
      const frozen = reducedMotion.matches;
      if (forceDraw && leftSide && !frozen) resumeWake(waveTime, fullColumns * 2, rows);
      const sample = frozen ? 60 : Math.floor(waveTime * FIELD_HZ / 1000);
      if (!inkReady) {
        let restored = false;
        if (!frozen && typeof Uint8Array.fromBase64 === "function") {
          try {
            const raw = sessionStorage.getItem(inkKey);
            if (raw) {
              sessionStorage.removeItem(inkKey);
              const saved = JSON.parse(raw);
              if (
                saved &&
                saved.rows === rows &&
                saved.fullColumns === fullColumns &&
                saved.columns > 0 &&
                Math.abs(sample - saved.sample) <= 6 &&
                typeof saved.data === "string"
              ) {
                const bytes = Uint8Array.fromBase64(saved.data);
                if (bytes.length === saved.columns * saved.rows) {
                  if (saved.columns === columns) {
                    for (let i = 0; i < total; i++) ink[i] = bytes[i] / 255;
                  } else if (saved.columns > columns) {
                    const colOffset = leftSide ? 0 : saved.columns - columns;
                    for (let r = 0; r < rows; r++) {
                      const src = r * saved.columns + colOffset;
                      const dst = r * columns;
                      for (let c = 0; c < columns; c++) ink[dst + c] = bytes[src + c] / 255;
                    }
                  } else {
                    const missing = columns - saved.columns;
                    const dstOffset = leftSide ? 0 : missing;
                    const fillFrom = leftSide ? saved.columns : 0;
                    const fillTo = leftSide ? columns : missing;
                    for (let r = 0; r < rows; r++) {
                      const src = r * saved.columns;
                      const dst = r * columns + dstOffset;
                      for (let c = 0; c < saved.columns; c++) ink[dst + c] = bytes[src + c] / 255;
                      computeWaveRow(r, ink, columns, rows, saved.sample, fullColumns, leftSide, fillFrom, fillTo);
                    }
                  }
                  inkSample = saved.sample;
                  restored = true;
                }
              }
            }
          } catch { /* Fall back to sampling the field directly. */ }
        }
        if (!restored) {
          for (let r = 0; r < rows; r++) {
            computeWaveRow(r, ink, columns, rows, sample, fullColumns, leftSide);
          }
          inkSample = sample;
        }
        inkCols = columns;
        inkRows = rows;
        inkFull = fullColumns;
        inkReady = true;
        nextRow = 0;
        nextSample = Math.max(sample, inkSample) + 1;
        dirty = true;
      } else {
        if (nextRow < rows) {
          // A 60Hz display has half as many frames to prepare the next
          // sample as a 120Hz one. Allow more rows per frame, up to 2ms.
          const budgetEnd = performance.now() + Math.min(2, (now - lastTick) / 12);
          do {
            computeWaveRow(
              nextRow,
              nextInk,
              columns,
              rows,
              nextSample,
              fullColumns,
              leftSide,
            );
            nextRow++;
          } while (nextRow < rows && performance.now() < budgetEnd);
        }
        if (nextRow >= rows && sample >= nextSample) {
          const tmp = ink;
          ink = nextInk;
          nextInk = tmp;
          inkSample = nextSample;
          nextSample = sample + 1;
          nextRow = 0;
          dirty = true;
        }
      }

      const splitting =
        home && (hero.classList.contains("splitting") || splitAnimating);
      // On a live motion change, the media listener that removes the koi
      // can run after this final draw.
      const hasKoi = !frozen && Boolean(field.koiFrame);
      // Both halves need the same measurement, even with no pointer or koi.
      if (home && (!homeBounds.valid || homeBounds.lastMeasureFrame === globalFrameId ||
          open !== homeBounds.open || (leftSide && !hasKoi && open))) dirty = true;
      if (pulse && now - pulse.last >= PULSE_MS) pulse = null;

      if (!forceDraw && !dirty && !hasKoi && !water.needsFrame() && !splitting && !pulse) {
        return;
      }
      dirty = false;

      if (splitting) {
        const s = Number(getComputedStyle(hero).getPropertyValue("--split"));
        if (!Number.isNaN(s) && s > 0) splitValue = s;
      }

      const offset = leftSide ? 0 : width - columns * spacing;
      const fadeWidth = Math.min(64, width * 0.3);
      const passing = hasKoi && incoming.advance(waveTime, columns, rows, spacing, pitchY);
      // Sample the last lettering frame before this one moves the alphabet.
      const letters = pulse?.water.cells;
      const grid = {
        width: columns * spacing, height, time,
        mark: hasKoi ? markGrid(marks, columns, rows, spacing, pitchY) : null,
        current(x, y, nx, ny) {
          if (!passing && !letters) return null;
          const col = Math.floor(x / spacing);
          const row = Math.floor(y / pitchY);
          if (col < 0 || col >= columns || row < 0 || row >= rows) return null;
          const stride = passing?.stride ?? letters.stride;
          const i = (row + PAD) * stride + col + PAD;
          // Keep the pressure of spreading letters separate. Only that
          // pressure bends the body directly, not each passing ripple.
          const vx = passing ? (passing.vx[i - 1] + passing.vx[i]) / 2 : 0;
          const vy = passing ? (passing.vy[i - stride] + passing.vy[i]) / 2 : 0;
          return {
            letters: letters ? letters.dx[i] * nx + letters.dy[i] * ny : 0,
            x: (passing?.dx[i] ?? 0) + 0.3 * vx,
            y: (passing?.dy[i] ?? 0) + 0.3 * vy,
            onset: incoming.onset,
            impact: Math.hypot(vx, vy, passing?.height[i] ?? 0),
          };
        },
        wake(fishFrom, { x, y }, bow, coupling) {
          water.path.push({ x, y, fishFrom, bow, coupling, time: waveTime });
        },
      };
      const pond = hasKoi ? marks : null;
      const flex = hasKoi ? field.koiFrame(grid) : 0;
      // The fish live on the left, but the alphabet fades on both halves.
      if (home) {
        if (leftSide) homeBounds.open = flex;
        open = homeBounds.open;
        measureHomeBounds(globalFrameId, forceDraw || splitting || unfolding, now);
        if (leftSide) {
          if (!hasKoi) water.pigment = null;
          else if (open === 1) water.pigment ??= new NameInk(fullColumns * 2, rows, spacing, pitchY, top);
        }
        currents.length = 0;
        for (const row of homeBounds.rows) {
          if (row.focus?.until > now) {
            row.tint = clamp((row.focus.until - now) / FOCUS_FADE_MS);
            row.flash = clamp((row.focus.since + 850 - now) / 400);
            currents.push(row);
            // Even an already expanded link under the pointer gets a pulse.
            if (row.focus.frameId === globalFrameId) {
              const edge = leftSide ? row.left : row.right;
              pressType(edge, edge, (row.top + row.bottom) / 2, 0.6, now);
            }
          }
          if (homeBounds.lastMeasureFrame === globalFrameId && row.from) {
            // Press only the strip this end swept. A 60px spread gives
            // the same total push as a link in the opening (1.25).
            const x1 = leftSide ? row.left : row.from.right;
            const x2 = leftSide ? row.from.left : row.right;
            pressType(x1, x2, (row.top + row.bottom) / 2, (x2 - x1) / 48, now);
            pulse.link = true;
          }
        }
        if (!leftSide) {
          pockets.length = 0;
          // Open with the type, but let water drift back after it closes.
          const decay = Math.exp(-(now - lastTick) / 160);
          for (const row of homeBounds.rows) {
            if (!row.spread && !row.calm) continue;
            row.calm = Math.max(row.spread, row.calm * decay);
            if (row.calm < 0.005) row.calm = 0;
            if (row.calm > row.spread) dirty = true;
            if (row.calm) pockets.push(row);
          }
        }
      }
      const bounds = open === 1 ? homeBounds.words : homeBounds.rows;
      const fading = open > 0 && open < 1;
      // Crop the same full-width wake as Home, including strokes that
      // cross the text column. Only the visible columns need drawing.
      // On arrival, include time spent loading in the wake's lifetime.
      const surface = frozen ? null :
        water.advance(waveTime, fullColumns * 2, rows, spacing, pitchY, forceDraw ? WAKE_MS : 100);
      const swell = pulse
        ? pulse.water.advance(Math.max(0, now - pulse.start) * PULSE_SPEED, columns, rows, spacing, pitchY)
        : null;
      const elapsed = pulse ? Math.max(0, now - pulse.last) : 0;
      const crest = pulse?.link ? 0.95 : 0.75;
      const flash = clamp((800 - elapsed) / 350);
      const fade = clamp((PULSE_MS - elapsed) / 250);
      const startCol = PAD + (leftSide ? 0 : fullColumns * 2 - columns);

      // Keep the water grid still as the divider moves. Only the ink changes.
      const split = home ? (width * splitValue) / 50 - left : 0;
      const hasSplitInside = home && split > 0 && split < width;
      const paperAlpha = 1 - 0.45 * flex;

      const pondStamps = pond ? pond.stamps : null;
      const pondStamp = pond ? pond.stamp : 0;
      const pondGlyphs = pond ? pond.glyphs : null;
      const pondReds = pond ? pond.tints : null;
      const pondAlphas = pond ? pond.alphas : null;

      const pigment = water.pigment;
      const dilution = pigment ? clamp((DISSOLVE_MS - pigment.drying) / 500) : 0;
      const sAlpha = surface ? surface.alpha : 0;
      const sStride = surface ? surface.stride : 0;
      const sH = surface ? surface.height : null;
      const sPH = surface ? surface.prevHeight : null;
      const sDx = surface ? surface.dx : null;
      const sPDx = surface ? surface.prevDx : null;
      const sDy = surface ? surface.dy : null;
      const sPDy = surface ? surface.prevDy : null;

      // The koi occupy the leftmost columns of both sheets. Combine the
      // same heights as the surrounding water, not its full displacement.
      const level = (col, row) =>
        (surface ? heightAt(surface, col, row) : 0) +
        (swell ? 0.25 * fade * heightAt(swell, col, row) : 0);

      let count = 0;
      for (let row = 0; row < rows; row++) {
        const y = (row + 0.5) * pitchY;
        const rowBase = row * columns;
        let rowRGB = fixedRGB;
        if (!rowRGB) {
          const yNorm = y / height;
          const current = scrollable && Math.abs(yNorm - progress) < 0.03;
          const readRow = !scrollable || yNorm < progress;
          rowRGB = current ? accentRGB : readRow ? readRGB : unreadRGB;
        }
        const surfRow = surface ? (row + PAD) * sStride + startCol : 0;

        for (let column = 0; column < columns; column++) {
          let x = offset + (column + 0.5) * spacing;
          let drawY = y;
          const index = rowBase + column;
          // Only loose water characters ride the full current. A drop
          // would otherwise punch a hole through the fish.
          const hasMark = pond && pondStamps[index] === pondStamp;
          const calm = pockets.length ? calmAt(x + left, y + top) : 0;
          const motion = 1 - 0.7 * calm;
          let waveHeight = 0;
          if (surface && !hasMark) {
            const i = surfRow + column;
            waveHeight = motion * mix(sPH[i], sH[i], sAlpha);
            const dx = motion * mix(sPDx[i], sDx[i], sAlpha);
            const dy = motion * mix(sPDy[i], sDy[i], sAlpha);
            if (dx !== 0) x += 2 * spacing * Math.tanh(dx);
            if (dy !== 0) drawY += 2 * pitchY * Math.tanh(dy);
          }

          let cellInk = ink[index];
          let highlight = 0;
          if (swell && !hasMark) {
            const i = (row + PAD) * swell.stride + PAD + column;
            const dx = mix(swell.prevDx[i], swell.dx[i], swell.alpha);
            const dy = mix(swell.prevDy[i], swell.dy[i], swell.alpha);
            const h = mix(swell.prevHeight[i], swell.height[i], swell.alpha);
            // A whole word pushes harder than a fingertip. Scale its height
            // so the crest changes characters without becoming a wall of Ws.
            waveHeight += 0.25 * h * fade;
            x += 2.5 * spacing * Math.tanh(dx) * fade;
            drawY += 2.5 * pitchY * Math.tanh(dy) * fade;
            // On dark, briefly lift the opacity without changing the ink.
            highlight = crest * Math.sqrt(clamp(3.6 * h) * flash);
          }
          const space = !home ? 1 : fading
            ? mix(clearance(x + left, drawY + top, bounds),
                clearance(x + left, drawY + top, homeBounds.words), open)
            : clearance(x + left, drawY + top, bounds);
          if (space === 0) continue;

          let dye = 0;
          if (pigment && !hasMark) {
            const i = surfRow + column;
            const wet = clamp(mix(pigment.previous[i], pigment.amount[i], sAlpha));
            dye = wet * (2 - wet) * dilution * clamp(space * 5);
          }
          if (currents.length && !hasMark) {
            dye = Math.max(dye, focusInk(x + left, drawY + top, highlight) * clamp(space * 2));
          }
          const ripple = waveHeight === 0 ? 0 : Math.tanh(waveHeight * 4);
          let rgb = rowRGB;
          let alpha = 1;
          let glyphId;

          if (hasMark) {
            rgb = pondReds[index] ? accentRGB : inkRGB;
            const sp4 = space * 4;
            alpha =
              (sp4 > 1 ? 1 : sp4) *
              pondAlphas[index] *
              (0.75 + 0.25 * cellInk);
            // Light and refraction share the same slope. Account for taller
            // rows when lighting the scales. The bend stays below 1.2px.
            const height = level(column, row);
            if (surface || swell) {
              const dx = level(column - 1, row) - level(column + 1, row);
              const dy = level(column, row - 1) - level(column, row + 1);
              const shimmer = scaleLight(height, dx, dy * spacing / pitchY);
              alpha = clamp(alpha * (1 + lightSign * pond.sheen[index] * shimmer));
              const bend = 1.2 / Math.sqrt(0.16 + dx * dx + dy * dy);
              x += dx * bend;
              drawY += dy * bend;
            }
            const g = pondGlyphs[index];
            if (g === -2) {
              // Fine grain breaks up long runs of one glyph on a wave crest.
              const shade = clamp(
                0.8 + 0.12 * cellInk + 0.2 * noise(column * 0.73, row * 0.73),
              );
              glyphId = waveGlyphId(shade, ripple);
            } else if (pond.transmission[index]) {
              const through = pond.transmission[index];
              glyphId = finGlyph(g, cellInk, height, through);
              alpha *= 1 - through;
            } else {
              glyphId = g;
            }
          } else {
            if (home) {
              const light = x < split;
              if (hasSplitInside) rgb = light ? unreadRGB : readRGB;
              const base = 0.4 - 0.24 * calm;
              alpha = space *
                (light ? paperAlpha : mix(base, 1, Math.max(highlight, Math.abs(ripple))));
            } else {
              // Fade toward the text without changing which glyphs are here.
              alpha = clamp((leftSide ? width - x : x) / fadeWidth);
              // Keep the progress colours strongest at the outside edge.
              if (!leftSide && rowRGB !== unreadRGB) {
                const edge = clamp((x + 24) / width);
                alpha *= 0.25 + 0.75 * edge * edge;
              }
            }
            if (dye > 0) {
              alpha = Math.max(alpha, 0.85 * dye);
              // Keep the wave texture even in the most saturated cells.
              cellInk = Math.max(cellInk, (0.54 + 0.4 * cellInk) * dye);
            }
            glyphId = waveGlyphId(cellInk, ripple);
          }

          if (glyphId < 0 || alpha <= 0.004) continue;
          const p3 = count * 3;
          posArr[p3] = x;
          posArr[p3 + 1] = drawY;
          posArr[p3 + 2] = glyphId;
          const c4 = count * 4;
          if (dye > 0) {
            const tint = clamp(dye / alpha);
            for (let k = 0; k < 3; k++) colArr[c4 + k] = mix(rgb[k], accentRGB[k], tint);
          } else {
            colArr[c4] = rgb[0];
            colArr[c4 + 1] = rgb[1];
            colArr[c4 + 2] = rgb[2];
          }
          colArr[c4 + 3] = (alpha * 255 + 0.5) | 0;
          count++;
        }
      }

      renderer.draw(posArr, colArr, count, width, height);
    };

    const tick = (now) => {
      if (!active) return;
      if (leftSide) globalFrameId++;
      const dt = Math.min(now - lastTick, 100);
      time += dt / 1000;
      paint(now, false);
      lastTick = now;
      frame = requestAnimationFrame(tick);
    };

    const update = () => {
      const range = root.scrollHeight - root.clientHeight;
      const nextScrollable = range > 1;
      const nextProgress = nextScrollable
        ? Math.min(1, Math.max(0, window.scrollY / range))
        : 0;
      if (nextScrollable !== scrollable || nextProgress !== progress) {
        scrollable = nextScrollable;
        progress = nextProgress;
        dirty = true;
      }
      field.style.setProperty("--wave-progress", `${progress * 100}%`);
      field.dataset.tracking = String(
        !leftSide && scrollable && !reducedMotion.matches,
      );
      field.dataset.scrollable = String(scrollable);

      // Measure the live canvas, not the narrower fallback still.
      const visible = !document.hidden && !forced.matches;
      const enabled = visible && !reducedMotion.matches;
      const frozen = visible && home && reducedMotion.matches;
      field.dataset.animate = String(enabled);
      field.toggleAttribute("data-still", frozen);
      const rect = field.getBoundingClientRect();
      left = rect.left;
      top = rect.top;
      const nextWidth = field.clientWidth;
      const nextHalf = home ? nextWidth : Math.round(document.body.clientWidth / 2);
      const nextHeight = field.clientHeight;
      const nextScale = Math.min(window.devicePixelRatio || 1, 2);
      const resized =
        width !== nextWidth || halfWidth !== nextHalf ||
        height !== nextHeight || scale !== nextScale;
      if (resized) {
        width = nextWidth;
        halfWidth = nextHalf;
        height = nextHeight;
        scale = nextScale;
        renderer.resize(width, height, scale);
        readTheme();
        if (home) invalidateHomeBounds();
      }
      const nextActive = enabled && width > 0 && height > 0;
      if (!nextActive || resized) {
        if (leftSide) {
          water.reset();
          incoming.reset();
        }
        pulse = null;
        inkReady = false;
      }
      if (nextActive && !active) {
        active = true;
        readTheme();
        lastTick = performance.now();
        paint(lastTick, true);
        frame = requestAnimationFrame(tick);
      } else if (!nextActive && active) {
        active = false;
        cancelAnimationFrame(frame);
      } else if (active && resized) {
        // Resizing clears the canvas; repaint now rather than on the next frame.
        paint(performance.now(), true);
      }
      if (frozen && width && height) {
        // A single still on the same grid, with no timer or water steps.
        if (leftSide) globalFrameId++;
        paint(performance.now(), true);
      }
      return range;
    };

    // Observe alphabet mutations (e.g. typeset breakpoints) once for Home.
    if (home && alphabet && !homeBounds.observer) {
      homeBounds.observer = new MutationObserver(invalidateHomeBounds);
      homeBounds.observer.observe(alphabet, { childList: true, subtree: true });
      // Focus can move without a size change, e.g. onto a hovered link.
      alphabet.addEventListener("focusin", invalidateHomeBounds);
      alphabet.addEventListener("focusout", invalidateHomeBounds);
      // A link can spread while the rest of its row is invisible.
      const links = new ResizeObserver(invalidateHomeBounds);
      for (const word of alphabet.querySelectorAll(".link .word")) links.observe(word);
    }
    if (hero) {
      hero.addEventListener("transitionrun", (e) => {
        if (e.propertyName === "--split") splitAnimating = true;
      });
      const endSplit = (e) => {
        if (e.propertyName === "--split") {
          splitAnimating = false;
          const s = Number(getComputedStyle(hero).getPropertyValue("--split"));
          if (!Number.isNaN(s) && s > 0) splitValue = s;
          invalidateHomeBounds();
          dirty = true;
        }
      };
      hero.addEventListener("transitionend", endSplit);
      hero.addEventListener("transitioncancel", endSplit);
    }

    // Disclosure/font reflow changes the range even without a scroll event.
    const observer = new ResizeObserver(update);
    observer.observe(document.body);
    observer.observe(root);
    observer.observe(field);
    // The left canvas starts at the page origin. Stir both sides once.
    if (leftSide) {
      window.addEventListener("pointermove", stir, { passive: true });
      window.addEventListener("click", stir, { passive: true });
      window.addEventListener(leavePage, saveWake);
    }
    let lastScroll = 0;
    window.addEventListener("scroll", () => {
      const before = progress;
      const range = update();
      if (home || leftSide || !active || !scrollable || progress === before) return;
      // Cap the extra pull at 300px/s, with at most 40ms for a jump.
      const now = performance.now();
      const limit = 0.3 * Math.min(40, now - lastScroll);
      lastScroll = now;
      const delta = (progress - before) * range;
      // The scroll range rounds to whole pixels, but scrollY can be fractional.
      const bottom = 1 - 0.5 / range;
      const x = halfWidth * 2 - width;
      water.path.push({
        x, y: progress * height,
        barFrom: { x, y: before * height, width },
        scrollDelta: Math.max(-limit, Math.min(limit, delta)),
        reflect: before < bottom && progress >= bottom,
        time: now - startMs,
      });
    }, { passive: true });
    window.addEventListener("resize", update, { passive: true });
    window.addEventListener("pageshow", update);
    document.addEventListener("visibilitychange", update);
    reducedMotion.addEventListener("change", update);
    forced.addEventListener("change", update);
    darkScheme.addEventListener("change", readTheme);
    const inkKey = `waves.ink.${leftSide ? "left" : "right"}`;
    let inkCols = 0;
    let inkRows = 0;
    let inkFull = 0;
    let inkSample = -1;
    function saveInk() {
      if (!inkReady || !inkCols || !inkRows || reducedMotion.matches) return;
      const count = inkCols * inkRows;
      const bytes = new Uint8Array(count);
      if (typeof bytes.toBase64 !== "function") return;
      for (let i = 0; i < count; i++) bytes[i] = (ink[i] * 255 + 0.5) | 0;
      try {
        sessionStorage.setItem(inkKey, JSON.stringify({
          columns: inkCols,
          rows: inkRows,
          fullColumns: inkFull,
          sample: inkSample,
          data: bytes.toBase64(),
        }));
      } catch { /* Storage may be full or unavailable. */ }
    }
    window.addEventListener(leavePage, saveInk);
    field.koiRepaint = () => {
      if (active) paint(performance.now(), true);
    };

    const hadHelvetica = Boolean(
      document.fonts && [...document.fonts].some(
        (f) => f.family.replace(/^["']|["']$/g, "") === "Helvetica" && f.weight === "400" && f.status === "loaded",
      ),
    );
    document.fonts?.ready.then(() => {
      if (home && reducedMotion.matches) {
        invalidateHomeBounds();
        update();
      }
      if (!active) return;
      if (!hadHelvetica) {
        readTheme();
        renderer.setFont(fontSize(), fontFamily, scale, true);
        dirty = true;
      }
      if (home) {
        invalidateHomeBounds();
        dirty = true;
      }
    });
    update();
  }

  // Once both fish are out, carry the swim between reading pages and
  // back to Home. Reloading Home itself still starts in the alphabet.
  async function follow(field) {
    const home = field.closest(".hero");
    const allowed = matchMedia(
      `screen and (min-width: ${home ? 600 : 1200}px) and (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference) and (forced-colors: none)`,
    );
    const key = "koi.visit";
    let visit, stop;
    function read(restoring) {
      // Other pages only see fish already in open water. Only this history
      // entry can restore an unfinished trip through the lettering.
      visit = home && restoring ? history.state?.entrance : null;
      try {
        const saved = JSON.parse(sessionStorage.getItem(key));
        const resume = saved?.emerged && (!home || restoring || (saved.inGutter && navigation !== "reload")) &&
          Number.isFinite(saved.time) && Number.isFinite(saved.seed);
        if (resume) visit = saved;
      } catch { /* Home still plays its entrance without storage. */ }
    }
    function save() {
      // Keep a partial entrance with this Home entry, never in a gutter.
      if (home && (history.state?.entrance || (visit && !visit.emerged))) {
        try {
          history.replaceState({ ...history.state, entrance: visit?.emerged ? null : visit }, "");
        } catch { /* Tab storage can still work without history. */ }
      }
      try {
        if (visit?.emerged) {
          visit.inGutter = !home && !!stop;
          sessionStorage.setItem(key, JSON.stringify(visit));
        } else sessionStorage.removeItem(key);
      } catch { /* Private browsing may block storage. */ }
    }
    read(back);
    let ready = !home || !!visit;
    if (home && ready && allowed.matches) home.dataset.returning = "";
    let away = false;
    function update() {
      if (away || !allowed.matches) {
        stop?.();
        stop = null;
        incoming.reset();
        return;
      }
      if (!ready || stop || document.hidden || (!home && !visit)) return;
      loadKoi().then(({ swim }) => {
        if (away || stop || !allowed.matches || document.hidden) return;
        if (home && !visit) visit = { time: 0, seed: Math.random() };
        stop = swim(field, visit);
        field.koiRepaint?.();
      }, () => { /* The waves work without the optional fish. */ });
    }
    window.addEventListener(leavePage, save);
    window.addEventListener("pagehide", () => {
      away = true;
      update();
    });
    window.addEventListener("pageshow", (event) => {
      // Back can restore this document with its old copy of the visit.
      if (!event.persisted) return;
      read(true);
      ready = true;
      away = false;
      update();
    });
    document.addEventListener("visibilitychange", update);
    allowed.addEventListener("change", update);
    if (!ready) {
      // Surface as the curtain clears, while the opening ripple is moving.
      await unfolding;
      ready = true;
    }
    update();
  }

  const koiUrl = script?.dataset.koi || "./koi.js";
  let koiModule = null;
  function loadKoi() {
    if (!koiModule) {
      koiModule = import(koiUrl);
      koiModule.catch(() => { koiModule = null; });
    }
    return koiModule;
  }

  const left = document.querySelector('.waves[data-side="left"]');
  // Start importing koi.js before WebGL setup when an emerged pair will
  // resume immediately, so it resolves in parallel before pagereveal.
  if (left && !document.hidden) {
    const homeEl = left.closest(".hero");
    const koiAllowed = matchMedia(
      `screen and (min-width: ${homeEl ? 600 : 1200}px) and (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference) and (forced-colors: none)`,
    );
    if (koiAllowed.matches) {
      try {
        const saved = JSON.parse(sessionStorage.getItem("koi.visit"));
        if (saved?.emerged && (!homeEl || back || (saved.inGutter && navigation !== "reload"))) {
          loadKoi();
        }
      } catch { /* Handled in follow(). */ }
    }
  }
  if (left) start(left);
  document.querySelectorAll('.waves:not([data-side="left"])').forEach(start);
  if (left?.hasAttribute("data-animate")) follow(left);

  // Keep the waves and koi running while the next page and its critical
  // assets load into the HTTP cache, then hand off to a native navigation so
  // the View Transition starts with everything ready instead of freezing.
  const navReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const nonPageExt = /\.(xml|ics|pdf|png|jpe?g|webp|svg|ico|woff2?|json|txt|zip)$/i;
  const WARM_TTL_MS = 60000;
  const WARM_MAX = 16;
  const HOVER_DELAY_MS = 65;
  const NAV_TIMEOUT_MS = 4000;
  const warmed = new Map();
  let activeBg = 0;
  let hoverLink = null;
  let hoverTimer = 0;
  let navSeq = 0;
  let pendingHref = "";
  let pendingController = null;

  function eligibleUrl(target) {
    const link = target?.closest?.("a[href]");
    if (!link || typeof link.href !== "string") return null;
    if ((link.target && link.target !== "_self") || link.hasAttribute("download")) return null;
    let url;
    try {
      url = new URL(link.href, location.href);
    } catch {
      return null;
    }
    if (url.origin !== location.origin) return null;
    if (url.pathname.startsWith("/api/") || nonPageExt.test(url.pathname)) return null;
    if (url.pathname === location.pathname && url.search === location.search) return null;
    return url;
  }

  function shouldSpeculate() {
    if (navReducedMotion.matches) return false;
    const conn = navigator.connection;
    if (conn?.saveData) return false;
    if (/^(slow-)?2g$/.test(conn?.effectiveType || "")) return false;
    return true;
  }

  function warm(url, urgent) {
    const key = `${url.origin}${url.pathname}${url.search}`;
    const now = performance.now();
    const existing = warmed.get(key);
    if (existing && !existing.controller.signal.aborted && now - existing.at < WARM_TTL_MS) {
      if (urgent) existing.urgent = true;
      return existing;
    }
    if (!urgent && activeBg >= 2) return null;
    if (warmed.size >= WARM_MAX) {
      for (const [k, v] of warmed) {
        if (!v.urgent || v.done) {
          warmed.delete(k);
          break;
        }
      }
    }
    const controller = new AbortController();
    const { signal } = controller;
    const entry = { at: now, controller, urgent, done: false, promise: null };
    if (!urgent) activeBg++;
    entry.promise = (async () => {
      try {
        const res = await fetch(key, { credentials: "same-origin", signal });
        if (signal.aborted) return null;
        const type = res.headers.get("content-type") || "";
        if (!res.ok || !type.includes("text/html") || new URL(res.url).origin !== location.origin) {
          return { baseUrl: null, redirected: false };
        }
        const cc = (res.headers.get("cache-control") || "").toLowerCase();
        const uncacheable = /\b(no-store|no-cache)\b/.test(cc) || /\bmax-age=0\b/.test(cc);
        const baseUrl = res.redirected ? res.url : null;
        if (uncacheable) return { baseUrl, redirected: res.redirected };
        const html = await res.text();
        if (signal.aborted) return null;
        const headEnd = html.indexOf("</head>");
        const doc = new DOMParser().parseFromString(
          headEnd === -1 ? html : html.slice(0, headEnd + 7),
          "text/html",
        );
        const base = res.url || key;
        const fetches = new Map();
        const add = (raw, init) => {
          if (!raw) return;
          try {
            const resolved = new URL(raw, base);
            if (resolved.origin !== location.origin) return;
            if (!fetches.has(resolved.href)) fetches.set(resolved.href, init);
          } catch { /* Ignore malformed href/src. */ }
        };
        for (const el of doc.querySelectorAll('link[rel="stylesheet"][href], link[rel="modulepreload"][href]')) {
          add(el.getAttribute("href"), { credentials: "same-origin", signal });
        }
        for (const el of doc.querySelectorAll('link[rel="preload"][as="font"][href]')) {
          add(el.getAttribute("href"), { mode: "cors", credentials: "same-origin", signal });
        }
        for (const el of doc.querySelectorAll("script[src]")) {
          add(el.getAttribute("src"), { credentials: "same-origin", signal });
          if (el.dataset.koi) add(el.dataset.koi, { credentials: "same-origin", signal });
        }
        await Promise.allSettled([...fetches].map(async ([href, init]) => {
          const asset = await fetch(href, init);
          if (asset.ok) await asset.arrayBuffer();
        }));
        if (signal.aborted) return null;
        return { baseUrl, redirected: res.redirected };
      } catch {
        if (warmed.get(key) === entry) warmed.delete(key);
        return null;
      } finally {
        entry.done = true;
        if (!urgent) activeBg = Math.max(0, activeBg - 1);
        if (signal.aborted && warmed.get(key) === entry) warmed.delete(key);
      }
    })();
    warmed.set(key, entry);
    return entry;
  }

  window.addEventListener("pagehide", () => {
    clearTimeout(hoverTimer);
    hoverTimer = 0;
    hoverLink = null;
    navSeq++;
    pendingHref = "";
    pendingController = null;
    for (const entry of warmed.values()) entry.controller.abort();
    warmed.clear();
  });

  document.addEventListener("pointerover", (event) => {
    if (event.pointerType === "touch") return;
    const link = event.target?.closest?.("a[href]") || null;
    if (link === hoverLink) return;
    clearTimeout(hoverTimer);
    hoverTimer = 0;
    hoverLink = link;
    if (!link || !shouldSpeculate()) return;
    const url = eligibleUrl(link);
    if (!url) return;
    hoverTimer = setTimeout(() => {
      hoverTimer = 0;
      warm(url, false);
    }, HOVER_DELAY_MS);
  });

  document.addEventListener("pointerout", (event) => {
    if (!hoverLink || hoverLink.contains(event.relatedTarget)) return;
    clearTimeout(hoverTimer);
    hoverTimer = 0;
    hoverLink = null;
  });

  document.addEventListener("focusin", (event) => {
    if (!shouldSpeculate()) return;
    const url = eligibleUrl(event.target);
    if (url) warm(url, false);
  });

  document.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || !shouldSpeculate()) return;
    clearTimeout(hoverTimer);
    hoverTimer = 0;
    const url = eligibleUrl(event.target);
    if (url) warm(url, true);
  });

  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (navReducedMotion.matches) return;
    const url = eligibleUrl(event.target);
    if (!url) return;

    event.preventDefault();
    if (pendingHref === url.href) return;
    const entry = warm(url, true);
    if (pendingController && pendingController !== entry.controller) {
      pendingController.abort();
    }
    const seq = ++navSeq;
    pendingHref = url.href;
    pendingController = entry.controller;

    (async () => {
      let timer = 0;
      try {
        const result = await Promise.race([
          entry.promise,
          new Promise((resolve) => {
            timer = setTimeout(() => resolve(null), NAV_TIMEOUT_MS);
          }),
        ]);
        if (seq !== navSeq) return;
        const target = result?.redirected && result.baseUrl
          ? `${result.baseUrl.split("#")[0]}${url.hash}`
          : url.href;
        pendingHref = "";
        pendingController = null;
        location.assign(target);
      } catch {
        if (seq !== navSeq) return;
        pendingHref = "";
        pendingController = null;
        location.assign(url.href);
      } finally {
        clearTimeout(timer);
        if (seq === navSeq) {
          pendingHref = "";
          pendingController = null;
        }
      }
    })();
  });
})();
