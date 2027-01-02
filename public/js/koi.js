// Keep the fish in the original 1440 × 900 board units. Extra water
// extends the banks around the same centre, not the scale of a fish.
const GLYPHS = ".,:;+xX#MW@'";
const GLYPH_ID = new Map(Array.from(GLYPHS, (c, i) => [c, i]));

function route(d) {
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", d);
  const length = path.getTotalLength();
  // Measuring a curve for every point on every frame is too slow. Sample
  // it once, interpolating between samples and extending open ends straight.
  const steps = Math.ceil(length / 6);
  const xs = new Float32Array(steps + 1);
  const ys = new Float32Array(steps + 1);
  for (let i = 0; i <= steps; i++) {
    const pt = path.getPointAtLength((i * length) / steps);
    xs[i] = pt.x;
    ys[i] = pt.y;
  }
  const invLen = steps / length;
  function at(s, out) {
    if (s < 0) {
      out.x = xs[0] - s;
      out.y = ys[0];
      return;
    }
    if (s >= length) {
      out.x = xs[steps] - (s - length);
      out.y = ys[steps];
      return;
    }
    const index = s * invLen;
    const i = index | 0;
    const t = index - i;
    out.x = xs[i] + (xs[i + 1] - xs[i]) * t;
    out.y = ys[i] + (ys[i + 1] - ys[i]) * t;
  }
  return { at, length };
}

// Open bends join the lettering to the water. Nothing loops back.
const exits = [
  route("M182 320 C53 320 67 91 179 91 C310 91 234 340 251 535"),
  route("M182 488 C65 488 66 659 121 746 C176 832 282 783 261 641 C251 570 230 440 182 330"),
];

// Set one koi in the same type as the waves. Read each line from nose to
// tail. Stars let the waves show through as scales. The two @s are eyes.
const koi = [
  "            .:;+;:,.",
  "         .:+xXXxx+;:..",
  "        ;xX##Xx+;:,..                        .:;+xx+;:,.      .",
  "   ,.  ;xXx+:.                        ..:;+xX#MM#Xxx+;:,.  .",
  " ;    .+XX#MWW##Xxx+;:..              .;+X#MWMM#Xxx+;:,.    .",
  ",  @ +X#Xx+;:*********xx+;:..       .;+X#MM#Xxx+;:,.  .",
  " ;+x#X+;:.**********;:+X#Xx+;:,..  ;x#MM#Xx+;:.",
  "+X#MWMX+;********:;********xXXx++x#MW#Xx+;:.",
  "X#MW#W#X+**********;+x#M#X********#Xx+;:.",
  "+X#WMMX+;:****************Xx+;:+X#MM#Xxx+;:.",
  " +xx#X+;:***;:..;+x#X********:,.  .;x#MWW#Xx+;:,.",
  ",  @ +X#M#x+**********xx+;..        .;+X#MWMM#Xxx+;:.",
  " ;    .+xX###MM#XXxx+;,.               .:+xX#MMMW#Xxx+;:,.    .",
  "   '.  ;xXx+:..                           .:;+xX#MM#Xxx+;:,.  .",
  "        :+X#Xx+;:,..                          ..,;xXXxx+;:,.    .",
  "         .;+XXxx+;:,.",
  "            .:;+,.",
];
const koiRows = koi.length;
const koiCols = Math.max(...koi.map((row) => row.length));
const koiPitch = 6.7; // Distance between artwork columns in open water.
const bloomDistance = 280; // Travel from a letter to full size.
const exitGrow = 1.65; // Growth across the lettering before entering the water.
const spineStep = 25; // Columns from nose to belly and belly to the fork.

// Keep length and width in proportion while a fish grows out of the type.
function bloomPos(e, r) {
  if (e <= 0) return r * e;
  if (e >= bloomDistance) return e - 0.5 * (1 - r) * bloomDistance;
  return r * e + 0.5 * (1 - r) * e * e / bloomDistance;
}

function bloomTravel(pos, r) {
  if (pos <= 0) return pos / r;
  const knee = 0.5 * (1 + r) * bloomDistance;
  if (pos >= knee) return pos + 0.5 * (1 - r) * bloomDistance;
  return 2 * pos / (r + Math.sqrt(r * r + 2 * (1 - r) * pos / bloomDistance));
}

// Pre-pack each column's non-space marks so fish() never touches strings.
const koiColumns = Array.from({ length: koiCols }, (_, col) => {
  const entries = [];
  for (let row = 0; row < koiRows; row++) {
    const ch = koi[row][col];
    if (!ch || ch === " ") continue;
    const isStar = ch === "*";
    const id = isStar ? -2 : (GLYPH_ID.get(ch) ?? -1);
    if (id === -1) continue;
    const cap = (col - 4) ** 2 + (row - 8) ** 2 <= 4;
    let bonus = 0;
    if (ch === "@") bonus = 1;
    else if (cap || isStar) bonus = 0.4;
    else if (ch === "#" || ch === "M" || ch === "W") bonus = 0.2;
    const scatter = Math.sin(col * 31 + row * 13);
    // The rounded back catches more light than the fins. Keep the small
    // variations on the same scales as the fish turns, not on screen cells.
    const back = Math.max(0, 1 - ((col - 18) / 19) ** 2 - ((row - 8) / 5) ** 2);
    const sheen = 0.55 + back * (0.54 + 0.23 * scatter);
    // Start the fade in the dark strokes of the fins, not just the faint
    // punctuation at the tips. Only the outer rows move as the fins scull.
    const web = col >= 7 && col < 24 ? Math.max(0, Math.abs(row - 8) - 4) : 0;
    const fin = Math.max(0, web - 1);
    const transmission = Math.min(0.58, Math.max(0.21 * web, 0.045 * (col - 38)));
    entries.push({ row, id, isStar, cap, bonus, scatter, sheen, fin, web, transmission });
  }
  return entries;
});

const ptNow = { x: 0, y: 0 };
const ptFront = { x: 0, y: 0 };
const ptBack = { x: 0, y: 0 };

