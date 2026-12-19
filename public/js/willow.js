// Drift: a stationary willow reflected in Home’s right half. Wind only
// pushes the shared water. The reflected ray chooses the character and
// ink for an existing cell; waves.js still owns its position and draws it.
export class Willow {
  clock = 0;
  fold = -1;
  first = 16;
  length = 5.4;
  power = 0.87;
  silver = [221, 230, 233];

  constructor(helpers) {
    Object.assign(this, helpers);
  }

  // Don't bring a suspended gust or the opening back from the page cache.
  settle() {
    this.settled = true;
    this.first = this.clock + 16;
    this.pressure = this.shear = null;
    this.width = 0;
  }

  get breezy() {
    return (!this.settled && this.clock - this.fold < 4.8) || this.clock >= this.first;
  }

  smooth(x) {
    x = this.clamp(x);
    return x * x * (3 - 2 * x);
  }

  opening(rect, left, top) {
    if (this.fold < 0 && this.width && this.height) {
      // Distance from the outer edge of the first spreading link, not
      // from a fixed point on a particular monitor.
      this.sourceX = this.clamp((rect.right - left) / this.width);
      this.sourceY = this.clamp((rect.top + rect.height / 2 - top) / this.height);
    }
    if (this.fold < 0) this.fold = this.clock;
  }

  distance(x, y) {
    const dx = x - (this.sourceX ?? 0.52),
      dy = y - (this.sourceY ?? 0.44);
    return Math.sqrt(0.66 * dx * dx + dy * dy);
  }

  // A passing front and little seams of pressure between the large gusts.
  // These enter Water as forces. The willow itself has no animation or phase.
  air(x, y, t, gust, latitude) {
    const eddy = this.noise(0.044 * x - 0.128 * t, 0.124 * y + 0.1 * t);
    const breath = this.smooth((eddy + 0.21) * 1.43);
    let opening = 0;
    if (!this.settled && this.fold >= 0 && t - this.fold < 2) {
      const age = t - this.fold - 1.15 * this.distance(x / 65, latitude);
      opening = 0.79 * this.smooth((age + 0.28) / 0.42) * this.smooth((0.82 - age) / 0.68);
    }
    const quiet = 0.016 + (this.small ? 0.128 : 0.085) * breath;
    const air = quiet * 0.63 + opening + 0.94 * gust;
    return air * (1 - 0.93 * this.shelter(x, latitude, t) * (1 - this.smooth(gust * 2)));
  }

  // One material surface: the site solver integrates pressure, pointer,
  // pen, bow waves and tails together. There is no separate wind timer.
  wind(c) {
    const { PAD, noise } = this;
    const s = c.stride,
      n = (s - 2 * PAD) / 2;
    if (!this.pressure || this.pressure.length !== c.height.length) {
      this.pressure = new Float32Array(c.height.length);
      this.tick = 0;
    }
    const q = this.pressure;
    // Three seconds for the last crest to fade, then 17–32 more
    // before the next front reaches the bank.
    const t = (this.clock += 1 / 60);
    if (t > this.first + this.length + 3) {
      this.first = t + 17 + Math.random() * 15;
      this.length = 3.6 + Math.random() * 3.1;
      this.power = 0.53 + Math.random() * 0.42;
    }
    const yy = Math.min(1.55, 65 / n);
    const end = Math.min(c.rowsTotal - 1, PAD + Math.ceil(54 / yy));
    if (this.tick++ % 3 === 0) {
      q.fill(0);
      const drift = t * 0.76;
      for (let k = n; k < s; k++) {
        const x = ((k - PAD - n) * 65) / n;
        // A front entering on the right reaches the outer leaves later.
        const age = t - (1 - x / 65) * 1.62;
        const f = (age - this.first) / this.length;
        const gust = this.power * this.smooth(f / 0.34) * this.smooth((1 - f) / 0.66);
        const base = 0.038 * this.smooth((x + 3) / 15);

        for (let j = 0; j < end; j++) {
          const y = (j - PAD) * yy;
          const pressure = this.air(x, y, t, gust, (j - PAD) / (c.rowsTotal - 2 * PAD));
          q[j * s + k] =
            base *
            pressure *
            this.smooth((54 - y) / 16) *
            (0.91 * noise(x * 0.041 - 0.16 * drift, y * 0.205 + 0.43 * drift) +
              0.53 * noise(x * -0.034 + 0.16 * drift, y * 0.405 - 0.85 * drift) +
              0.44 * noise(x * 0.168 + 0.74 * drift, y * 0.083 + 0.35 * drift));
        }
      }
    }
    for (let j = 1; j < end; j++)
      for (let k = n, i = j * s + n; k < s - 1; k++, i++) {
        c.vx[i] += q[i] - q[i + 1];
        c.vy[i] += q[i] - q[i + s];
      }
  }

