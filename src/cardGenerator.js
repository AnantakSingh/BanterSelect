/**
 * Procedural Playing Card & Emblem Particle Target Generator
 *
 * Generates crisp playing card silhouettes (border, top-left & bottom-right
 * rank + suit indices, authentic standard pip layouts for A–10, and royal
 * emblems for J/Q/K) as well as bold rank+suit emblems (matching RevealFaceCard
 * in the original Unity APK).
 *
 * Extracts 3D target positions and classifies border vs interior particles
 * using 4-neighbor edge detection so glowing outlines shine brightest.
 */

const SUIT_SYMBOLS = {
  H: '\u2665',
  D: '\u2666',
  S: '\u2660',
  C: '\u2663',
};

// Authentic standard playing card pip coordinates in normalized card-interior space
// x in [-1, 1], y in [-1, 1] (top = -1, bottom = +1), flip = upside-down pip
const PIP_LAYOUTS = {
  A: [[0, 0, false]],
  '2': [
    [0, -0.72, false],
    [0, 0.72, true],
  ],
  '3': [
    [0, -0.74, false],
    [0, 0, false],
    [0, 0.74, true],
  ],
  '4': [
    [-0.46, -0.72, false],
    [0.46, -0.72, false],
    [-0.46, 0.72, true],
    [0.46, 0.72, true],
  ],
  '5': [
    [-0.46, -0.72, false],
    [0.46, -0.72, false],
    [0, 0, false],
    [-0.46, 0.72, true],
    [0.46, 0.72, true],
  ],
  '6': [
    [-0.46, -0.74, false],
    [0.46, -0.74, false],
    [-0.46, 0, false],
    [0.46, 0, false],
    [-0.46, 0.74, true],
    [0.46, 0.74, true],
  ],
  '7': [
    [-0.46, -0.74, false],
    [0.46, -0.74, false],
    [0, -0.37, false],
    [-0.46, 0, false],
    [0.46, 0, false],
    [-0.46, 0.74, true],
    [0.46, 0.74, true],
  ],
  '8': [
    [-0.46, -0.74, false],
    [0.46, -0.74, false],
    [0, -0.37, false],
    [-0.46, 0, false],
    [0.46, 0, false],
    [0, 0.37, true],
    [-0.46, 0.74, true],
    [0.46, 0.74, true],
  ],
  '9': [
    [-0.48, -0.78, false],
    [0.48, -0.78, false],
    [-0.48, -0.26, false],
    [0.48, -0.26, false],
    [0, 0, false],
    [-0.48, 0.26, true],
    [0.48, 0.26, true],
    [-0.48, 0.78, true],
    [0.48, 0.78, true],
  ],
  '10': [
    [-0.48, -0.78, false],
    [0.48, -0.78, false],
    [0, -0.52, false],
    [-0.48, -0.26, false],
    [0.48, -0.26, false],
    [-0.48, 0.26, true],
    [0.48, 0.26, true],
    [0, 0.52, true],
    [-0.48, 0.78, true],
    [0.48, 0.78, true],
  ],
};

/**
 * Draw crisp geometric suit icon centered at (cx, cy) with radius r.
 * Using vector Bezier paths instead of Unicode fonts guarantees identical,
 * razor-sharp suit silhouettes on iOS Safari, Android Chrome, and Windows.
 */
