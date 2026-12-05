import * as THREE from 'three';
import { generateCardTargets } from './cardGenerator.js';

// Precomputed 2048-entry sin/cos lookup table (~7x faster than Math.sin/cos in tight loops)
const LUT_SIZE = 2048;
const LUT_MASK = LUT_SIZE - 1;
const LUT_SCALE = LUT_SIZE / (Math.PI * 2);
const SIN_LUT = new Float32Array(LUT_SIZE);
for (let i = 0; i < LUT_SIZE; i++) {
  SIN_LUT[i] = Math.sin((i / LUT_SIZE) * Math.PI * 2);
}
function fastSin(x) {
  return SIN_LUT[((x * LUT_SCALE) | 0) & LUT_MASK];
}
function fastCos(x) {
  return SIN_LUT[(((x * LUT_SCALE) | 0) + 512) & LUT_MASK];
}

// ---- GPU-Offloaded Alien Bioluminescent Particle Shaders ----
// All idle iridescence, locked aurora shift, breathing, plasma ignition & card twinkle run on GPU!
const PARTICLE_VERT = /* glsl */ `
  attribute float aBaseSize;
  attribute float aRandT;
  attribute float aPhase;
  attribute float aSpeed;
  attribute float aRole; // 0 = hidden, 1 = card interior, 2 = card border, 3 = ambient stardust

  varying vec4 vColor;
  varying float vHot;

  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uPointScale;
  uniform float uPaletteBlend;
  uniform float uRevealMix;
  uniform float uRevealSettle;
  uniform float uRevealTimer;
  uniform float uIsRedSuit;
  uniform float uPassScale; // 1.0 crisp pass, 0.72 trail pass

  vec3 evalIdle(float t, float energy, float phase) {
    float shift = 0.5 + 0.5 * sin(uTime * 0.65 + phase * 6.2831);
    float k = clamp(t * 0.76 + shift * 0.24, 0.0, 1.0);

    // Idle: Light Blue & Purple alien bioluminescence
    vec3 cLightBlue = vec3(0.24, 0.76, 1.00);
    vec3 cMidBlue   = vec3(0.14, 0.44, 0.96);
    vec3 cPurple    = vec3(0.56, 0.20, 0.98);
    vec3 cCrest     = vec3(0.64, 0.90, 1.00);

    vec3 base = k < 0.48
      ? mix(cLightBlue, cMidBlue, k / 0.48)
      : mix(cMidBlue, cPurple, (k - 0.48) / 0.52);

    float e = clamp(energy * 0.85, 0.0, 1.0);
    return mix(base, cCrest, e * 0.65);
  }

  vec3 evalLocked(float t, float phase) {
    // Locked tell: shifts subtly from Light Blue & Purple -> Dark Blue & Magenta
    float pulse = 0.86 + 0.14 * sin(uTime * 2.8 + phase * 3.1415);
    vec3 cDarkBlue = vec3(0.03, 0.10, 0.46);
    vec3 cMagenta  = vec3(0.94, 0.06, 0.62);
    return mix(cDarkBlue, cMagenta, t) * pulse;
  }

  vec3 evalReveal(float t, float isBorder) {
    if (uIsRedSuit > 0.5) {
      return isBorder > 0.5
        ? mix(vec3(1.0, 0.60, 0.05), vec3(1.0, 0.95, 0.78), t)
        : mix(vec3(0.96, 0.07, 0.18), vec3(1.0, 0.60, 0.05), t);
    } else {
      return isBorder > 0.5
        ? mix(vec3(0.08, 0.38, 0.95), vec3(0.78, 0.95, 1.0), t)
        : mix(vec3(0.03, 0.09, 0.28), vec3(0.08, 0.38, 0.95), t);
    }
  }

  void main() {
    float wave = 0.5 + 0.5 * sin(position.x * 0.9 - position.y * 0.7 + uTime * 2.1 + aPhase * 6.2831);
    float speedEnergy = clamp((aSpeed - 1.4) / 5.2, 0.0, 1.0);
    float fluidEnergy = clamp(speedEnergy * 0.82 + wave * 0.22, 0.0, 1.0);

    vec3 fluidCol = mix(
      evalIdle(aRandT, fluidEnergy, aPhase),
      evalLocked(aRandT, aPhase),
      uPaletteBlend
    );
    float fluidSize = aBaseSize * (0.92 + 0.24 * wave) * (1.0 + fluidEnergy * 0.35);
    float fluidAlpha = 0.86;

    // Reveal appearance
    float isBorder = step(1.5, aRole) * step(aRole, 2.5);
    float isCard = step(0.5, aRole) * step(aRole, 2.5);
    float isAmbient = step(2.5, aRole);

    vec3 cardCol = evalReveal(aRandT, isBorder);
    // Shimmering starlight twinkle on settled card particles
    if (uRevealTimer > 2.0 && fract(aPhase * 5.0) < 0.22) {
      cardCol *= (0.72 + 0.28 * sin(uTime * 16.0 + aRandT * 90.0));
    }
    // White-hot plasma streak while particles fly rapidly into formation
    float streakFlash = clamp((aSpeed - 4.0) / 8.0, 0.0, 1.0) * isCard;
    cardCol = mix(cardCol, vec3(1.0), streakFlash);

    vec3 revCol = isAmbient > 0.5 ? vec3(0.07, 0.24, 0.42) : cardCol;
    float revAlpha = isCard > 0.5
      ? mix(0.86, 1.0, isBorder)
      : (isAmbient > 0.5 ? 0.26 : 0.0);

    float cardBase = min(aBaseSize, 0.044);
    float revSize = isCard > 0.5
      ? cardBase * mix(0.95, 1.44, isBorder) * (1.0 - clamp(aSpeed / 14.0, 0.0, 1.0) * 0.3)
      : (isAmbient > 0.5 ? 0.026 : 0.0);

    vec3 finalCol = mix(fluidCol, revCol, uRevealMix);
    float finalAlpha = mix(fluidAlpha, revAlpha, uRevealMix);
    float finalSize = mix(fluidSize, revSize, uRevealMix);

    vColor = vec4(finalCol, finalAlpha);
    vHot = mix(fluidEnergy, clamp(isBorder * 0.45 + streakFlash, 0.0, 1.0), uRevealMix);

    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    float dist = max(0.6, -mvPosition.z);
    float maxPt = mix(24.0, 16.0, uRevealMix) * uPixelRatio;
    gl_PointSize = clamp(finalSize * uPointScale * uPixelRatio * uPassScale / dist, 1.2, maxPt);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const PARTICLE_FRAG = /* glsl */ `
  precision mediump float;
  varying vec4 vColor;
  varying float vHot;

  void main() {
    if (vColor.a < 0.01) discard;
    vec2 uv = gl_PointCoord - vec2(0.5);
    float r2 = dot(uv, uv);
    if (r2 > 0.25) discard;

    // Fast polynomial radial falloff (no sqrt/pow per pixel!)
    float d2 = r2 * 4.0; // 0 at center -> 1 at edge
    float inv = 1.0 - d2;
    float core = inv * inv * inv * inv;
    float halo = inv * inv * 0.52;
    float intensity = min(1.15, core + halo);

    vec3 col = mix(vColor.rgb, vColor.rgb * 1.2 + vec3(0.16, 0.22, 0.24), core * (0.35 + vHot * 0.4));
    gl_FragColor = vec4(col * intensity, vColor.a * intensity);
  }