  // Water.stir already integrates the entire stroke, including sparse
  // events. Keep its signed drag separate from radial pressure so the
  // reflection leans along a sweep but never follows a stationary pointer.
  pull(c, i, weight, dx, dy) {
    if (i % c.stride < c.stride / 2 || i >= (this.PAD + this.limit) * c.stride) return;
    if (!this.shear) this.shear = new Float32Array(c.height.length * 6);
    this.slack = 0;
    const w = Math.sqrt(weight),
      q = 6 * i;
    this.shear[q] += w * dx;
    this.shear[q + 1] += w * dy;
  }

  step(c) {
    this.wind(c);
    const flow = this.shear;
    if (!flow) return;
    if (++this.slack > 106) {
      this.shear = null;
      return;
    }
    // Same fixed 60 Hz step and interpolation as the displaced water.
    const columns = c.stride / 2 - this.PAD;
    const end = Math.min(c.rowsTotal, this.PAD + this.limit);
    for (let j = this.PAD; j < end; j++) {
      const next = 6 * ((j + 1) * c.stride - this.PAD);
      for (let q = next - 6 * columns; q < next; q += 6) {
        flow[q + 4] = flow[q + 2];
        flow[q + 5] = flow[q + 3];
        flow[q + 2] += 0.28 * (flow[q] - flow[q + 2]);
        flow[q + 3] += 0.28 * (flow[q + 1] - flow[q + 3]);
        flow[q] *= 0.939;
        flow[q + 1] *= 0.939;
      }
    }
  }

  // Small sheltered stretches of water have less wind pressure. They
  // come and go irregularly; flow from the rest of the pond still enters.
  shelter(x, v, t) {
    return this.smooth((this.noise(0.073 * x - 0.168 * t, 6.4 * v + 0.23 * t) - 0.228) * 3.36);
  }

  fit(width, height, pitchY, columns, rows) {
    if (this.width === width && this.height === height &&
        this.columns === columns && this.pitchY === pitchY) return;
    this.shear = this.pressure = this.sampleTime = null;
    Object.assign(this, { width, height, pitchY, columns, rows });
    const small = (this.small = width < 300 || columns < 40 || height < 490);
    const w = (this.w = small ? 27 : 65),
      h = (this.h = small ? 28 : 42);
    this.planes = small ? phone : wide;
    // A long strand has its own breathing room on a portrait phone. On
    // wide screens crop at the right bank instead of flattening the arch.
    const room = small
      ? Math.min(1.26 * width, height * (0.335 + 0.29 * this.smooth((1.96 - height / width) / 0.96)))
      : Math.min(0.60667 * height, 0.89 * width);
    const span = Math.min(1, Math.max(0.59, (room / width) * (small ? 1.12 : 1.66)));
    this.limit = Math.min(rows, Math.ceil((room * 1.14) / pitchY));
    this.last = this.clock;
    const length = this.limit * columns;
    const layers = ["u", "v", "sky", "tone", "deep", "lagX", "lagY", "broken", "focus", "rough", "tooth"];
    for (const key of layers) this[key] = new Float32Array(length);
    this.light = new Float32Array(length * 3);

    for (let i = 0; i < length; i++) {
      const k = i % columns,
        j = (i / columns) | 0;
      const a = 1 - (columns - k - 0.5) / (columns * span),
        b = ((j + 0.5) * pitchY) / room;
      this.u[i] = a * w - 0.5;
      this.v[i] = b * h - 0.5;
      this.sky[i] = this.smooth((1.155 - b) * 5.7) * this.smooth((a + 0.07) * 7.5);
      const n = this.noise(a * 3.3, b * 4.8),
        m = this.noise(a * 11.25, b * 13.5);
      this.deep[i] = this.clamp(0.22 + 0.44 * b + 0.22 * n + 0.11 * m);
      this.tone[i] = 0.019 * n + 0.013 * m;

      // Stable grain, not new random punctuation on each frame.
      const fleck = this.noise(0.76 * k + 0.47, 0.82 * j + 0.41);
      this.tooth[i] =
        0.74 * fleck -
        0.34 * this.noise(0.76 * (k - 1) + 0.47, 0.82 * j + 0.41) +
        0.27 * this.noise(1.28 * k + 0.69, 1.46 * j + 0.2);
      if (k > 0 && Math.abs(this.tooth[i] - this.tooth[i - 1]) < 0.15) {
        this.tooth[i] += this.tooth[i - 1] > 0 ? -0.23 : 0.23;
      }
    }
  }