// Let the head pick a bend once per visit. Each section of the body will
// reach that bend a little later, rather than rotating the whole fish.
function upstream(i, visit) {
  // Back can resume in the lettering. Take the same bends as before.
  visit.bends ??= [];
  const [turn, drift] = visit.bends[i] ??= [Math.random() * 70 - 35, Math.random() * 32 - 16];
  // The lower fish follows changelog before banking up. The smaller
  // one takes a tighter turn out of contents and up through blog.
  const d = i
    ? `M1060 672 C963 672 953 710 846 650
       C${710 + turn} 573 ${900 + turn} 562 880 488
       C857 402 773 ${451 + drift} 681 405 S488 406 378 406`
    : `M1000 585 C920 585 ${866 + turn} 544 931 490
       C${998 + turn} 433 941 377 863 405
       C770 439 786 ${266 + drift} 653 315 S514 318 404 318`;
  return route(d);
}

function svg(parent, tag, attrs) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const key in attrs) node.setAttribute(key, attrs[key]);
  parent.append(node);
  return node;
}

// Use the live alphabet as the window, including the grey letters on
// either side of each word. The SVG never takes over a link or its hover.
function aquarium(hero) {
  const sheet = svg(hero, "svg", {
    class: "aquarium", viewBox: "200 230 1080 528", "aria-hidden": true,
  });
  const bounds = { x: 200, y: 230, width: 1080, height: 528 };
  const mask = svg(sheet, "mask", {
    id: "koi-strokes", maskUnits: "userSpaceOnUse", ...bounds,
  });
  // Leave a faint continuous silhouette even between widely spaced letters.
  svg(mask, "rect", { ...bounds, fill: "#505050" });
  const words = [];
  const spreading = [];
  const letters = document.createTreeWalker(hero.querySelector(".alphabet"), NodeFilter.SHOW_TEXT);
  while (letters.nextNode()) {
    const node = letters.currentNode;
    const el = node.parentElement;
    // Ignore the invisible width guides and the duplicate half of a prefix.
    if (!node.data.trim() || el.closest(".measure, .light-prefix")) continue;
    const text = svg(mask, "text", {
      "font-size": 80, "dominant-baseline": "central", fill: "white",
    });
    text.append(node.cloneNode());
    const range = document.createRange();
    range.selectNodeContents(node);
    words.push({ el, text, range });
  }
  const school = svg(sheet, "g", {
    mask: "url(#koi-strokes)", "stroke-width": 1.36, "stroke-linecap": "round",
  });
  function align() {
    const box = sheet.getBoundingClientRect();
    const scale = bounds.width / box.width;
    spreading.length = 0;
    for (const { el, text, range } of words) {
      const b = range.getBoundingClientRect();
      const tracking = parseFloat(getComputedStyle(el).letterSpacing) || 0;
      const y = bounds.y + (b.top + b.height / 2 - box.top) * scale;
      text.setAttribute("letter-spacing", tracking * scale);
      text.setAttribute("x", bounds.x + (b.left - box.left) * scale);
      text.setAttribute("y", y);
      if (tracking && el.matches(".word")) {
        // The link box stays put. Its visible letters spread from the centre.
        const link = el.parentElement.getBoundingClientRect();
        const center = bounds.x + (link.left + link.width / 2 - box.left) * scale;
        const stretch = (b.width - tracking - link.width) / link.width;
        spreading.push({ center, y, stretch });
      }
    }
  }
  // Blend the displacement between neighbouring lines so the head and
  // tail can cross different rows, even while a link is closing.
  function shift(x, y) {
    let dx = 0;
    for (const row of spreading) {
      const weight = ease(clamp(1 - Math.abs(y - row.y) / 88));
      dx += (x - row.center) * row.stretch * weight;
    }
    return dx;
  }
  const observer = new ResizeObserver(align);
  for (const { el } of words) observer.observe(el);
  return {
    school, shift,
    remove() {
      observer.disconnect();
      sheet.remove();
    },
  };
}

// In the type, one scale is only a couple of pixels. Pack each column
// of the same ASCII drawing once so it can turn independently on a bend.
function fry(school, index) {
  const colors = ["var(--paper)", "var(--accent)", "var(--ink)"];
  return koiColumns.map((entries, col) => {
    const slice = svg(school, "g", {});
    const paths = ["", "", ""];
    for (const { row, id, cap, isStar } of entries) {
      const mark = GLYPHS[id];
      if (mark === "." || (mark === "," && col > 10)) continue;
      const ink = mark === "@" || (isStar && (index || (col > 18 && row > 8)));
      const red = cap || isStar || (col > 35 && (mark === "M" || mark === "W"));
      paths[ink ? 2 : red ? 1 : 0] += `M0 ${row - 8}v.5`;
    }
    paths.forEach((d, i) => {
      if (d) svg(slice, "path", { stroke: colors[i], d });
    });
    return slice;
  });
}

function heading(path, s, span) {
  path.at(s, ptNow);
  path.at(s + span, ptFront);
  path.at(s - span, ptBack);
  return Math.atan2(ptBack.y - ptFront.y, ptBack.x - ptFront.x);
}

function ascend(track, head, beat, effort, shift) {
  const { path, slices, pitch } = track;
  const progress = clamp(head / path.length);
  const grow = 1 + (exitGrow - 1) * progress * progress;
  const step = pitch * grow;
  const fanBase = pitch * (9 / koiPitch);
  // Keep a few fading scales over the seam until the first wave cells
  // have picked them up. The grid keeps a clear margin around the type.
  while (head - track.nose * step > path.length + 26 && track.nose < slices.length) {
    slices[track.nose++].remove();
  }
  for (let col = track.nose; col < slices.length; col++) {
    const s = head - col * step;
    const u = col / koiCols;
    const angle = heading(path, s, 14);
    const swing = beat - 6.5 * u;
    const bend = (3 + (16 + 6 * effort) * u * u) * Math.sin(swing);
    const loose = Math.max(0, (s - path.length) / 26);
    // Surface nose first inside the starting word, not as a whole sprite.
    slices[col].setAttribute("opacity", ease(clamp(s / 42)) * (1 - loose));
    const fan = (fanBase + (u < 0.4 ? 0.14 : 0.34) * Math.cos(swing)) * grow + loose;
    const dx = Math.sin(angle);
    const dy = Math.cos(angle);
    const x = ptNow.x + shift(ptNow.x, ptNow.y) - dx * bend;
    const y = ptNow.y + dy * bend;
    slices[col].setAttribute("transform",
      `matrix(${step * dy} ${step * dx} ${-fan * dx} ${fan * dy} ${x} ${y})`,
    );
  }
}