function drawSuitPath(ctx, suit, cx, cy, r, flip = false) {
  ctx.save();
  ctx.translate(cx, cy);
  if (flip) ctx.rotate(Math.PI);

  ctx.beginPath();
  if (suit === 'H') {
    // Classic Heart
    ctx.moveTo(0, r * 0.92);
    ctx.bezierCurveTo(-r * 1.15, r * 0.2, -r * 1.12, -r * 0.78, -r * 0.48, -r * 0.85);
    ctx.bezierCurveTo(-r * 0.14, -r * 0.88, 0, -r * 0.54, 0, -r * 0.34);
    ctx.bezierCurveTo(0, -r * 0.54, r * 0.14, -r * 0.88, r * 0.48, -r * 0.85);
    ctx.bezierCurveTo(r * 1.12, -r * 0.78, r * 1.15, r * 0.2, 0, r * 0.92);
    ctx.closePath();
    ctx.fill();
  } else if (suit === 'D') {
    // Classic slightly concave Diamond
    ctx.moveTo(0, -r * 1.0);
    ctx.quadraticCurveTo(r * 0.26, -r * 0.34, r * 0.82, 0);
    ctx.quadraticCurveTo(r * 0.26, r * 0.34, 0, r * 1.0);
    ctx.quadraticCurveTo(-r * 0.26, r * 0.34, -r * 0.82, 0);
    ctx.quadraticCurveTo(-r * 0.26, -r * 0.34, 0, -r * 1.0);
    ctx.closePath();
    ctx.fill();
  } else if (suit === 'S') {
    // Classic Spade leaf + stem
    ctx.moveTo(0, -r * 1.0);
    ctx.bezierCurveTo(r * 0.98, -r * 0.2, r * 1.06, r * 0.52, r * 0.44, r * 0.58);
    ctx.bezierCurveTo(r * 0.18, r * 0.6, r * 0.08, r * 0.42, 0, r * 0.26);
    ctx.bezierCurveTo(-r * 0.08, r * 0.42, -r * 0.18, r * 0.6, -r * 0.44, r * 0.58);
    ctx.bezierCurveTo(-r * 1.06, r * 0.52, -r * 0.98, -r * 0.2, 0, -r * 1.0);
    ctx.closePath();
    ctx.fill();

    // Stem base
    ctx.beginPath();
    ctx.moveTo(-r * 0.1, r * 0.24);
    ctx.quadraticCurveTo(-r * 0.14, r * 0.72, -r * 0.42, r * 0.96);
    ctx.lineTo(r * 0.42, r * 0.96);
    ctx.quadraticCurveTo(r * 0.14, r * 0.72, r * 0.1, r * 0.24);
    ctx.closePath();
    ctx.fill();
  } else if (suit === 'C') {
    // Classic 3-lobe Club + stem
    const lobeR = r * 0.44;
    ctx.arc(0, -r * 0.44, lobeR, 0, Math.PI * 2);
    ctx.moveTo(-r * 0.44 + lobeR, r * 0.1);
    ctx.arc(-r * 0.46, r * 0.1, lobeR, 0, Math.PI * 2);
    ctx.moveTo(r * 0.46 + lobeR, r * 0.1);
    ctx.arc(r * 0.46, r * 0.1, lobeR, 0, Math.PI * 2);
    ctx.fill();

    // Center fill + stem
    ctx.beginPath();
    ctx.arc(0, -r * 0.02, r * 0.24, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(-r * 0.11, r * 0.12);
    ctx.quadraticCurveTo(-r * 0.14, r * 0.68, -r * 0.42, r * 0.96);
    ctx.lineTo(r * 0.42, r * 0.96);
    ctx.quadraticCurveTo(r * 0.14, r * 0.68, r * 0.11, r * 0.12);
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();
}

function drawRoundedRectPath(ctx, x, y, w, h, radius) {
  const r = Math.min(radius, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawCrown(ctx, cx, cy, w, h) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  ctx.moveTo(-w * 0.46, h * 0.36);
  ctx.lineTo(-w * 0.5, -h * 0.26);
  ctx.lineTo(-w * 0.2, h * 0.05);
  ctx.lineTo(0, -h * 0.45);
  ctx.lineTo(w * 0.2, h * 0.05);
  ctx.lineTo(w * 0.5, -h * 0.26);
  ctx.lineTo(w * 0.46, h * 0.36);
  ctx.closePath();
  ctx.fill();

  // Base band
  ctx.fillRect(-w * 0.46, h * 0.43, w * 0.92, h * 0.14);
  ctx.restore();
}

function drawRankText(ctx, rank, cx, cy, fontSize) {
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${fontSize}px "Georgia", "Times New Roman", serif`;
  if (rank === '10') {
    // Tighten 10 slightly so it fits cleanly inside card corner margins
    ctx.scale(0.8, 1);
    ctx.fillText('10', cx / 0.8, cy);
  } else {
    ctx.fillText(rank, cx, cy);
  }
  ctx.restore();
}

/**
 * Render a full playing card mask (white ink on black background) onto an offscreen canvas.
 */
function renderFullCardCanvas(value, suit) {
  const W = 520;
  const H = 740;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#ffffff';

  // 1. Crisp outer playing card rounded border
  const pad = 22;
  drawRoundedRectPath(ctx, pad, pad, W - pad * 2, H - pad * 2, 34);
  ctx.lineWidth = 8;
  ctx.stroke();

  // 2. Top-left & bottom-right corner rank + mini suit
  const cornerX = 68;
  const cornerRankY = 82;
  const cornerSuitY = 140;

  drawRankText(ctx, value, cornerX, cornerRankY, 64);
  drawSuitPath(ctx, suit, cornerX, cornerSuitY, 22, false);

  // Inverted bottom-right corner
  ctx.save();
  ctx.translate(W, H);
  ctx.rotate(Math.PI);
  drawRankText(ctx, value, cornerX, cornerRankY, 64);
  drawSuitPath(ctx, suit, cornerX, cornerSuitY, 22, false);
  ctx.restore();

  // 3. Center interior: pips for A–10, royal court frame for J/Q/K
  const innerCenterX = W / 2;
  const innerCenterY = H / 2;
  const innerHalfW = 148;
  const innerHalfH = 248;

  if (PIP_LAYOUTS[value]) {
    const pips = PIP_LAYOUTS[value];
    let pipRadius = 44;
    if (value === 'A') pipRadius = 112;
    else if (value === '2' || value === '3') pipRadius = 52;
    else if (value === '4' || value === '5' || value === '6') pipRadius = 47;
    else if (value === '7' || value === '8') pipRadius = 44;
    else pipRadius = 40;

    for (const [nx, ny, flip] of pips) {
      const px = innerCenterX + nx * innerHalfW;
      const py = innerCenterY + ny * innerHalfH;
      drawSuitPath(ctx, suit, px, py, pipRadius, flip);
    }

    // Extra ornate ring on Ace of Spades / Aces for extra visual wow
    if (value === 'A') {
      ctx.beginPath();
      ctx.arc(innerCenterX, innerCenterY, 152, 0, Math.PI * 2);
      ctx.lineWidth = 4;
      ctx.stroke();
    }
  } else {
    // Court cards (J, Q, K): inner royal frame + crown + large bold monogram + twin suits
    const fx = 118;
    const fy = 116;
    const fw = W - fx * 2;
    const fh = H - fy * 2;
    drawRoundedRectPath(ctx, fx, fy, fw, fh, 16);
    ctx.lineWidth = 5;
    ctx.stroke();

    // Crown above rank
    drawCrown(ctx, innerCenterX, innerCenterY - 142, 118, 66);

    // Bold court monogram in center
    drawRankText(ctx, value, innerCenterX, innerCenterY - 6, 176);

    // Twin flanking suits + center suit below monogram
    drawSuitPath(ctx, suit, innerCenterX - 78, innerCenterY + 146, 30, false);
    drawSuitPath(ctx, suit, innerCenterX + 78, innerCenterY + 146, 30, false);
    drawSuitPath(ctx, suit, innerCenterX, innerCenterY + 142, 42, false);
  }

  return canvas;
}

/**
 * Render Bold Emblem mode (giant rank on top + giant suit below),
 * matching RevealFaceCard() from the original Test5.apk!
 */
function renderEmblemCanvas(value, suit) {
  const W = 520;
  const H = 740;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#ffffff';

  drawRankText(ctx, value, W / 2, H * 0.30, 260);
  drawSuitPath(ctx, suit, W / 2, H * 0.69, 138, false);

  return canvas;
}

/**
 * Sample glowing particle target points from a rendered mask canvas.
 * Detects border vs interior pixels so border particles get brighter rim glow
 * and interior particles can perform edge migration during reveal.
 */
export function generateCardTargets(value, suit, mode = 'full', boxHalfSize = { x: 2.0, y: 3.5 }, maxParticles = 16000) {
  const normalizedVal = value === '0' ? '10' : String(value).toUpperCase();
  const normalizedSuit = String(suit).toUpperCase();

  const canvas = mode === 'emblem'
    ? renderEmblemCanvas(normalizedVal, normalizedSuit)
    : renderFullCardCanvas(normalizedVal, normalizedSuit);

  const W = canvas.width;
  const H = canvas.height;
  const img = canvas.getContext('2d').getImageData(0, 0, W, H).data;

  const isInk = (x, y) => {
    if (x < 0 || x >= W || y < 0 || y >= H) return false;
    return img[(y * W + x) * 4] > 110;
  };

  // First pass: collect border and interior pixels at fine stride (2px)
  const borderPts = [];
  const interiorPts = [];
  const stride = 2;
  const edgeStep = 3;

  for (let y = 0; y < H; y += stride) {
    for (let x = 0; x < W; x += stride) {
      if (!isInk(x, y)) continue;
      const border =
        !isInk(x - edgeStep, y) ||
        !isInk(x + edgeStep, y) ||
        !isInk(x, y - edgeStep) ||
        !isInk(x, y + edgeStep);

      if (border) borderPts.push(x, y);
      else interiorPts.push(x, y);
    }
  }

  // Fit card neatly inside viewport box (card width ~ 1.72 * boxHalfSize.x, clamped by height)
  const aspect = H / W;
  let cardW = boxHalfSize.x * 1.72;
  let cardH = cardW * aspect;
  const maxCardH = boxHalfSize.y * 1.76;
  if (cardH > maxCardH) {
    cardH = maxCardH;
    cardW = cardH / aspect;
  }

  // Prioritize border particles (so edges/numbers/pips are always razor sharp),
  // then fill remaining budget with interior particles.
  const numBorderAvail = borderPts.length / 2;
  const numInteriorAvail = interiorPts.length / 2;

  const borderBudget = Math.min(numBorderAvail, Math.floor(maxParticles * 0.48));
  const interiorBudget = Math.min(numInteriorAvail, maxParticles - borderBudget);
  const totalTargets = borderBudget + interiorBudget;

  const positions = new Float32Array(totalTargets * 3);
  const isBorder = new Uint8Array(totalTargets);

  let outIdx = 0;
  const pushPoint = (px, py, borderFlag) => {
    const nx = px / W - 0.5;
    const ny = 0.5 - py / H; // Canvas Y-down -> Three.js Y-up
    const jx = (Math.random() - 0.5) * 0.018;
    const jy = (Math.random() - 0.5) * 0.018;
    const jz = (Math.random() - 0.5) * 0.04;
    positions[outIdx * 3] = nx * cardW + jx;
    positions[outIdx * 3 + 1] = ny * cardH + jy;
    positions[outIdx * 3 + 2] = jz;
    isBorder[outIdx] = borderFlag ? 1 : 0;
    outIdx++;
  };

  // Subsample evenly across borderPts
  if (numBorderAvail > 0 && borderBudget > 0) {
    const step = numBorderAvail / borderBudget;
    for (let i = 0; i < borderBudget; i++) {
      const src = Math.min(numBorderAvail - 1, Math.floor(i * step)) * 2;
      pushPoint(borderPts[src], borderPts[src + 1], true);
    }
  }

  // Subsample evenly across interiorPts
  if (numInteriorAvail > 0 && interiorBudget > 0) {
    const step = numInteriorAvail / interiorBudget;
    for (let i = 0; i < interiorBudget; i++) {
      const src = Math.min(numInteriorAvail - 1, Math.floor(i * step)) * 2;
      pushPoint(interiorPts[src], interiorPts[src + 1], false);
    }
  }

  // Fisher-Yates shuffle paired (positions + isBorder) so particles stream organically
  for (let i = totalTargets - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const i3 = i * 3;
    const j3 = j * 3;
    const tx = positions[i3];
    const ty = positions[i3 + 1];
    const tz = positions[i3 + 2];
    positions[i3] = positions[j3];
    positions[i3 + 1] = positions[j3 + 1];
    positions[i3 + 2] = positions[j3 + 2];
    positions[j3] = tx;
    positions[j3 + 1] = ty;
    positions[j3 + 2] = tz;

    const tb = isBorder[i];
    isBorder[i] = isBorder[j];
    isBorder[j] = tb;
  }

  return {
    count: totalTargets,
    positions,
    isBorder,
    value: normalizedVal,
    suit: normalizedSuit,
    suitSymbol: SUIT_SYMBOLS[normalizedSuit] || normalizedSuit,
  };
}

export function formatCardLabel(value, suit) {
  const v = value === '0' ? '10' : value;
  const s = SUIT_SYMBOLS[suit] || suit;
  return `${v}${s}`;
}