  frame(c, swell, fade, still, sample) {
    const dt = this.clock - this.last;
    this.c = c;
    this.refreshLight = this.sampleTime !== sample || this.still !== still;
    this.sampleTime = sample;
    this.press = still ? null : swell;
    this.fade = fade;
    this.still = still;
    if (still) this.settled = true;
    this.elapsed = this.settled ? 12 : this.fold < 0 ? -1 : this.clock - this.fold;
    this.last = this.clock;
    // Follow an incoming impulse quickly. Keep its last direction for
    // longer on the quieter water behind it, regardless of refresh rate.
    this.hold = still ? 0 : Math.exp(-dt / 0.348);
    this.hit = still ? 0 : Math.exp(-dt / 0.1);
    this.churn = still ? 0 : Math.exp(-dt / 0.385);

    this.reveal = still ? 1 : 1 - Math.exp(-dt / 0.61);
    this.scatter = still ? 1 : 1 - Math.exp(-dt / 0.095);
    this.release = still ? 1 : 1 - Math.exp(-dt / 0.29);
  }

  // Bilinear coverage between the original brush samples. Neither drawing
  // defines a new visible grid, even when the window is between sizes.
  cover(x, y, map) {
    const { mix, w, h } = this;
    if (x < -0.5 || y >= h) return 0;
    x = Math.max(0, Math.min(w - 1, x));
    y = Math.max(0, Math.min(h - 1, y));
    const col = Math.min(x | 0, w - 2);
    const row = Math.min(y | 0, h - 2);
    const i = row * w + col;
    const a = mix(map[i], map[i + 1], x - col);
    const b = mix(map[i + w], map[i + w + 1], x - col);
    return mix(a, b, y - row) / 255;
  }

  // A single reflected ray travels least at the trunk, furthest at the
  // leaves. Occupied wood occludes more distant limbs at their crossings.
  ray(x, y, dx, dy, resolve) {
    const z = this.planes;
    const trunk = this.cover(x + 0.42 * dx, y + 0.42 * dy, z[0]);
    let limbs = this.cover(x + 0.94 * dx, y + 0.94 * dy, z[1]);
    const u = x + 1.64 * dx,
      v = y + 1.64 * dy;
    let tips = this.cover(u, v, z[2]);

    // Only the grey strokes in the original drawing recede. Sample
    // them at the leaf ray, so the pale tips stay attached in a fold.
    if (tips) tips -= (this.small ? 0.76 : 0.88) * this.cover(u, v, z[3]);
    if (resolve < 1) {
      limbs *= this.smooth((resolve - 0.055) / 0.55);
      tips *= this.smooth((resolve - 0.37) / 0.63);
    }
    // A switch may only occupy a tenth of a cell. Keep the backbone
    // visible through the finer leaves without laying down another mark.
    return 1 - (1 - trunk) * (1 - Math.min(0.89, limbs * 1.93)) * (1 - tips);
  }