// One wave, from a small nod at the nose through the shoulders
// and belly to the broad sweep of the fork.
function strokeAt(u, beat, power, flex, motion) {
  const reach = 5 + u * (34 + (8 + 14 * flex) * u);
  const stroke = reach * power * Math.sin(beat - 6.5 * u);
  // On a quick start the middle bows out first. The fork follows
  // on the other side of the curve, then springs back just once.
  if (!motion?.recovery) return stroke;
  return stroke + 56 * u * (1 - u) * (motion.arch ?? 0)
    - 48 * ease(clamp((u - 0.34) / 0.66)) * (motion.curl ?? 0);
}

// Bend the pattern, not the type. The grid itself stays upright, even
// on the inside of a turn where several marks fit into a single cell.
function fish(plot, index, track, motion, flex, trail) {
  const { size } = track;
  const beat = motion ? motion.beat : track.beat;
  const effort = motion ? motion.effort : 1;
  // Use the turn arriving at the fork, not the head's next heading.
  const curve = motion ? limit(turn(motion.body[8].angle - motion.body[14].angle) * 1.4, 1) : 0;
  for (let col = 0; col < koiCols; col++) {
    const emerged = motion ? Infinity : track.travel - col * koiPitch * size;
    if (emerged < 0) break;
    const entries = koiColumns[col];
    if (!entries.length) continue;
    const angle = motion ? spineAt(motion, col) : exitPose(track, index, col);
    const u = col / koiCols;
    const swing = sweepRoom(col, size, motion);
    const power = motion ? ptNow.kick : 1;
    const stroke = strokeAt(u, beat, power, flex, motion);
    const section = col < spineStep ? 0 : 1;
    const blend = ease(clamp(col / spineStep - section));
    const lean = motion
      ? motion.bends[section] * (1 - blend) + motion.bends[section + 1] * blend
      : 0;
    // Point each slice across the moving spine, not the original
    // straight centreline. The fins turn with the body.
    const front = strokeAt(u - 2 / koiCols, beat, power, flex, motion);
    const back = strokeAt(u + 2 / koiCols, beat, power, flex, motion);
    const tilt = angle + Math.atan2((back - front) * swing, 4 * koiPitch);
    const dx = Math.sin(tilt), dy = Math.cos(tilt);
    const bloom = Math.min(1, emerged / bloomDistance);
    const scale = size * (track.exitRatio + (1 - track.exitRatio) * bloom);
    const sway = (stroke + lean) * scale * swing;
    const px = ptNow.x - Math.sin(angle) * sway;
    const py = ptNow.y + Math.cos(angle) * sway;
    // Each lobe folds towards the spine as the stroke runs out.
    // Keep its thickness and the root intact. The tips yield most.
    const fork = ease(clamp((col - 36) / 21));
    const tuck = 2.7 * fork * (1 - power * swing) * (1 - clamp((motion ?? track).speed / 180));
    for (let k = 0; k < entries.length; k++) {
      const e = entries[k];
      // The tips of the paired fins scull gently as the tail rests.
      const flutter = motion && e.fin
        ? e.fin * (1 - clamp(effort)) * 0.03 * Math.sin(beat + 0.08 * e.row) : 0;
      const row = e.row - 8;
      // Fold the inside lobe and let the outside one trail aft.
      const side = Math.sign(row);
      const outside = side * curve;
      const fold = Math.max(0, -outside) * fork * (1.3 - 0.4 * tuck);
      const lag = Math.max(0, outside) * fork * 16 * scale;
      const offset = 9 * (row * (1 + flutter) - side * (tuck + fold)) * scale;
      const red = e.cap || (e.isStar && index === 0) ? 1 : 0;
      const bonus = red && e.bonus < 0.4 ? 0.4 : e.bonus;
      let span = offset, sweep = lag;
      if (e.web) {
        // Measure along the fin so one parallel to a bank stays open.
        const edge = extraX + (side * dx > 0 ? px : 352 - px);
        const end = extraY + (side * dy < 0 ? py : 900 - py);
        const room = Math.min(edge / Math.max(0.1, Math.abs(dx)),
          end / Math.max(0.1, Math.abs(dy))) / scale;
        // A braking fin also reaches forward. Check the outer tip
        // at full extension before opening it on a diagonal.
        const bank = clamp((94 - room) / 36);
        const peer = Math.max(0, side * (motion?.foldFin ?? 0));
        const reach = bankDistance(px - scale * (side * 90 * dx + 44 * dy),
          py + scale * (side * 90 * dy - 44 * dx));
        const brake = (motion?.brake ?? 0) * clamp(reach / (24 * scale)) * (1 - peer) * (1 - bank);
        const foldIn = Math.max(9 * bank * e.fin, 7 * peer * e.web);
        span += side * scale * (3 * brake * e.web - foldIn);
        sweep += scale * e.web * (6 * peer - 11 * brake);
      }
      const x = px - span * dx + sweep * dy;
      const y = py + span * dy + sweep * dx;
      // Follow the leading scale and both tips of the tail before rounding.
      const bow = col === 0 && e.row === 8;
      if (bow || (col === 51 && Math.abs(e.row - 8) === 5)) {
        trail(track, e.row, x, y, bow);
      }
      // Individual scales drift as punctuation just outside the type.
      const loose = 1 - emerged / (110 + 46 * e.scatter);
      if (loose > 0 && !e.cap && GLYPHS[e.id] !== "@") {
        const mark = loose > 0.68 ? GLYPH_ID.get(",")
          : loose > 0.32 ? GLYPH_ID.get("+") : e.id;
        const drift = loose * e.scatter;
        plot(x - 8 * loose - 11 * drift, y + 38 * drift * bloom,
          mark, red, 1 - loose * 0.36, bonus, e.sheen, e.transmission * bloom);
      } else {
        plot(x, y, e.id, red, 1, bonus, e.sheen, e.transmission * bloom);
      }
    }
  }
}