`;

// ---- Half-Res Ping-Pong Trail Decay Shader (1 texture tap + liquid advection!) ----
const QUAD_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const TRAIL_DECAY_FRAG = /* glsl */ `
  precision mediump float;
  varying vec2 vUv;
  uniform sampler2D uPrevTrail;
  uniform vec2 uTexel;
  uniform float uDecay;
  uniform float uTime;
  uniform vec2 uFlowDrift;
  uniform float uRevealAmount;

  void main() {
    float flowAmt = 1.0 - uRevealAmount;
    vec2 swirl = vec2(
      sin(vUv.y * 8.0 + uTime * 1.05),
      cos(vUv.x * 8.0 - uTime * 0.85)
    ) * uTexel * 0.9 * flowAmt;

    vec2 uv = clamp(vUv - uFlowDrift * uTexel * 0.55 * flowAmt + swirl, vec2(0.002), vec2(0.998));
    vec3 prev = texture2D(uPrevTrail, uv).rgb;

    // Subtle cool alien iridescence shift as trails dissolve
    vec3 tint = mix(vec3(0.94, 0.99, 1.04), vec3(1.0), uRevealAmount);
    gl_FragColor = vec4(prev * uDecay * tint, 1.0);
  }
`;

// ---- Lean Screen Backdrop + Trail Bloom Shader (Only 1 Pass before crisp additive particles!) ----
const BACKDROP_FRAG = /* glsl */ `
  precision mediump float;
  varying vec2 vUv;
  uniform sampler2D uTrailTex;
  uniform float uTime;
  uniform vec2 uGravity2D;
  uniform float uPaletteBlend;
  uniform float uRevealAmount;
  uniform float uIsRedSuit;

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    vec2 focus = uGravity2D * 0.35;
    float radial = exp(-dot(p - focus, p - focus) * 1.45);
    float wave = 0.5 + 0.5 * sin(p.x * 3.1 + uTime * 0.55) * cos(p.y * 2.7 - uTime * 0.42);

    vec3 idleBg = mix(vec3(0.008, 0.014, 0.044), vec3(0.024, 0.048, 0.105), wave * radial);
    vec3 lockBg = mix(vec3(0.012, 0.006, 0.034), vec3(0.062, 0.010, 0.064), wave * radial);
    vec3 revealBg = uIsRedSuit > 0.5
      ? vec3(0.028, 0.005, 0.007) * radial
      : vec3(0.005, 0.015, 0.038) * radial;

    vec3 bg = mix(mix(idleBg, lockBg, uPaletteBlend), revealBg, uRevealAmount);

    // Hardware bilinear upsample of half-res trail buffer provides free silky bloom!
    vec3 trail = texture2D(uTrailTex, vUv).rgb * mix(0.86, 0.36, uRevealAmount);

    vec3 col = bg + trail;
    // Soft filmic knee so trails stay richly saturated instead of washing out
    col = col / (vec3(1.0) + col * 0.52);

    float vig = clamp(1.0 - dot(p * 0.5, p * 0.5) * 0.28, 0.65, 1.0);
    gl_FragColor = vec4(col * vig, 1.0);
  }