  sample(i, k, j, ink, highlight, h, calm, cell) {
    const { mix, PAD, c, press } = this;
    let gx = 0,
      gy = 0;
    if (c && !this.still) {
      const s = c.stride,
        p = cell;
      const { height: a, prevHeight: b, alpha: t } = c;
      gx = 0.5 * mix(b[p + 1] - b[p - 1], a[p + 1] - a[p - 1], t);
      gy = 0.5 * mix(b[p + s] - b[p - s], a[p + s] - a[p - s], t);
    }
    if (press) {
      const { height: a, prevHeight: b, alpha: t, stride: s } = press,
        p = (j + PAD) * s + PAD + k;
      gx += 0.157 * this.fade * mix(b[p + 1] - b[p - 1], a[p + 1] - a[p - 1], t);
      gy += 0.157 * this.fade * mix(b[p + s] - b[p - s], a[p + s] - a[p - s], t);
    }
    this.tint = null;
    const { noise, small } = this;
    const x = this.u[i],
      y = this.v[i],
      depth = this.deep[i],
      n = this.tone[i];
    // The sky and patches of shelter change as slowly as the background
    // texture. Only the water beneath them needs to react every frame.
    const skyCell = i * 3;
    if (this.refreshLight) {
      const t = this.still ? 5 : this.clock;
      const u = small ? x * 2.4 : x;
      const v = small ? y * 1.62 : y;
      const shade = noise(0.075 * u - 0.082 * t, 0.157 * v + 0.055 * t);
      this.light[skyCell] = shade;
      this.light[skyCell + 1] = noise(0.092 * u + 0.058 * t, 0.42 * v + 0.16 * t + 0.26 * shade);
      this.light[skyCell + 2] = this.shelter(k * 65 / this.columns, j / this.rows, t);
    }
    const under = this.light[skyCell];
    const crease = this.light[skyCell + 1];
    // Footprint of a facet looking into the sky. At rest, broad, slowly
    // changing patches soften just the edges and let the pond show through.
    const slope = gx * gx + gy * gy;
    const motion = Math.sqrt(slope);
    const moving = this.smooth(10 * motion + 0.32 * Math.abs(h));
    const energy = (this.broken[i] = Math.max(moving, this.broken[i] * this.churn));
    const veil = this.smooth(0.36 + 0.85 * under + 0.24 * depth + 4 * n + 0.31 * crease);
    // Read the same wave that opens the links. After the crest the wood
    // resolves first; leave the thin ends until the letters have unfolded.
    let resolve = 1;
    if (this.elapsed < 4.8) {
      const travel = this.distance(
        (k + 0.5) / this.columns,
        ((j + 0.5) * this.pitchY) / this.height,
      );
      // Trace the hanging stems outwards from the upper right.
      const trail = 0.94 * this.clamp(y / this.h) + 0.55 * this.clamp(1 - x / this.w);
      resolve = this.clamp((this.elapsed - 0.72 * travel + 0.28 - trail + n * 6) / 2.1);
    }
    // A crest steers the ray across the bough. Anisotropic limits keep
    // some of the trunk in view even when the water is steep. Integrate
    // its direction, NOT the screen colour, so no after-image is painted.
    const range = ((small ? 0.46 : 1) * (1.06 - 0.25 * depth)) / Math.max(0.6, 1 - slope);
    const run = small ? 3.05 : 6.95,
      rise = small ? 2.35 : 4.6;
    const dx = -run * Math.tanh((58 * range * gx) / run);
    const dy = -rise * Math.tanh((43 * range * gy) / rise);
    const hold = mix(this.hold, this.hit, moving),
      drag = 0.6 + 0.35 * energy;
    const mx = (this.lagX[i] = mix(dx, this.lagX[i], hold));
    const my = (this.lagY[i] = mix(dy, this.lagY[i], hold));
    const sx = 0.66 * dx + drag * mx;
    const sy = 0.66 * dy + drag * my;
    // In a fold, one side of the facet catches another sliver of the
    // branch. The two directions converge again as this patch settles.
    const deltaX = mx - dx,
      deltaY = my - dy;
    const fractured = this.smooth((Math.abs(deltaY) + 0.64 * Math.abs(deltaX)) * (small ? 0.7 : 0.34));

    const { clamp } = this;
    const sky = this.sky[i];
    const flow = this.still ? null : this.shear;
    let pullX = 0,
      pullY = 0;
    if (flow) {
      const p = cell * 6;
      const vx = mix(flow[p + 4], flow[p + 2], c.alpha);
      const vy = mix(flow[p + 5], flow[p + 3], c.alpha);
      const speed = Math.sqrt(vx * vx + vy * vy);
      if (speed > 1e-5) {
        // At low speeds the bow can refract backwards more strongly
        // than the pointer pulls. Yield along the stroke alone; leave
        // the crosswise folds and their motion on release intact.
        const ux = vx / speed,
          uy = vy / speed;
        const oppose = Math.max(0, ux * sx + uy * sy);
        const shift =
          (small ? 2.05 : 3.6) * Math.tanh(2.7 * speed) + 0.92 * oppose * this.smooth(12 * speed);
        pullX = shift * ux;
        pullY = shift * uy;
      }
    }
    const pull = Math.abs(pullX) + Math.abs(pullY);
    // Genuine calm is required before the tips sharpen. A disturbance
    // breaks the mirror faster than the water can become clear again.
    const lee = this.light[skyCell + 2];
    const level = 1 - this.smooth(130 * motion + 2.2 * Math.abs(h) + 0.56 * pull + 0.8 * energy);
    const target = lee * level * resolve;
    const old = this.focus[i];
    const focus = (this.focus[i] = mix(old, target, target > old ? this.reveal : this.scatter));
    // A crest breaks up the reflection here, not across the entire branch.
    const stress = (motion + 0.34 * Math.abs(h)) * (small ? 0.76 : 1) + 0.012 * pull;
    const load = this.smooth((stress - 0.006) * 55),
      last = this.rough[i];
    const wash = (this.rough[i] = mix(last, load, load > last ? this.scatter : this.release));
    const soft = 0.66 * (1 - 0.76 * focus);
    let rx = sx * soft - pullX,
      ry = sy * soft - pullY;
    if (wash > 0.0001) {
      // The footprint widens across a steep facet. A group of nearby
      // cells picks up the same thin sliver of reflected sky or wood.
      const spread = wash * (small ? 0.105 : 0.22);
      rx += spread * (6.1 * crease + 1.25 * under);
      ry += spread * (2.87 * under - 1.6 * crease);
      if (pull) {
        // Keep this extra spread across the drag, not against it.
        const k = this.smooth(pull * 2.1) / (pullX * pullX + pullY * pullY);
        const dot = k * ((rx - sx + pullX) * pullX + (ry - sy + pullY) * pullY);
        rx -= dot * pullX;
        ry -= dot * pullY;
      }
      // Keep neighbouring fragments close enough to trace a hanging
      // stem. A direct stroke can still stretch it along the drag.
      const reach = (small ? 0.75 : 1.5) + 0.5 * pull;
      rx = reach * Math.tanh(rx / reach);
      ry = 0.71 * reach * Math.tanh(ry / (0.71 * reach));
    }
    const direct = this.ray(x, y, rx, ry, resolve);
    const echo = fractured > 0.002 ? this.ray(x, y, rx + 0.7 * deltaX, ry + 0.61 * deltaY, resolve) : direct;
    const cover = mix(direct, echo, 0.32 * fractured);
    // Positive ink. Fine tips catch just a colon or a dot; the dense
    // parts of a leaf and the older wood keep their weight. At a fold
    // the optical footprint broadens into short, alternating slivers.
    const sun = Math.tanh(17 * (0.66 * gx + 0.75 * gy)) * this.smooth(98 * motion);
    const tooth = this.tooth[i];
    const grain = 0.929 + 0.103 * tooth + 0.031 * (ink - 0.48) + 0.025 * crease;
    const paper = sky * this.smooth(resolve * 4.35);
    const fill = this.smooth((Math.sqrt(cover) - 0.04) * 1.71);
    const wet = wash * wash;
    // Through the leaves the water is still readable as punctuation.
    // Return the underlying wave texture as the local mirror breaks.
    const quiet = paper * this.smooth(1.45 - y / this.h) * (1 - 0.55 * wet);
    const density = ink * (1 - 0.435 * quiet);
    const strength = paper * (1 - wet * (0.06 + 0.05 * crease));
    const lit = (small ? 0.636 : 0.59) + 0.05 * under + 0.047 * crease + 0.034 * tooth + 0.04 * (ink - 0.4);
    const surface = mix(0.4 * (1 - 0.415 * quiet), lit, fill * paper);
    const hair = clamp(
      0.845 +
        0.068 * fill +
        0.084 * tooth +
        0.013 * crease +
        0.023 * (ink - 0.48) -
        0.019 * veil * (1 - focus),
    );
    const mark = mix(hair, grain, fill * 0.69);
    // Keep the reflected light on moving water. Only the steepest
    // part of a splash briefly loses the image altogether.
    this.coverage = fill;
    this.mirror = paper * (1 - this.smooth((Math.abs(h) - 0.36) / 0.52));
    this.ink = mix(density, mark, strength * this.smooth(cover * 27));
    this.alpha = clamp(
      Math.max(highlight * 0.75, surface + paper * (0.146 * sun - 0.018 * wet)) * (1 - 0.6 * calm),
    );
    if (sun > 0.24) this.tint = this.silver;
  }
}