// Only the entrance follows a drawn curve. Beyond the M and O each
// nose turns into clear water, taking the rest of the fish with it.
function enter(track, i, t, tank) {
  const { duration, phase } = track;
  const out = Math.max(0, t - duration);
  // Leave the type at speed, then shed momentum in the open bend.
  const rush = 550;
  const straight = Math.min(out, bloomTravel(track.entry, track.exitRatio) / rush);
  const bend = out - straight;
  const coast = i ? 90 : 108;
  const drag = 1.75;
  const fade = Math.exp(-drag * bend);
  track.travel = straight * rush + bend * coast + (rush - coast) * (1 - fade) / drag;
  track.speed = coast + (rush - coast) * fade;
  const rhythm = i ? 1.85 : 2.8;
  track.tempo = rhythm + track.speed / 65;
  track.beat = phase + Math.min(t, duration) * 15 + out * rhythm + track.travel / 65;
  const p = Math.min(1, t / duration);
  const stroke = p * Math.PI * (i ? 6 : 4) + phase;
  const kick = Math.sin(stroke) - Math.sin(phase);
  const head = (p + (i ? 0.035 : 0.045) * kick) * track.path.length;
  const columns = track.travel / (koiPitch * track.size);
  ascend(track, head + columns * track.pitch * exitGrow, track.beat, Math.cos(stroke), tank.shift);
}

const ease = (x) => x * x * (3 - 2 * x);
const clamp = (x) => Math.min(1, Math.max(0, x));
const limit = (x, max) => Math.max(-max, Math.min(max, x));
const between = (lo, hi) => lo + Math.random() * (hi - lo);
const turn = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const joint = 4; // Drawing columns between joints of the spine.
// Like the scratch points above, these bounds belong to the current
// frame. Widen the original 352 × 900 pond equally on either side.
let extraX = 0, extraY = 0;
const bankDistance = (x, y) =>
  Math.min(x + extraX, 352 + extraX - x, y + extraY, 900 + extraY - y);

// On a resize or page change the new banks may be inside a saved pose.
// Fit the whole pair until they swim in. Never squeeze individual joints.
function fitWater(visit, x, y) {
  extraX = x;
  extraY = y;
  if (visit.swimmers && (visit.extraX > x || visit.extraY > y)) {
    for (const m of visit.swimmers) {
      m.ty = 450 + limit(m.ty - 450, 260 + 0.7 * y);
      for (const joint of m.body) {
        // Allow 64 units for a folded fin on either side of the spine.
        extraX = Math.max(extraX, Math.min(visit.extraX, Math.abs(joint.x - 176) + 64 - 176));
        extraY = Math.max(extraY, Math.min(visit.extraY, Math.abs(joint.y - 450) + 64 - 450));
      }
    }
  }
  visit.extraX = extraX;
  visit.extraY = extraY;
  return Math.min((176 + x) / (176 + extraX), (450 + y) / (450 + extraY));
}

function exitPose(track, i, col) {
  const emerged = track.travel - col * koiPitch * track.size;
  const s = bloomPos(emerged, track.exitRatio) - track.entry;
  const exit = clamp(-s / track.entry);
  const angle = heading(exits[i], s, 72);
  ptNow.x += track.shift * exit;
  // On a long swim out of the type, part as the fins open. On a short
  // screen give some of that height back before rounding the bend.
  const part = clamp((s + track.entry) / 155);
  const fan = (i ? 1 : -1) * Math.min(58, 0.8 * extraX);
  const settle = fan - limit(fan, 24 + extraY);
  ptNow.y += track.dip * ease(exit) + fan * ease(part) - settle * (1 - ease(exit));
  const slope = (track.dip + settle) * 6 * exit * (1 - exit)
    - fan * 6 * part * (1 - part) * track.entry / 155;
  return angle + Math.atan2(slope, track.entry + track.shift);
}

// Keep the exit's speed, turn and stroke. Taking over the steering
// shouldn't look like a brake or the start of a new tail beat.
function release(track, i) {
  const body = [];
  for (let col = 0; col < koiCols + joint; col += joint) {
    const angle = exitPose(track, i, col);
    body.push({ x: ptNow.x, y: ptNow.y, angle, kick: 1 });
  }
  const speed = track.speed;
  const yaw = turn(body[0].angle - body[1].angle) * speed / (joint * koiPitch * track.size);
  return {
    body, bearing: body[0].angle + Math.PI, yaw, speed,
    beat: track.beat, effort: 1, stroke: 0, tempo: track.tempo, pause: between(1.6, 3.2),
    direction: 0, tx: 0, ty: 0, escape: 0, recovery: 0, bends: [0, 0, 0],
  };
}

function spineAt(motion, col) {
  const n = Math.floor(col / joint);
  const a = motion.body[n], b = motion.body[n + 1];
  const t = col / joint - n;
  ptNow.x = a.x + (b.x - a.x) * t;
  ptNow.y = a.y + (b.y - a.y) * t;
  ptNow.kick = 0.1 + 0.9 * (a.kick * (1 - t) + b.kick * t);
  return a.angle + turn(b.angle - a.angle) * t;
}

// Leave room for the width of the folded fish before spending the
// remaining space on its stroke. Ease off before the broad fork root,
// including the extra sweep as a startled fish straightens.
function sweepRoom(col, size, motion) {
  const fork = ease(clamp((col - 22) / 14));
  const distance = bankDistance(ptNow.x, ptNow.y) / size;
  const reach = 22 + fork * (44 + 48 * Math.abs(motion?.curl ?? 0));
  const bank = clamp((distance - 54) / reach);
  // The head and shoulders start inside the alphabet, beyond the bank.
  if (!motion) return 1 - (1 - bank) * fork;
  return Math.min(bank, 1 - (1 - (motion.forkRoom ?? 1)) * fork);
}