`;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

export class FluidParticleEngine {
  constructor(container) {
    this.container = container;

    const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || window.innerWidth < 768;
    // Lean, mobile-first particle budget — plenty for crisp 10-pip cards, buttery 60 FPS everywhere
    this.count = isMobile ? 7200 : 9200;

    // Alien liquid physics parameters
    this.gravityMultiplier = 20.0;
    this.fluidDrag = 2.35;
    this.maxSpeed = 8.4;
    this.pressureStrength = 3.6;
    this.wallRepulsion = 22.0;
    this.wallMargin = 0.28;
    this.boxHalfSize = { x: 2.15, y: 3.55, z: 1.5 };

    // L1-cache-friendly voxel density grid (16 x 26 x 8 = 3,328 cells)
    this.gW = 16;
    this.gH = 26;
    this.gD = 8;
    this.density = new Float32Array(this.gW * this.gH * this.gD);
    this.voxelIndex = new Int32Array(this.count);
    this._updateGridMetrics();

    // State
    this.isSelected = false;
    this.showLockTell = true;
    this.enableCamTilt = true;
    this.isRevealing = false;
    this.revealTimer = 0;
    this.paletteBlend = 0;
    this.revealMix = 0;
    this.currentRevealSuit = 'H';
    this.targetCount = 0;

    // Gravity input & local cursor wake
    this.gravityInput = { x: 0, y: -0.92, z: 0 };
    this.pointerRipple = { x: 0, y: 0, vx: 0, vy: 0, strength: 0 };

    // Cap DPR at 1.5 so Retina phones & laptops stay silky 60 FPS with zero visual loss
    const cappedDpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      alpha: false,
      depth: false,
      stencil: false,
    });
    this.renderer.setPixelRatio(cappedDpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.autoClear = false;
    container.appendChild(this.renderer.domElement);

    // Particle Scene & Camera
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.1, 100);
    this.baseCamZ = 8.8;
    this.camera.position.set(0, 0, this.baseCamZ);
    this.camera.lookAt(0, 0, 0);

    // Lightweight half-resolution ping-pong trail targets (4x fewer pixels -> free silky bloom!)
    this.orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const quadGeo = new THREE.PlaneGeometry(2, 2);

    this._initTrailTargets();

    this.trailDecayMat = new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT,
      fragmentShader: TRAIL_DECAY_FRAG,
      uniforms: {
        uPrevTrail: { value: this.trailReadRT.texture },
        uTexel: { value: new THREE.Vector2(1 / this.trailReadRT.width, 1 / this.trailReadRT.height) },
        uDecay: { value: 0.875 },
        uTime: { value: 0 },
        uFlowDrift: { value: new THREE.Vector2(0, 0) },
        uRevealAmount: { value: 0 },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.trailDecayScene = new THREE.Scene();
    this.trailDecayScene.add(new THREE.Mesh(quadGeo, this.trailDecayMat));

    this.backdropMat = new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT,
      fragmentShader: BACKDROP_FRAG,
      uniforms: {
        uTrailTex: { value: this.trailReadRT.texture },
        uTime: { value: 0 },
        uGravity2D: { value: new THREE.Vector2(0, -0.5) },
        uPaletteBlend: { value: 0 },
        uRevealAmount: { value: 0 },
        uIsRedSuit: { value: 1 },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.backdropScene = new THREE.Scene();
    this.backdropScene.add(new THREE.Mesh(quadGeo, this.backdropMat));

    // Particle buffers (ONLY positions & speeds uploaded per frame; colors & sizes run on GPU!)
    this.positions = new Float32Array(this.count * 3);
    this.velocities = new Float32Array(this.count * 3);
    this.speeds = new Float32Array(this.count);
    this.baseSizes = new Float32Array(this.count);
    this.particleT = new Float32Array(this.count);
    this.particlePhase = new Float32Array(this.count);
    this.roles = new Float32Array(this.count);

    // Reveal target arrays
    this.targetOrig = new Float32Array(this.count * 3);
    this.nearestBorder = new Float32Array(this.count * 3);
    this.isBorder = new Uint8Array(this.count);
    this.migrationAmounts = new Float32Array(this.count);

    this._initParticles();
    this._buildPointsMesh();

    this._elapsed = 0;
    this._lastNow = performance.now();
    this._rafId = null;

    this._onResize = this._handleResize.bind(this);
    window.addEventListener('resize', this._onResize);
    this._handleResize();
  }

  _initTrailTargets() {
    const rtW = Math.max(2, Math.floor(window.innerWidth * 0.5));
    const rtH = Math.max(2, Math.floor(window.innerHeight * 0.5));
    const opts = {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: false,
      stencilBuffer: false,
    };
    this.trailReadRT = new THREE.WebGLRenderTarget(rtW, rtH, opts);
    this.trailWriteRT = new THREE.WebGLRenderTarget(rtW, rtH, opts);
    this._clearTrailBuffers();
  }

  _clearTrailBuffers() {
    this.renderer.setRenderTarget(this.trailReadRT);
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.clear();
    this.renderer.setRenderTarget(this.trailWriteRT);
    this.renderer.clear();
    this.renderer.setRenderTarget(null);
  }

  _updateGridMetrics() {
    this.cellW = (this.boxHalfSize.x * 2) / this.gW;
    this.cellH = (this.boxHalfSize.y * 2) / this.gH;
    this.cellD = (this.boxHalfSize.z * 2) / this.gD;
    this.invCellW = 1 / this.cellW;
    this.invCellH = 1 / this.cellH;
    this.invCellD = 1 / this.cellD;
  }

  _initParticles() {
    const { x: hx, y: hy, z: hz } = this.boxHalfSize;
    for (let i = 0; i < this.count; i++) {
      const i3 = i * 3;
      this.positions[i3] = (Math.random() * 2 - 1) * hx;
      this.positions[i3 + 1] = (Math.random() * 2 - 1) * hy;
      this.positions[i3 + 2] = (Math.random() * 2 - 1) * hz;
      this.velocities[i3] = 0;
      this.velocities[i3 + 1] = 0;
      this.velocities[i3 + 2] = 0;
      this.speeds[i] = 0;

      this.particleT[i] = Math.random();
      this.particlePhase[i] = Math.random();
      this.roles[i] = 0;

      // Multi-strata alien sizing (slightly fuller since count is lean & fast)
      const r = Math.random();
      if (r < 0.70) this.baseSizes[i] = 0.028 + Math.random() * 0.024;
      else if (r < 0.94) this.baseSizes[i] = 0.050 + Math.random() * 0.026;
      else this.baseSizes[i] = 0.080 + Math.random() * 0.036;
    }
  }

  _buildPointsMesh() {
    this.geometry = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.positions, 3);
    this.speedAttr = new THREE.BufferAttribute(this.speeds, 1);
    this.roleAttr = new THREE.BufferAttribute(this.roles, 1);

    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.speedAttr.setUsage(THREE.DynamicDrawUsage);

    this.geometry.setAttribute('position', this.posAttr);
    this.geometry.setAttribute('aSpeed', this.speedAttr);
    this.geometry.setAttribute('aRole', this.roleAttr);
    // Static GPU attributes — uploaded ONCE ever!
    this.geometry.setAttribute('aBaseSize', new THREE.BufferAttribute(this.baseSizes, 1));
    this.geometry.setAttribute('aRandT', new THREE.BufferAttribute(this.particleT, 1));
    this.geometry.setAttribute('aPhase', new THREE.BufferAttribute(this.particlePhase, 1));

    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.material = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: dpr },
        uPointScale: { value: 940.0 },
        uPaletteBlend: { value: 0 },
        uRevealMix: { value: 0 },
        uRevealSettle: { value: 0 },
        uRevealTimer: { value: 0 },
        uIsRedSuit: { value: 1 },
        uPassScale: { value: 1.0 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.scene.add(this.points);
  }

  _handleResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const aspect = w / Math.max(1, h);

    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h);

    // Half-resolution trail buffers (huge GPU savings on mobile + free soft bloom!)
    const rtW = Math.max(2, Math.floor(w * 0.5));
    const rtH = Math.max(2, Math.floor(h * 0.5));
    this.trailReadRT.setSize(rtW, rtH);
    this.trailWriteRT.setSize(rtW, rtH);
    this._clearTrailBuffers();

    this.trailDecayMat.uniforms.uTexel.value.set(1 / rtW, 1 / rtH);

    const visibleHeightAtZ0 = 2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * this.baseCamZ;
    const visibleWidthAtZ0 = visibleHeightAtZ0 * aspect;

    this.boxHalfSize.y = clamp(visibleHeightAtZ0 * 0.49, 3.2, 4.2);
    this.boxHalfSize.x = clamp(visibleWidthAtZ0 * 0.48, 2.0, 6.4);
    this.boxHalfSize.z = 1.5;
    this._updateGridMetrics();

    const scaleFactor = clamp(h / 840, 0.76, 1.25);
    this.material.uniforms.uPointScale.value = 940.0 * scaleFactor;
    this.material.uniforms.uPixelRatio.value = dpr;
  }

  setGravity(gx, gy, gz = 0) {
    this.gravityInput.x = gx;
    this.gravityInput.y = gy;
    this.gravityInput.z = gz;
  }

  setPointerWake(nx, ny, vx, vy) {
    this.pointerRipple.x = nx * this.boxHalfSize.x;
    this.pointerRipple.y = ny * this.boxHalfSize.y;
    this.pointerRipple.vx = clamp(vx, -12, 12);
    this.pointerRipple.vy = clamp(vy, -12, 12);
    this.pointerRipple.strength = 1.0;
  }

  setSelected(selected) {
    this.isSelected = selected;
  }

  setLockTellEnabled(enabled) {
    this.showLockTell = enabled;
  }

  setCameraTiltEnabled(enabled) {
    this.enableCamTilt = enabled;
  }

  triggerScatterBurst(strength = 12.0) {
    if (this.isRevealing) return;
    const N = this.count;
    const pos = this.positions;
    const vel = this.velocities;
    const spd = this.speeds;
    for (let i = 0; i < N; i++) {
      const i3 = i * 3;
      const px = pos[i3];
      const py = pos[i3 + 1];
      const pz = pos[i3 + 2];
      const invLen = 1 / (Math.hypot(px, py, pz) + 0.001);
      const k = (0.45 + Math.random() * 0.85) * strength;
      vel[i3] += (px * invLen) * k - (py * invLen) * k * 0.45;
      vel[i3 + 1] += (py * invLen) * k + (px * invLen) * k * 0.45;
      vel[i3 + 2] += (pz * invLen) * k * 0.4;
      spd[i] = 8.0;
    }
  }

  revealCard(value, suit, mode = 'full') {
    const cardBox = {
      x: Math.min(this.boxHalfSize.x, 2.55),
      y: this.boxHalfSize.y,
    };
    // Allocate ~88% of particles to the card, ~600 to faint ambient alien stardust
    const maxTargets = Math.floor(this.count * 0.88);
    const data = generateCardTargets(value, suit, mode, cardBox, maxTargets);

    this.isRevealing = true;
    this.revealTimer = 0;
    this.currentRevealSuit = data.suit;
    this.targetCount = data.count;
    this.isBorder.fill(0);

    const borderIndices = [];
    const ambientCap = Math.min(this.count, data.count + 650);

    for (let i = 0; i < this.count; i++) {
      const i3 = i * 3;
      if (i < data.count) {
        this.targetOrig[i3] = data.positions[i3];
        this.targetOrig[i3 + 1] = data.positions[i3 + 1];
        this.targetOrig[i3 + 2] = data.positions[i3 + 2];

        const border = data.isBorder[i] === 1;
        this.isBorder[i] = border ? 1 : 0;
        this.roles[i] = border ? 2 : 1;
        if (border) borderIndices.push(i);

        this.migrationAmounts[i] = Math.random() < 0.72
          ? 0.6 + Math.random() * 0.4
          : Math.random() * 0.2;
      } else if (i < ambientCap) {
        this.roles[i] = 3; // ambient stardust
      } else {
        this.roles[i] = 0; // faded out
      }
    }

    this.roleAttr.needsUpdate = true;

    // Fast strided nearest-border lookup for edge migration
    const bCount = borderIndices.length;
    if (bCount > 0) {
      const step = Math.max(1, Math.floor(bCount / 220));
      for (let i = 0; i < data.count; i++) {
        const i3 = i * 3;
        if (this.isBorder[i]) {
          this.nearestBorder[i3] = this.targetOrig[i3];
          this.nearestBorder[i3 + 1] = this.targetOrig[i3 + 1];
          this.nearestBorder[i3 + 2] = this.targetOrig[i3 + 2];
          continue;
        }
        const tx = this.targetOrig[i3];
        const ty = this.targetOrig[i3 + 1];
        let bestDist = Infinity;
        let bx = tx;
        let by = ty;
        let bz = this.targetOrig[i3 + 2];
        for (let k = 0; k < bCount; k += step) {
          const bi3 = borderIndices[k] * 3;
          const dx = this.targetOrig[bi3] - tx;
          const dy = this.targetOrig[bi3 + 1] - ty;
          const d2 = dx * dx + dy * dy;
          if (d2 < bestDist) {
            bestDist = d2;
            bx = this.targetOrig[bi3];
            by = this.targetOrig[bi3 + 1];
            bz = this.targetOrig[bi3 + 2];
          }
        }
        this.nearestBorder[i3] = bx;
        this.nearestBorder[i3 + 1] = by;
        this.nearestBorder[i3 + 2] = bz;
      }
    }
  }

  reset() {
    this.isSelected = false;
    this.isRevealing = false;
    this.revealTimer = 0;
    this.paletteBlend = 0;
    this.revealMix = 0;
    this.targetCount = 0;

    const { x: hx, y: hy, z: hz } = this.boxHalfSize;
    for (let i = 0; i < this.count; i++) {
      const i3 = i * 3;
      if (this.roles[i] === 0) {
        this.positions[i3] = (Math.random() * 2 - 1) * hx * 0.92;
        this.positions[i3 + 1] = (Math.random() * 2 - 1) * hy * 0.92;
        this.positions[i3 + 2] = (Math.random() * 2 - 1) * hz * 0.92;
      }
      this.velocities[i3] += (Math.random() - 0.5) * 4.5;
      this.velocities[i3 + 1] += (Math.random() - 0.5) * 4.5;
      this.velocities[i3 + 2] += (Math.random() - 0.5) * 2.0;
    }

    this.camera.position.set(0, 0, this.baseCamZ);
    this.camera.lookAt(0, 0, 0);
  }

  start() {
    if (this._rafId !== null) return;
    this._lastNow = performance.now();
    const tick = (now) => {
      this._rafId = requestAnimationFrame(tick);
      const dt = Math.min((now - this._lastNow) / 1000, 0.04);
      this._lastNow = now;
      this._step(dt);
      this._renderPipeline();
    };
    this._rafId = requestAnimationFrame(tick);
  }

  stop() {
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }

  _renderPipeline() {
    const isRed = this.currentRevealSuit === 'H' || this.currentRevealSuit === 'D';
    const settle = this.isRevealing ? clamp((this.revealTimer - 0.8) / 1.4, 0, 1) : 0;

    // Update GPU particle shader uniforms
    const pu = this.material.uniforms;
    pu.uTime.value = this._elapsed;
    pu.uPaletteBlend.value = this.paletteBlend;
    pu.uRevealMix.value = this.revealMix;
    pu.uRevealSettle.value = settle;
    pu.uRevealTimer.value = this.revealTimer;
    pu.uIsRedSuit.value = isRed ? 1.0 : 0.0;

    // Pass 1 (Half-Res FBO): decay previous trails + stamp glowing particles into half-res trail buffer
    const trailDecay = this.isRevealing ? lerp(0.89, 0.52, settle) : 0.875;
    const tu = this.trailDecayMat.uniforms;
    tu.uPrevTrail.value = this.trailReadRT.texture;
    tu.uDecay.value = trailDecay;
    tu.uTime.value = this._elapsed;
    tu.uFlowDrift.value.set(this.gravityInput.x, this.gravityInput.y);
    tu.uRevealAmount.value = this.revealMix;

    this.renderer.setRenderTarget(this.trailWriteRT);
    this.renderer.render(this.trailDecayScene, this.orthoCam);

    // Stamp particles into half-res trail buffer (additive)
    pu.uPassScale.value = 0.65;
    this.renderer.render(this.scene, this.camera);

    // Swap ping-pong trail buffers
    const tmp = this.trailReadRT;
    this.trailReadRT = this.trailWriteRT;
    this.trailWriteRT = tmp;

    // Pass 2 (Screen): draw abyssal alien backdrop + upsampled silky trail glow, then crisp full-res particles on top!
    const bu = this.backdropMat.uniforms;
    bu.uTrailTex.value = this.trailReadRT.texture;
    bu.uTime.value = this._elapsed;
    bu.uGravity2D.value.set(this.gravityInput.x, this.gravityInput.y);
    bu.uPaletteBlend.value = this.paletteBlend;
    bu.uRevealAmount.value = this.revealMix;
    bu.uIsRedSuit.value = isRed ? 1.0 : 0.0;

    this.renderer.setRenderTarget(null);
    this.renderer.render(this.backdropScene, this.orthoCam);

    pu.uPassScale.value = 1.0;
    this.renderer.render(this.scene, this.camera);
  }

  _step(dt) {
    this._elapsed += dt;
    const t = this._elapsed;

    if (this.pointerRipple.strength > 0.001) {
      this.pointerRipple.strength = Math.max(0, this.pointerRipple.strength - dt * 2.8);
    }

    if (this.isSelected && !this.isRevealing && this.showLockTell) {
      this.paletteBlend = Math.min(1, this.paletteBlend + dt * 0.42);
    } else if ((!this.isSelected || !this.showLockTell) && !this.isRevealing) {
      this.paletteBlend = Math.max(0, this.paletteBlend - dt * 0.9);
    }

    if (this.isRevealing) {
      const targetMix = clamp(this.revealTimer / 1.35, 0, 1);
      this.revealMix = lerp(this.revealMix, targetMix, Math.min(1, dt * 5.0));
    } else {
      this.revealMix = Math.max(0, this.revealMix - dt * 3.5);
    }

    if (!this.isRevealing) {
      this._stepAlienFluid(dt, t);
      this.camera.position.x = lerp(this.camera.position.x, this.gravityInput.x * 0.35, dt * 2.2);
      this.camera.position.y = lerp(this.camera.position.y, this.gravityInput.y * 0.25, dt * 2.2);
      this.camera.position.z = lerp(this.camera.position.z, this.baseCamZ, dt * 2.5);
      this.camera.lookAt(0, 0, 0);
    } else {
      this._stepReveal(dt, t);
    }

    this.posAttr.needsUpdate = true;
    this.speedAttr.needsUpdate = true;
  }

  _stepAlienFluid(dt, t) {
    const N = this.count;
    const pos = this.positions;
    const vel = this.velocities;
    const spdArr = this.speeds;

    const hx = this.boxHalfSize.x;
    const hy = this.boxHalfSize.y;
    const hz = this.boxHalfSize.z;
    const gW = this.gW;
    const gH = this.gH;
    const gD = this.gD;
    const gW1 = gW - 1;
    const gH1 = gH - 1;
    const gD1 = gD - 1;
    const slice = gW * gH;
    const invW = this.invCellW;
    const invH = this.invCellH;
    const invD = this.invCellD;

    // 1. Gravity from phone gyroscope or desktop cursor + subtle alien tide
    const at = t * 0.72;
    const gxDt = (this.gravityInput.x * this.gravityMultiplier + fastSin(at) * 1.4) * dt;
    const gyDt = (this.gravityInput.y * this.gravityMultiplier + fastCos(at * 0.78) * 1.1) * dt;
    const gzDt = (this.gravityInput.z * this.gravityMultiplier + fastSin(at * 0.52) * 0.9) * dt;

    // 2. Voxel density grid
    const density = this.density;
    const vIdx = this.voxelIndex;
    density.fill(0);

    for (let i = 0; i < N; i++) {
      const i3 = i * 3;
      let ix = ((pos[i3] + hx) * invW) | 0;
      let iy = ((pos[i3 + 1] + hy) * invH) | 0;
      let iz = ((pos[i3 + 2] + hz) * invD) | 0;
      if (ix < 0) ix = 0; else if (ix > gW1) ix = gW1;
      if (iy < 0) iy = 0; else if (iy > gH1) iy = gH1;
      if (iz < 0) iz = 0; else if (iz > gD1) iz = gD1;
      const idx = ix + iy * gW + iz * slice;
      vIdx[i] = idx;
      density[idx] += 1;
    }

    // 3. Fast LUT 2-octave alien curl flow + cursor wake + voxel pressure
    const swirlT1 = t * 0.55;
    const swirlT1b = swirlT1 * 0.85;
    const swirlT2 = t * 1.15;
    const curlDt = 2.25 * dt;
    const curlZDt = 1.85 * dt;
    const dragFactor = Math.max(0.2, 1.0 - this.fluidDrag * dt);
    const maxSpd = this.maxSpeed;
    const maxSpd2 = maxSpd * maxSpd;
    const pressDt = this.pressureStrength * dt;
    const wallRepDt = this.wallRepulsion * dt;
    const wm = this.wallMargin;
    const minX = -hx + wm;
    const maxX = hx - wm;
    const minY = -hy + wm;
    const maxY = hy - wm;
    const minZ = -hz + wm;
    const maxZ = hz - wm;

    const ripStr = this.pointerRipple.strength;
    const hasRip = ripStr > 0.02;
    const ripX = this.pointerRipple.x;
    const ripY = this.pointerRipple.y;
    const ripVx = this.pointerRipple.vx * 1.3;
    const ripVy = this.pointerRipple.vy * 1.3;

    for (let i = 0; i < N; i++) {
      const i3 = i * 3;
      let px = pos[i3];
      let py = pos[i3 + 1];
      let pz = pos[i3 + 2];
      let vx = vel[i3] + gxDt;
      let vy = vel[i3 + 1] + gyDt;
      let vz = vel[i3 + 2] + gzDt;

      // Fast LUT 2-octave alien curl flow (zero Math.sin overhead!)
      const f1x = px * 0.42;
      const f1y = py * 0.42;
      const f1z = pz * 0.42;
      let cx = fastSin(f1y + swirlT1) + fastCos(f1z - swirlT1b);
      let cy = fastSin(f1z + swirlT1b) + fastCos(f1x + swirlT1);
      let cz = fastSin(f1x - swirlT1b) + fastCos(f1y + swirlT1);

      const f2x = px * 1.15;
      const f2y = py * 1.15;
      const f2z = pz * 1.15;
      cx += 0.42 * (fastCos(f2y - swirlT2) - fastSin(f2z + swirlT2));
      cy += 0.42 * (fastCos(f2z + swirlT2) - fastSin(f2x - swirlT2));
      cz += 0.42 * (fastCos(f2x + swirlT2) - fastSin(f2y + swirlT2));

      vx += cx * curlDt;
      vy += cy * curlDt;
      vz += cz * curlZDt;

      // Local interactive cursor swirl wake
      if (hasRip) {
        const dx = px - ripX;
        const dy = py - ripY;
        const d2 = dx * dx + dy * dy;
        if (d2 < 3.2) {
          const falloff = (1.0 - d2 * 0.3125) * ripStr * dt;
          vx += (ripVx - dy * 2.2) * falloff;
          vy += (ripVy + dx * 2.2) * falloff;
        }
      }

      // Voxel density pressure gradient
      const vi = vIdx[i];
      const ix = vi % gW;
      const iy = ((vi / gW) | 0) % gH;
      const iz = (vi / slice) | 0;

      let dpx = 0;
      let dpy = 0;
      let dpz = 0;
      if (ix > 0) dpx -= density[vi - 1];
      if (ix < gW1) dpx += density[vi + 1];
      if (iy > 0) dpy -= density[vi - gW];
      if (iy < gH1) dpy += density[vi + gW];
      if (iz > 0) dpz -= density[vi - slice];
      if (iz < gD1) dpz += density[vi + slice];

      vx = (vx - dpx * pressDt) * dragFactor;
      vy = (vy - dpy * pressDt) * dragFactor;
      vz = (vz - dpz * pressDt) * dragFactor;

      const sp2 = vx * vx + vy * vy + vz * vz;
      let spd;
      if (sp2 > maxSpd2) {
        spd = maxSpd;
        const s = maxSpd / Math.sqrt(sp2);
        vx *= s;
        vy *= s;
        vz *= s;
      } else {
        // Fast approximate speed for shader glow (avoids sqrt for slow particles)
        spd = sp2 > 2.0 ? Math.sqrt(sp2) : sp2 * 0.7;
      }

      px += vx * dt;
      py += vy * dt;
      pz += vz * dt;

      if (px < minX) vx += (minX - px) * wallRepDt;
      else if (px > maxX) vx += (maxX - px) * wallRepDt;
      if (py < minY) vy += (minY - py) * wallRepDt;
      else if (py > maxY) vy += (maxY - py) * wallRepDt;
      if (pz < minZ) vz += (minZ - pz) * wallRepDt;
      else if (pz > maxZ) vz += (maxZ - pz) * wallRepDt;

      if (px < -hx) px = -hx; else if (px > hx) px = hx;
      if (py < -hy) py = -hy; else if (py > hy) py = hy;
      if (pz < -hz) pz = -hz; else if (pz > hz) pz = hz;

      pos[i3] = px;
      pos[i3 + 1] = py;
      pos[i3 + 2] = pz;
      vel[i3] = vx;
      vel[i3 + 1] = vy;
      vel[i3 + 2] = vz;
      spdArr[i] = spd;
    }
  }

  _stepReveal(dt, t) {
    this.revealTimer += dt;
    const rt = this.revealTimer;

    const settle = clamp((rt - 0.8) / 1.4, 0, 1);
    const turbAmp = rt < 0.8 ? lerp(13.0, 4.0, rt / 0.8) : lerp(4.0, 0.22, settle);
    const springK = rt < 0.8 ? lerp(0.9, 3.4, rt / 0.8) : lerp(3.4, 28.0, settle * settle);
    const dampK = rt < 0.8 ? lerp(2.4, 4.0, rt / 0.8) : lerp(4.0, 15.5, settle);

    let radialForce = 0;
    if (rt < 0.3) {
      radialForce = lerp(22.0, 0.0, rt / 0.3);
    } else if (rt < 0.8) {
      radialForce = lerp(0.0, -30.0, (rt - 0.3) / 0.5);
    }

    const migrateProgress = clamp((rt - 2.0) / 3.8, 0, 1);
    const dampFactor = Math.max(0.1, 1.0 - dampK * dt);
    const maxSpd = this.maxSpeed * 2.4;
    const maxSpd2 = maxSpd * maxSpd;
    const wallRepDt = this.wallRepulsion * dt;
    const wm = this.wallMargin;
    const hx = this.boxHalfSize.x;
    const hy = this.boxHalfSize.y;
    const hz = this.boxHalfSize.z;
    const minX = -hx + wm;
    const maxX = hx - wm;
    const minY = -hy + wm;
    const maxY = hy - wm;
    const minZ = -hz + wm;
    const maxZ = hz - wm;

    const N = this.count;
    const tCount = this.targetCount;
    const pos = this.positions;
    const vel = this.velocities;
    const spdArr = this.speeds;
    const tOrig = this.targetOrig;
    const nBord = this.nearestBorder;
    const isB = this.isBorder;
    const mig = this.migrationAmounts;
    const pT = this.particleT;
    const pPhase = this.particlePhase;
    const roles = this.roles;
    const halfT = t * 0.55;
    const hasSwirl = settle > 0.1 && settle < 0.96;

    for (let i = 0; i < N; i++) {
      const i3 = i * 3;

      if (i < tCount) {
        let px = pos[i3];
        let py = pos[i3 + 1];
        let pz = pos[i3 + 2];
        let vx = vel[i3];
        let vy = vel[i3 + 1];
        let vz = vel[i3 + 2];

        let tx = tOrig[i3];
        let ty = tOrig[i3 + 1];
        let tz = tOrig[i3 + 2];
        const border = isB[i] === 1;

        if (!border && migrateProgress > 0) {
          const m = migrateProgress * mig[i];
          const sm = m * m * (3 - 2 * m);
          tx += (nBord[i3] - tx) * sm;
          ty += (nBord[i3 + 1] - ty) * sm;
          tz += (nBord[i3 + 2] - tz) * sm;
        }

        if (radialForce !== 0) {
          const invR = (radialForce * dt) / (Math.hypot(px, py, pz) + 0.0001);
          vx += px * invR;
          vy += py * invR;
          vz += pz * invR;
        }

        const sx = px * 0.42;
        const sy = py * 0.42;
        const szp = pz * 0.42;
        const curlX = fastSin(sy + halfT) + fastCos(szp + halfT);
        const curlY = fastSin(szp + halfT) + fastCos(sx + halfT);
        const curlZ = fastSin(sx + halfT) + fastCos(sy + halfT);

        const dx = tx - px;
        const dy = ty - py;
        const dz = tz - pz;
        const dist2 = dx * dx + dy * dy + dz * dz;
        const distFade = dist2 > 4.0 ? 1.0 : Math.sqrt(dist2) * 0.5;
        const minTurb = border ? 0.012 : 0.065;
        const tScale = turbAmp * (minTurb + (1 - minTurb) * distFade) * dt;

        vx += curlX * tScale;
        vy += curlY * tScale;
        vz += curlZ * tScale;

        const k = border ? springK * 1.55 : springK;
        let ax = dx * k;
        let ay = dy * k;
        let az = dz * k;

        if (hasSwirl) {
          const invC = 1 / (Math.hypot(curlX, curlY, curlZ) + 0.0001);
          const nx = curlX * invC;
          const ny = curlY * invC;
          const nz = curlZ * invC;
          const sf = k * (border ? 0.14 : 0.34) * (1 - settle * 0.88);
          ax += (dy * nz - dz * ny) * sf;
          ay += (dz * nx - dx * nz) * sf;
          az += (dx * ny - dy * nx) * sf;
        }

        vx = (vx + ax * dt) * dampFactor;
        vy = (vy + ay * dt) * dampFactor;
        vz = (vz + az * dt) * dampFactor;

        const sp2 = vx * vx + vy * vy + vz * vz;
        let spd;
        if (sp2 > maxSpd2) {
          spd = maxSpd;
          const s = maxSpd / Math.sqrt(sp2);
          vx *= s;
          vy *= s;
          vz *= s;
        } else {
          spd = sp2 > 2.0 ? Math.sqrt(sp2) : sp2 * 0.7;
        }

        px += vx * dt;
        py += vy * dt;
        pz += vz * dt;

        if (px < minX) vx += (minX - px) * wallRepDt;
        else if (px > maxX) vx += (maxX - px) * wallRepDt;
        if (py < minY) vy += (minY - py) * wallRepDt;
        else if (py > maxY) vy += (maxY - py) * wallRepDt;
        if (pz < minZ) vz += (minZ - pz) * wallRepDt;
        else if (pz > maxZ) vz += (maxZ - pz) * wallRepDt;

        if (px < -hx) px = -hx; else if (px > hx) px = hx;
        if (py < -hy) py = -hy; else if (py > hy) py = hy;
        if (pz < -hz) pz = -hz; else if (pz > hz) pz = hz;

        pos[i3] = px;
        pos[i3 + 1] = py;
        pos[i3 + 2] = pz;
        vel[i3] = vx;
        vel[i3 + 1] = vy;
        vel[i3 + 2] = vz;
        spdArr[i] = spd;
      } else if (roles[i] > 2.5) {
        // Gentle ambient stardust drift
        pos[i3] += fastSin(t * 0.4 + pPhase[i] * 6.2831) * 0.32 * dt;
        pos[i3 + 1] += fastCos(t * 0.35 + pT[i] * 6.2831) * 0.28 * dt;
        pos[i3 + 2] += (-1.2 - pos[i3 + 2]) * dt * 0.8;
        spdArr[i] = 0;
      }
    }

    if (this.enableCamTilt) {
      const camT = clamp(rt / 2.6, 0, 1);
      const ease = camT * camT * (3 - 2 * camT);
      const targetX = clamp(this.gravityInput.x * 1.65, -1.45, 1.45) * ease + fastSin(t * 0.55) * 0.28 * ease;
      const targetY = clamp(this.gravityInput.y * 1.15, -1.0, 1.0) * ease + fastCos(t * 0.48) * 0.18 * ease;
      this.camera.position.x = lerp(this.camera.position.x, targetX, dt * 3.0);
      this.camera.position.y = lerp(this.camera.position.y, targetY, dt * 3.0);
      this.camera.position.z = lerp(this.camera.position.z, this.baseCamZ * 0.94, dt * 2.5);
      this.camera.lookAt(0, 0, 0);
    }
  }
}