// Home · Willow, 04 Drift (ink/sweep.py, seed 701). Each plane holds
// brush strokes as [first cell, coverage 0–255, …], skipping blank runs.
// In order: wood, switches, leaves, and the distant wash within the leaves.
function drawing(width, height, planes) {
  return planes.map((strokes) => {
    const plane = new Uint8Array(width * height);
    for (const [start, ...values] of strokes) plane.set(values, start);
    return plane;
  });
}

// prettier-ignore
const wide = drawing(65, 42, [
  [
    [36,4,55,105,111,87,42,5], [105,37,97,148,159,140,145,160,180,172,125,54,2], [129,28],
    [172,3,22,34,54,57,62,102,194,230,197,103,20], [193,66,231],
    [228,8,20,18,16,17,36,85,99,104,106,107,127,135,157,150,170,206,199,197,229,227,170,108,91,62,46,40,56,83,117,207,220],
    [291,32,39,37,36,44,53,60,49,9], [307,10,9],
    [312,37,115,204,229,210,193,181,173,182,191,228,249,249], [354,11,25,1],
    [379,1,47,92,134,170,207,207,207,178,134,60],
  ],
  [
    [34,4,50,72,76,16], [95,19,58,59,62,61,19], [105,31,13], [154,14,39,44,46,49,53,37,1],
    [168,2,35,16], [212,12,27,27,30,31,31,35,24,2], [232,21,31,2], [236,10,103,9], [243,12],
    [258,73,9], [275,22,24,13], [295,15,26,7], [300,38,92,5], [307,9,41], [313,2,105,1],
    [322,57,95], [338,9,22], [358,12,20,8], [364,57,60], [372,42], [377,3,118,27],
    [384,41,17,37,107], [402,11,13], [420,5,11,15,5], [428,60,42], [436,14,23], [441,3,115,20],
    [448,30,26,12,123,1], [466,11,10], [481,2,5,7,8,5], [492,41,44], [501,33], [505,1,109,15],
    [512,23,27], [515,110,11], [530,5,10], [545,2,2], [556,12,61], [565,21,8], [570,84,22],
    [576,15,29], [579,35,76], [594,4,9], [621,71], [629,9,15], [634,24,66], [640,6,32], [644,103,1],
    [649,13], [685,58,9], [693,3,14], [699,86,1], [705,33], [708,2,97], [714,40], [749,48,16],
    [757,1,11], [764,78], [769,25,2], [773,56,41], [779,34], [811,5,32,39,5], [822,8], [828,20,54],
    [833,9,12], [838,88], [843,9,20], [872,12,18,21,24,24], [893,69,1], [898,17], [903,84],
    [908,23], [935,13,14,4], [957,25,42], [963,14], [968,81], [972,6,11], [998,2,14,1],
    [1021,19,50], [1028,10], [1033,76], [1037,13], [1063,4], [1085,26,42], [1092,5,3], [1098,74],
    [1101,3,2], [1149,37,25], [1157,7], [1163,70], [1212,6,39,7], [1228,28,38], [1276,15,28],
    [1294,62], [1340,19,15], [1359,60], [1404,15,9], [1424,54], [1468,5,11], [1489,51], [1533,14],
    [1553,21,27], [1598,12], [1618,46], [1663,1], [1683,42], [1747,22,18], [1812,37], [1876,19,16],
    [1940,1,30], [2005,30], [2069,25,3], [2133,22,3], [2196,1,19,1], [2260,3,13], [2325,10],
  ],
  [
    [21,5,1], [29,26,73,98,96,65,12], [86,10,61,111,153,121,38,3,29,37,16,10,10,15,14],
    [154,1,43,94,36], [159,52,61], [167,6,30,14], [205,53,146,196,192,163,113,29], [214,12,13],
    [217,32,23], [223,37,195,9], [228,11,35,62,79,74,31], [268,6,105,104,41,5], [275,1,17],
    [279,123,12,5,134], [287,2,183,59], [292,1,6,5,1,74,129,117,31], [324,6], [332,4,48,4],
    [343,21,132], [346,103,30], [352,81,90], [359,6,77,28], [363,3,36,2], [372,1,48],
    [375,4,55,89,19], [384,42,79,42], [388,25,176], [397,3], [408,76,15,32,40], [416,3,67],
    [424,61,34], [429,34,84], [438,108,118,168,122,36], [447,61,151,108,88], [453,162,105],
    [463,7,103,129,78,10], [473,12], [475,9], [481,14,47,81,68,10], [488,33,87,2], [495,145,70],
    [501,22,7,131,8], [511,49,72], [515,79,19,10,198,6], [527,21,109,38], [531,36], [545,4,28,90,8],
    [551,2,22,36,1], [560,49,174], [566,74,38,76], [570,2], [575,4,73,58], [580,117,43,12,129],
    [591,3,35], [596,135], [610,1,49,8], [618,15,35,15], [625,1,165], [631,58,105,5], [635,73,27],
    [640,67,87], [645,134,93], [648,69,8], [661,168,2], [675,3], [680,19,104,149,148,106,51],
    [690,12,100,60,37,2], [696,24,116], [700,32,136], [704,33,82,2], [709,6,89,225,8,18,78],
    [726,146], [744,4,27,1], [755,57,72,12], [762,111,13,9], [766,158],
    [768,3,47,47,19,49,104,23,1,181,80,50,66], [790,1,86], [812,8,3,86], [819,2,35],
    [826,52,188,149,3], [831,100], [833,3], [835,6,121,171,5], [841,70,144,122], [855,19,4],
    [870,7,39,39], [877,20,107,183], [884,4], [890,89,231,152,2], [896,35], [901,139,127,5],
    [906,1,178,77,8], [933,29,130,138,110,12], [943,110,194], [954,34,227,123,1,19], [961,1],
    [965,5,75,70,44], [971,23,105,92,81], [997,50,80,26], [1001,122], [1008,48,128], [1019,135,124],
    [1023,114,57], [1026,3,16], [1030,14,5,131,31], [1035,1,18,13,61,138], [1061,7,6,14,93,1,140],
    [1073,39,20], [1084,132,1], [1088,12,187,77,62,9], [1096,44,196], [1103,5,152],
    [1128,76,64,53,19], [1138,3], [1148,8,33], [1153,3,125,20], [1161,160,90], [1169,86],
    [1193,100,4], [1209,17,71,109,100,19], [1218,42,82], [1225,9,210,5], [1234,12], [1257,7,24],
    [1272,24,73,102,76,37,26], [1283,22,8], [1290,68,112], [1294,42,24], [1341,26,132], [1348,2],
    [1355,107,12], [1359,4,137,55], [1405,32,71,160], [1420,58], [1425,4,136,12], [1470,84,154,98],
    [1485,11], [1489,26], [1491,9,57], [1531,63,140,48], [1535,36,160,3], [1552,6,63,13,76],
    [1557,6], [1594,4,144,139,16], [1600,62,57], [1616,30,163,27], [1620,112,9], [1659,98,44],
    [1665,34], [1680,14,180,35], [1685,60,65], [1723,14,9], [1730,1], [1745,123,53], [1750,34,77],
    [1809,11,97], [1815,50,35], [1874,39,3], [1880,50], [1939,4], [1941,15], [1944,3,18],
    [2006,88,75], [2009,1], [2065,6,70,116,100,14], [2071,9,224,10], [2128,2,45,100,77,35,1],
    [2137,194,31], [2193,1], [2197,68], [2202,150], [2259,33,60,7,210], [2266,27,30],
    [2322,78,139,86,7,25,207], [2331,3], [2385,18,90,51], [2391,7,161], [2449,4,25], [2457,71],
    [2522,4],
  ],
  [
    [167,6,30,14], [228,11,35,62,79,74,31], [292,1,6,5,1], [359,3,26], [372,1,48], [384,2],
    [424,59,34], [438,93], [450,53], [481,10,47,81,68,10], [488,33,87,2], [501,22], [503,86],
    [512,14], [515,79,19], [545,4,28,90,8], [551,2,22,36,1], [566,74,38,76], [576,66,58],
    [580,47,43], [610,1,49,8], [631,58,105,5], [640,67,87], [645,15,5], [675,3], [691,18,60,37,2],
    [696,24,116], [704,33,82,2], [709,4,56], [755,35,71,12], [762,111], [768,3,47,47,19],
    [774,22,1], [819,2,35], [827,19], [833,3], [835,6,77,7,1], [884,4], [892,13], [902,111,5],
    [957,1], [967,68,18], [1026,3,16], [1032,3,1], [1089,10,77,62,9], [1097,6], [1153,3,88,20],
    [1218,42,17], [1283,22], [1348,2],
  ],
]);