// The expanding type can bend a fish. A pointer wave can change
// its course, but the ripples behind it mustn't shake the body.
function feel(swimmers, i, size, current, center, scale, dt, left = 0) {
  const m = swimmers[i];
  const threshold = i ? 0.62 : 0.5;
  let strongest = 0;
  let front;
  for (let part = 0; part < 3; part++) {
    const col = part * spineStep;
    const angle = spineAt(m, col);
    const nx = -Math.sin(angle), ny = Math.cos(angle);
    const swing = sweepRoom(col, size, m);
    const sway = (strokeAt(col / koiCols, m.beat, ptNow.kick, 0, m) + m.bends[part]) * size * swing;
    const x = ptNow.x + nx * sway;
    const y = ptNow.y + ny * sway;
    const flow = current(left + x * scale, center + (y - 450) * scale, nx, ny);
    const bend = (i ? 13 : 18) * Math.tanh(3 * (flow?.letters ?? 0));
    m.bends[part] += (bend - m.bends[part]) * (1 - Math.exp(-dt * (i ? 9 : 14)));
    if (flow && flow.impact > strongest) {
      strongest = flow.impact;
      front = flow;
    }
  }
  // React once to a stroke, not to its returning waves. A fresh
  // front can interrupt a glide, even if the cursor just passed.
  const rising = strongest - (m.impact ?? 0) > threshold / 2;
  m.impact = strongest;
  if (strongest <= threshold) return;
  if (m.recovery > 0 && (front.onset === m.onset || !rising)) return;
  const other = swimmers[1 - i];
  m.onset = front.onset;
  const strength = clamp((strongest - threshold) * 3);
  if (m.bank || roomAhead(m.body[0], Math.cos(m.bearing), Math.sin(m.bearing), other) < 0.6) {
    // Hesitate without dropping the turn or steering across the other fish.
    m.side = 0;
    m.escape = 0;
    m.recovery = 0.22 + 0.12 * strength;
    return;
  }
  m.escape = 0.46 + 0.06 * strength;
  m.recovery = m.escape + between(1.1, 1.7);
  veer(m, Math.atan2(front.y, front.x), other);
  // On a straight escape, gather the stroke already at the fork.
  const sweep = Math.sin(m.beat - 6.5 * 51 / koiCols);
  m.side = Math.sign(turn(m.flee - m.bearing)) || (sweep > 0 ? -1 : 1);
  // Resume the pause that was already under way, not a new stroke
  // on the exact frame the splash wears off.
  m.pause = m.recovery + Math.min(2, m.pause);
  m.stroke = 0;
}

// A head-on splash calls for a turn into open water, not a
// U-turn on the spot. Choose the way out once, before the trough.
function veer(m, away, other) {
  const head = m.body[0];
  m.away = away;
  let best = -Infinity;
  // Leave space for our own tail, the other fish and where
  // its head is going next. In a tight spot, flinch rather than cross it.
  const fork = m.body[12], peer = other.body[0];
  const nextX = peer.x + 220 * Math.cos(other.bearing);
  const nextY = peer.y + 220 * Math.sin(other.bearing);
  const headOn = Math.cos(away - m.bearing) < -0.82;
  const reach = headOn ? 145 : 190;
  const arc = between(1.22, 1.42);
  for (let i = -4; i <= 4; i++) {
    const a = m.bearing + i * arc / 4;
    const x = head.x + reach * Math.cos(a), y = head.y + reach * Math.sin(a);
    let gap = Math.hypot(x - nextX, y - nextY);
    for (let j = 0; j < other.body.length; j += 2) {
      const b = other.body[j];
      gap = Math.min(gap, Math.hypot(x - b.x, y - b.y));
    }
    const room = Math.min(92, bankDistance(x, y), gap - 110,
      Math.hypot(x - fork.x, y - fork.y) - 165);
    // On a long diagonal, favour open water ahead of a hairpin
    // that would send the fish straight back across its companion.
    const reversal = extraX ? Math.max(0, 0.25 - m.direction * Math.sin(a)) : 0;
    const score = Math.cos(a - away) + room / 32 - 8 * reversal
      - (headOn && Math.abs(i) < 3 ? 1.8 : 0);
    if (score > best) {
      const swing = headOn && gap > 285 ? 1 : 0.1 + 0.9 * clamp((room - 18) / 70);
      m.flee = m.bearing + (a - m.bearing) * swing;
      best = score;
    }
  }
}

// Look well ahead. A fish cruises towards a patch of open water,
// then takes one broad turn across the margin, never a sideways step.
function steer(m, other, dt, xRoom = extraX) {
  const head = m.body[0], peer = other.body[0];
  const dx = Math.cos(m.bearing), dy = Math.sin(m.bearing);
  const clear = roomAhead(head, dx, dy, other);
  // The noses can have passed while the forks are still abreast.
  // Ease the same stroke near the other fish as near a bank.
  const fork = m.body[13], shoulder = m.body[4];
  let gap = 200, near = 205, tuck = 0;
  for (let j = 0; j < other.body.length; j += 2) {
    const b = other.body[j];
    gap = Math.min(gap, Math.hypot(b.x - fork.x, b.y - fork.y));
    // The head may have moved on. Check which side of the shoulder
    // the nearest part of the other fish is actually passing.
    const x = b.x - shoulder.x, y = b.y - shoulder.y;
    const distance = Math.hypot(x, y);
    if (distance < near) {
      near = distance;
      const across = y * Math.cos(shoulder.angle) - x * Math.sin(shoulder.angle);
      tuck = ease(clamp((205 - near) / 55)) * limit(across / 100, 1);
    }
  }
  const fin = m.foldFin ?? 0;
  m.foldFin = fin + (tuck - fin) * (1 - Math.exp(-dt * 6));
  // Take up the load gradually, especially on leaving the lettering.
  const room = m.forkRoom ?? 1;
  m.forkRoom = room + (ease(clamp((gap - 150) / 50)) - room) * (1 - Math.exp(-dt * 10));
  if (m.escape > 0) {
    const max = Math.min(2.7, 0.5 + m.speed / 65);
    const rate = limit(turn((m.flee ?? m.away) - m.bearing) * 4.6, max);
    m.yaw += (rate - m.yaw) * (1 - Math.exp(-dt * 12));
    m.bearing += m.yaw * dt;
    const room = bankDistance(head.x + 90 * dx, head.y + 90 * dy);
    return clear * clamp((room - 30) / 45);
  }
  if (!m.direction || (m.ty - head.y) * m.direction <= 0) {
    // Leave enough water beyond the destination to come round.
    m.direction = head.y < 450 ? 1 : -1;
    m.ty = 450 + m.direction * between(120 + 0.4 * extraY, 260 + 0.7 * extraY);
    m.tx = between(105, 247);
    m.bank = 0;
    m.cross = 0;
  }
  // Aim past the far side of a turn, not at the other nose. Hold
  // that course until the whole fish has had time to pass.
  const ahead = (peer.y - head.y) * m.direction;
  const remaining = Math.abs(m.ty - head.y);
  const open = head.x < 176 ? 78 : 274;
  const wide = clamp(extraX / 100);
  const tx = m.tx + Math.max(0.5 * wide, ease(clamp((320 - remaining) / 215))) * (open - m.tx);
  const opposite = (other.bank ? other.end > 176 : head.x < peer.x) ? 78 : 274;
  const side = m.direction === other.direction ? open : opposite;
  const pass = clamp((600 + extraY - Math.abs(ahead)) / (190 + extraY * 0.5))
    * clamp((ahead + 480) / 130);
  let x = tx + 0.9 * pass * (side - tx);

  // Choose a crossing as the nose comes out of a turn. On the way in,
  // the opposite side is just where the usual U-turn will end.
  // A longer crossing also needs the other fish to be coming round.
  const ready = !extraX || (m.direction !== other.direction &&
    other.direction * Math.sin(other.bearing) > -0.6);
  if (ready && !m.bank && !m.cross && !other.cross &&
      dy * m.direction > 0.9 && ahead > 500 + 0.7 * extraX &&
      (m.tx - 176) * (head.x - 176) < 0) {
    m.cross = 352 - open;
  }
  // Both need the tighter turn to clear the middle. Once the noses
  // have passed, let each return to its own destination.
  const crossing = ahead > 0 && (m.cross || other.cross);
  if (crossing) x = m.cross || 352 - other.cross;

  // A destination farther from the middle takes a wider line. Ease
  // back in as the next turn approaches. Only the aim moves outwards.
  const reach = xRoom * (0.35 + 0.65 * Math.abs(m.tx - 176) / 71);
  const approach = ease(clamp(1 - remaining / (360 + extraY)));
  x += (x - 176) / 98 * reach * (1 - 0.25 * approach);
  const vertical = m.direction * Math.PI / 2;
  const angle = Math.atan((x - head.x) / ((crossing ? 40 : 90) + 0.35 * extraX));
  const aim = vertical - m.direction * limit(angle, crossing ? 1.36 : 1.03);
  let rate = turn(aim - m.bearing) * 2.1;
  let radius = (crossing ? 70 : 105) + 30 * wide;
  // Commit to one side until the nose comes round. Choose a radius
  // that brings it parallel with the bank at the far end of the turn.
  if (!m.bank && dy * m.direction < 0.05) {
    const across = Math.abs(dx) > 0.6 + wide ? Math.sign(dx) : head.x < 176 ? 1 : -1;
    m.bank = across * m.direction;
    m.end = 176 + across * (between(73, 95) + 0.5 * reach);
  }
  if (m.bank) {
    const arc = m.bank * turn(vertical - m.bearing);
    if (arc > 0.09 || arc < -1.5) {
      radius = Math.min(145 + 0.2 * extraY, Math.max(80,
        Math.abs((m.end - head.x) / (m.direction - dy))));
      rate = m.bank * 3;
      // Round a little sooner to give way. Otherwise glide along
      // the end bank if one semicircle won't reach the chosen line.
      if (extraX && crossing && other.cross && (m.end - 176) * (other.cross - 176) > 0) {
        radius = Math.min(radius, 92);
      } else if (extraX && dx * (m.end - head.x) > radius && arc < 2.15) {
        rate = m.bank * (arc - Math.PI / 2) * 2.4;
      }
    } else m.bank = 0;
  }
  // A turn of radius r needs r * (1 - |dy|) more horizontal space.
  // Tighten early rather than bounce or slide along the bank.
  const spare = extraX + (dx < 0 ? head.x : 352 - head.x) - 65;
  if (spare < 122 * (1 - Math.abs(dy)) + 12 && (!m.bank || dy * m.direction >= 0)) {
    if (m.bank || rate * dx * m.direction < 0) rate = turn(vertical - m.bearing) * 5;
    radius = Math.min(radius, Math.max(45, spare / Math.max(0.001, 1 - Math.abs(dy)) * 0.82));
  }
  // Only turn in place if the way forward is nearly blocked.
  const tight = clamp((78 - bankDistance(head.x + 25 * dx, head.y + 25 * dy)) / 28);
  if (tight > 0.65) {
    const inward = turn(Math.atan2(450 - head.y, 176 - head.x) - m.bearing);
    if (Math.abs(inward) > Math.PI / 2) rate = inward * 1.8;
  }
  const yieldTurn = m.bank ? 0 : 0.22 * (1 - clear);
  const max = m.speed / radius + 0.32 * tight * tight + yieldTurn;
  m.yaw += (limit(rate, max) - m.yaw) * (1 - Math.exp(-dt * 5));
  m.bearing += m.yaw * dt;
  return clear;
}