// prettier-ignore
const phone = drawing(27, 28, [
  [
    [8,4,42,64,85,104,126,101,38,1], [26,20], [40,4,55,139,187,119,43,2], [51,17,120,229],
    [70,11,93,183,212,167,135,114,140,233,249,241], [100,37,99,152,199,211,174,91,21],
  ],
  [
    [13,20,28], [36,32,48,55,60,46,8], [61,14,44,14], [72,8,49,1,9], [79,80,5], [87,21,26],
    [98,45,90,8,36,5], [105,48,84], [109,2,7,10,11,17,7], [123,1,73,44], [127,18,15], [131,12,111],
    [149,10,75,9], [153,2,24], [158,106,7], [175,4,65], [180,20], [184,61,41], [202,53,1], [207,15],
    [210,3,90], [228,31,15], [233,9,1], [237,65,17], [254,20,20], [260,7], [264,75],
    [278,3,12,17,7], [287,2], [291,69], [304,5,6], [318,64], [345,59], [372,54], [399,48], [426,45],
    [452,15,25], [479,35], [505,20,13], [531,10,18], [557,11,14], [582,1,14,6], [608,4,9], [635,1],
  ],
  [
    [6,1,38,82,116,121,66], [33,2], [38,15,7], [61,16,148,11], [88,164,108],
    [94,2,47,105,148,124,6], [111,2,64,14,33,115], [122,11,34,40,2], [136,11,73,160,154], [141,15],
    [150,23,118], [154,15], [158,54], [165,88,91], [175,17,2,101,119], [181,49,27], [184,97,111],
    [192,86,16], [199,5,84,166,90], [204,129,90,38,2,39,53,1,201,22], [219,14],
    [224,13,67,163,174,48], [231,88,77,3], [235,47,12,34,61,162,2], [252,12,28,18], [258,71,2],
    [261,2,8], [264,1], [266,116,80], [281,112,35], [285,26], [290,31,34], [293,6,127],
    [303,3,101,70], [308,154,94], [312,3], [316,110,175,5], [321,49,2], [329,9,164,100],
    [334,2,191,36], [342,98,177,11], [349,3], [355,2,140,61], [361,54,58], [368,20,144,5], [372,56],
    [382,52,22], [388,6], [395,41,2], [399,132], [409,2], [426,130,1], [453,71,15],
    [477,86,162,54,4,22], [503,24,99,4], [530,8], [557,47,20], [582,7,47,224,16],
    [607,8,106,112,115,172], [632,5,44,92,35], [637,108,66], [664,42,2],
  ],
  [
    [154,15], [181,49,27], [205,16,38,2,39,53], [231,31,71,3], [235,47,12], [258,63,2], [261,2,8],
    [285,26], [312,3],
  ],
]);