// Check the water ahead against the whole silhouette, not just the
// other nose. Coast until even the tips of its tail have gone by.
function roomAhead(head, dx, dy, other) {
  let clear = 1;
  for (let j = 0; j < other.body.length; j += 2) {
    const b = other.body[j];
    const x = b.x - head.x, y = b.y - head.y;
    const ahead = x * dx + y * dy;
    if (ahead <= 0) continue;
    const across = Math.abs(x * dy - y * dx);
    // The fork sweeps farther out than the shoulders.
    const width = j < 10 ? 145 : 165;
    const risk = clamp((218 - ahead) / 118) * clamp((width - across) / 52);
    clear = Math.min(clear, 1 - risk);
  }
  return 0.15 + 0.85 * clear;
}

// A lazy sweep, then coast. The tail keeps a little movement while
// the fish hangs almost still between bouts of swimming.
function paddle(m, i, clear, dt) {
  const fleeing = m.escape > 0;
  m.escape = Math.max(0, m.escape - dt);
  m.recovery = Math.max(0, m.recovery - dt);
  if (m.stroke > 0) {
    m.stroke -= dt;
    // Dip only on a long glide the fish already chose in open water.
    if (m.stroke <= 0) m.dive = m.pause > 6 && !m.bank && clear > 0.8;
  } else m.pause -= dt;
  if (m.stroke <= 0 && m.pause <= 0 && !m.recovery) {
    m.stroke = between(1.15, 1.78);
    m.pause = m.bank ? between(0.8, 1.6) : between(1.1, i ? 3.6 : 3.1);
    if (!m.bank && clear > 0.65 && Math.random() < 0.3) m.pause += between(2.5, 5);
    m.tempo = 2 * Math.PI / m.stroke;
  }
  // The next stroke or a splash brings it back up. This changes
  // contrast and wake strength, never the timing or thrust of a stroke.
  if (m.stroke > 0 || m.recovery) m.dive = false;
  m.depth = clamp((m.depth ?? 0) + dt * (m.dive ? 0.4 : -0.8));
  const effort = m.stroke > 0 ? clear : 0;
  m.effort += (effort - m.effort) * (1 - Math.exp(-dt * 3));
  // Carry the strength of a stroke back separately from its phase.
  // This way the tail doesn't lose the wave while the fish coasts.
  const transfer = 1 - Math.exp(-dt * 15);
  m.body[0].kick = m.effort;
  for (let j = 1; j < m.body.length; j++) {
    const kick = m.body[j].kick ?? 0;
    m.body[j].kick = kick + (m.body[j - 1].kick - kick) * transfer;
  }
  let push;
  let drag = 0.54 + (1 - clear) * 1.4;
  if (m.recovery > 0) {
    // The belly loads the tail. Only the release of that same bend
    // propels the fish. No room for a push means no wind-up either.
    const forward = m.side ? clamp(1.4 * (1 + Math.cos(m.away - m.bearing))) : 0;
    const brace = ease(clamp((m.escape - 0.32) / 0.06));
    const load = (m.side || 0) * clear * forward * brace;
    const arch = m.arch ?? 0, curl = m.curl ?? 0;
    m.arch = arch + (load - arch) * (1 - Math.exp(-dt * 19));
    m.curl = curl + ((arch + m.arch) / 2 - curl) * (1 - Math.exp(-dt * 12));
    const release = Math.max(0, Math.abs(curl) - Math.abs(m.curl));
    push = 3.7 * release / dt * clear * forward;
    if (!m.side) drag += 1.3;
    else if (fleeing) drag += 0.95 + 4 * (1 - forward);
  } else {
    m.arch = m.curl = 0;
    const drive = 0.7 * m.effort + 0.3 * m.body[9].kick;
    m.beat += dt * (1 + (m.tempo - 1) * clamp(Math.max(m.effort, m.body[9].kick)));
    const sweep = Math.abs(Math.cos(m.beat - 6.5 * 51 / koiCols));
    push = drive * (0.4 + 0.6 * sweep);
  }
  const thrust = (i ? 53 : 75) * push;
  const acceleration = thrust - m.speed * drag;
  const brake = m.brake ?? 0;
  m.brake = brake + (clamp((-acceleration - 10) / 24) - brake) * (1 - Math.exp(-dt * 7));
  m.speed += acceleration * dt;
}

// Move only along the heading. The banks and the other fish can
// change the heading or the speed, never translate the body sideways.
function followHead(m, size, dt) {
  const head = m.body[0];
  const dx = Math.cos(m.bearing), dy = Math.sin(m.bearing);
  // A turn towards the edge can slow the fish but never push it back.
  const ahead = bankDistance(head.x + 25 * dx, head.y + 25 * dy);
  const travel = m.speed * dt * clamp((ahead - 34) / 29);
  // During a startle, carry the existing stroke along with the fish.
  // No forward movement means no oscillation, even against a bank.
  if (m.recovery > 0) m.beat += travel / 52;
  head.x += dx * travel;
  head.y += dy * travel;
  const facing = m.bearing + Math.PI;
  const length = joint * koiPitch * size;
  // At rest a bend should take time to unwind. Otherwise a tiny
  // correction at the head swings the whole tail around like a lever.
  const drift = clamp((m.speed + 6) / 40);
  for (let j = 1; j < m.body.length; j++) {
    const a = m.body[j - 1], b = m.body[j];
    const back = Math.atan2(b.y - a.y, b.x - a.x);
    // Allow a little yaw at the gills; the shoulders resist bending.
    if (j === 1) {
      const neck = facing + limit(turn(back - facing), 0.25);
      head.angle += m.yaw * dt + turn(neck - head.angle) * (1 - Math.exp(-dt * 5));
    }
    // Flex most in the narrow part before the tail. Let a bend
    // unwind gradually rather than snapping straight after a turn.
    const bend = length / (j < 5 ? 290 : j <= 11 ? 139 : 310);
    const target = a.angle + limit(turn(back - a.angle), bend);
    const room = clamp((bankDistance(b.x, b.y) - 54) / 62);
    const relax = turn(a.angle - back) * 2 * drift;
    const pull = j < 4 ? 4 : 1.55 * room * drift;
    const angle = back + limit(turn(target - back) + relax * dt, dt * pull);
    b.angle += limit(turn(angle - b.angle), dt * 2.5);
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const step = dist + limit(length - dist, 165 * dt);
    b.x = a.x + step * Math.cos(angle);
    b.y = a.y + step * Math.sin(angle);
  }
}

// Only a new pair needs the swim through the lettering.
export function swim(field, visit) {
  const hero = field.closest(".hero");
  const reading = matchMedia("(min-width: 1200px)");
  let tank = hero && !visit.emerged ? aquarium(hero) : null;
  const pair = exits.map((_, i) => {
    const size = i ? 1 : 0.86;
    const pitch = i ? 1.9 : 1.64;
    return {
      shift: 0, size, strokes: [],
      path: tank && upstream(i, visit),
      slices: tank && fry(tank.school, i),
      nose: 0, pitch, exitRatio: pitch * exitGrow / (koiPitch * size),
      phase: 2 * Math.PI * ((visit.seed * (i ? 7 : 3)) % 1),
      duration: i ? 2.16 + 0.24 * visit.seed : 2.02 - 0.24 * visit.seed,
    };
  });
  let last, lastWidth, lastHeight, open = 0;
  let lineHeight;
  function measure() {
    lineHeight = hero.querySelector(".accent").getBoundingClientRect().height;
  }
  if (hero) {
    measure();
    window.addEventListener("resize", measure, { passive: true });
  }

  field.koiFrame = ({ time, width, height, mark, wake, current }) => {
    const type = hero ? lineHeight / 88 : 1;
    // On Home reserve the same space as half the reading column and
    // its 48px margin. Beside a post the grid is already that narrow.
    const water = width - (hero ? 408 * Math.max(1, type) : 0);
    const fit = !hero || reading.matches ? water / 370 : width / 720;
    const size = Math.min(type, fit, height / 900);
    const xRoom = Math.max(0, (water / size - 370) / 2);
    const yRoom = Math.min(xRoom, Math.max(0, height / size / 2 - 450));
    const scale = size * fitWater(visit, xRoom, yRoom);
    const left = (176 + xRoom) * size - 176 * scale;
    const center = height / 2;
    const dt = width === lastWidth && height === lastHeight ? time - last : 0;
    last = time;
    lastWidth = width;
    lastHeight = height;
    const elapsed = dt * (hero ? 1 : 0.35);
    visit.time += elapsed;
    const t = visit.time;
    if (tank) {
      for (const [i, track] of pair.entries()) {
        track.entry = Math.max(1, (width - left - (i ? 342 : 316) * type) / scale - 182);
        track.dip = i ? -38 - 44 * type / scale : 130 - 132 * type / scale;
        track.exitRatio = Math.min(1, track.pitch * exitGrow * type / (koiPitch * track.size * scale));
        track.shift = (i ? tank.shift(378, 406) : tank.shift(404, 318)) * type / scale;
        enter(track, i, t, tank);
      }
    } else if (!visit.swimmers) {
      // A tab opened before the switch to free swimming has no saved pose.
      visit.swimmers = pair.map((track, i) => release({
        ...track, entry: 1, travel: Math.ceil((koiCols + joint) * koiPitch + bloomDistance),
        dip: 0, beat: track.phase, speed: 80, tempo: 5,
      }, i));
    }
    const swimmers = visit.swimmers;
    if (swimmers && dt > 0) {
      for (const i of swimmers.keys()) feel(swimmers, i, pair[i].size, current, center, scale, dt, left);
      // Short steps keep the steering and the spine stable on slow frames.
      const steps = Math.ceil(dt * 60);
      for (let n = 0; n < steps; n++) {
        for (const [i, m] of swimmers.entries()) {
          // Startle at full speed even beside a post, then ease back
          // into the slower reading pace.
          const step = (elapsed + (dt - elapsed) * ease(clamp(m.escape / 0.3))) / steps;
          const clear = steer(m, swimmers[1 - i], step, xRoom);
          paddle(m, i, clear, step);
          followHead(m, pair[i].size, step);
        }
      }
    }
    if (hero) {
      const hovered = !tank && !!hero.querySelector(".accent:hover");
      hero.classList.toggle("swimming", hovered);
      open = clamp(open + dt * (hovered ? 1 : -1) / 0.36);
    }
    const flex = ease(open);
    const opacity = hero ? 0.76 + 0.24 * clamp(5 - t) : 0.5;
    let depth;
    function plot(x, y, id, red, alpha, bonus, sheen, transmission) {
      // Keep the red markings visible. Depth must not change which
      // character wins a cell, even on the fainter reading pages.
      const contrast = 1 - depth * (red ? 0.26 : 0.42) * (hero ? 1 : 0.6);
      mark(left + x * scale, center + (y - 450) * scale, id, red, alpha * opacity * contrast,
        alpha + bonus, sheen, transmission);
    }

    function trail(track, row, x, y, bow) {
      // A redraw without a swim step can put the whole fish on a new
      // grid. Start a fresh stroke there instead of stirring across it.
      if (tank || dt <= 0) {
        track.strokes[row] = null;
        return;
      }
      const point = { x: left + x * scale, y: center + (y - 450) * scale };
      const from = track.strokes[row];
      track.strokes[row] = point;
      if (from) wake(from, point, bow, 1 - 0.78 * depth);
    }

    for (const [i, track] of pair.entries()) {
      depth = ease(swimmers?.[i].depth ?? 0);
      fish(plot, i, track, swimmers?.[i], flex, trail);
    }
    // Let both noses round the bend and the last scales grow to full
    // size before handing the same pose to the free swim.
    if (tank && !tank.school.childElementCount && pair.every((track) =>
      track.travel > Math.max(
        track.entry + 312 + 0.5 * (1 - track.exitRatio) * bloomDistance,
        (koiCols + joint) * koiPitch * track.size + bloomDistance,
      ))) {
      visit.emerged = true;
      visit.swimmers = pair.map(release);
      tank.remove();
      for (const track of pair) track.slices = track.path = null;
      tank = null;
    }
    return flex;
  };

  return () => {
    hero?.classList.remove("swimming");
    window.removeEventListener("resize", measure);
    tank?.remove();
    delete field.koiFrame;
  };
}
