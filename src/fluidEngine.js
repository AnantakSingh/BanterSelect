import * as THREE from 'three';
import { generateCardTargets } from './cardGenerator.js';

// Alien bioluminescent fluid & card reveal palettes
const PALETTE = {
  // Deep abyssal teal -> electric aqua -> cosmic indigo -> alien violet
  idleDeep: [0.02, 0.14, 0.34],
  idleTeal: [0.0, 0.78, 0.72],
  idleViolet: [0.46, 0.10, 0.92],
  idlePlasma: [0.35, 1.0, 0.92], // Fast-moving energy crest highlight

  // Subtle aurora lock tell (hyper-aqua & alien magenta-violet)
  lockedA: [0.04, 0.95, 0.80],
  lockedB: [0.96, 0.08, 0.62],

  // Red suits (Hearts / Diamonds): fiery solar crimson -> molten gold -> hot champagne rim
  redA: [0.96, 0.07, 0.18],
  redB: [1.0, 0.58, 0.04],
  redC: [1.0, 0.95, 0.78],

  // Black suits (Spades / Clubs): abyssal sapphire -> electric plasma blue -> diamond-ice rim
  blackA: [0.06, 0.34, 0.92],
  blackB: [0.02, 0.07, 0.24],
  blackC: [0.76, 0.94, 1.0],
};

// ---- Particle Shaders (Multi-strata bioluminescent orbs + alien spore halos) ----
const PARTICLE_VERT = /* glsl */ `
  attribute vec4 aColor;
  attribute float aSize;
  attribute float aEnergy;
  varying vec4 vColor;
  varying float vEnergy;
  uniform float uPixelRatio;
  uniform float uPointScale;

  void main() {
    vColor = aColor;
    vEnergy = aEnergy;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    float dist = max(0.6, -mvPosition.z);
    // Subtle size boost when energized / moving fast
    float energyBoost = 1.0 + vEnergy * 0.45;
    gl_PointSize = clamp(aSize * energyBoost * uPointScale * uPixelRatio / dist, 1.2, 46.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const PARTICLE_FRAG = /* glsl */ `
  varying vec4 vColor;
  varying float vEnergy;

  void main() {
    if (vColor.a < 0.004) discard;
    vec2 uv = gl_PointCoord - vec2(0.5);
    float r2 = dot(uv, uv);
    if (r2 > 0.25) discard;

    float d = sqrt(r2) * 2.0; // 0 at center -> 1 at edge
    // Hot luminous nucleus + silky alien bioluminescent aura
    float core = exp(-d * d * 7.5);
    float midGlow = exp(-d * d * 2.6) * 0.58;
    float outerMist = pow(max(0.0, 1.0 - d), 2.4) * 0.28;
    float intensity = clamp(core + midGlow + outerMist, 0.0, 1.15);

    // Slight incandescent white-cyan tint right at the hot center when energized
    vec3 col = mix(vColor.rgb, vColor.rgb * 1.25 + vec3(0.18, 0.24, 0.26), core * (0.35 + vEnergy * 0.45));
    gl_FragColor = vec4(col * intensity, vColor.a * intensity);
  }
`;

// ---- Ping-Pong Liquid Trail Persistence Shader ----
const TRAIL_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const TRAIL_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uPrevTrail;
  uniform sampler2D uCurrentParticles;
  uniform vec2 uTexel;
  uniform float uDecay;
  uniform float uTime;
  uniform vec2 uFlowDrift;
  uniform float uRevealAmount;

  void main() {
    // Organic subtle curl-drift on the trail buffer during fluid flow (zero drift once card settles)
    float flowAmt = (1.0 - uRevealAmount);
    vec2 swirl = vec2(
      sin(vUv.y * 9.0 + uTime * 1.1),
      cos(vUv.x * 9.0 - uTime * 0.9)
    ) * uTexel * 0.95 * flowAmt;

    vec2 sampleUv = vUv - uFlowDrift * uTexel * 0.65 * flowAmt + swirl;
    sampleUv = clamp(sampleUv, vec2(0.001), vec2(0.999));

    // Soft 5-tap liquid diffusion so trails merge like alien bioluminescent ink
    float spread = mix(1.25, 0.45, uRevealAmount);
    vec2 dx = vec2(uTexel.x * spread, 0.0);
    vec2 dy = vec2(0.0, uTexel.y * spread);

    vec3 prev = texture2D(uPrevTrail, sampleUv).rgb * 0.56
              + texture2D(uPrevTrail, clamp(sampleUv + dx, 0.0, 1.0)).rgb * 0.11
              + texture2D(uPrevTrail, clamp(sampleUv - dx, 0.0, 1.0)).rgb * 0.11
              + texture2D(uPrevTrail, clamp(sampleUv + dy, 0.0, 1.0)).rgb * 0.11
              + texture2D(uPrevTrail, clamp(sampleUv - dy, 0.0, 1.0)).rgb * 0.11;

    // Slight cool chromatic shift in decaying wakes for alien iridescence
    vec3 decayTint = mix(vec3(0.95, 0.99, 1.03), vec3(1.0), uRevealAmount);
    prev *= uDecay * decayTint;

    vec3 curr = texture2D(uCurrentParticles, vUv).rgb;

    // Combine decaying liquid wake + fresh crisp particles
    vec3 outCol = prev + curr * 0.92;
    gl_FragColor = vec4(outCol, 1.0);
  }
`;

// ---- Final Screen Compositor (Abyssal Alien Caustic Aura + Filmic Soft Bloom) ----
const COMPOSITE_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uTrailTex;
  uniform sampler2D uCurrentParticles;
  uniform vec2 uTexel;
  uniform float uTime;
  uniform vec2 uGravity2D;
  uniform float uPaletteBlend;
  uniform float uRevealAmount;
  uniform float uIsRedSuit;

  // Lightweight organic caustic shimmer for alien abyssal depth
  float alienWave(vec2 p, float t) {
    float w = sin(p.x * 3.1 + t * 0.55) * cos(p.y * 2.7 - t * 0.42);
    w += 0.5 * sin((p.x * 4.7 - p.y * 3.8) + t * 0.72);
    return w * 0.5 + 0.5;
  }

  void main() {
    vec2 p = vUv * 2.0 - 1.0;

    // Deep abyssal alien backdrop nebula subtly shifting with tilt/gravity
    vec2 focus = uGravity2D * 0.35;
    float radial = exp(-dot(p - focus, p - focus) * 1.45);
    float wave = alienWave(p * 1.4 - focus * 0.5, uTime);

    vec3 idleBg = mix(vec3(0.004, 0.012, 0.032), vec3(0.012, 0.055, 0.095), wave * radial);
    vec3 lockBg = mix(vec3(0.014, 0.008, 0.038), vec3(0.06, 0.018, 0.075), wave * radial);
    vec3 revealBg = uIsRedSuit > 0.5
      ? vec3(0.032, 0.006, 0.008) * radial
      : vec3(0.006, 0.016, 0.042) * radial;

    vec3 bg = mix(idleBg, lockBg, uPaletteBlend);
    bg = mix(bg, revealBg, uRevealAmount);

    vec3 trail = texture2D(uTrailTex, vUv).rgb;
    vec3 crisp = texture2D(uCurrentParticles, vUv).rgb;

    // Wide soft bloom halo around bright clusters
    vec2 bOff = uTexel * 3.2;
    vec3 bloom = (
      texture2D(uTrailTex, clamp(vUv + vec2(bOff.x, bOff.y), 0.0, 1.0)).rgb +
      texture2D(uTrailTex, clamp(vUv + vec2(-bOff.x, bOff.y), 0.0, 1.0)).rgb +
      texture2D(uTrailTex, clamp(vUv + vec2(bOff.x, -bOff.y), 0.0, 1.0)).rgb +
      texture2D(uTrailTex, clamp(vUv + vec2(-bOff.x, -bOff.y), 0.0, 1.0)).rgb
    ) * 0.25;

    // During reveal, favor crisp sharp particles so card pips & numbers stay ultra legible
    vec3 combined = bg + mix(trail * 0.78 + crisp * 0.42, trail * 0.38 + crisp * 0.96, uRevealAmount) + bloom * 0.28;

    // Filmic soft-knee tone mapping (prevents ugly clipped white blobs, keeps rich neon chroma)
    vec3 mapped = combined / (vec3(1.0) + combined * 0.62);
    mapped = pow(max(mapped, vec3(0.0)), vec3(0.95));

    // Subtle edge vignette
    float vig = 1.0 - dot(p * 0.52, p * 0.52) * 0.28;
    gl_FragColor = vec4(mapped * clamp(vig, 0.65, 1.0), 1.0);
  }
`;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function evalAlienIdleColor(t, energy, phase, elapsed, out) {
  // Organic shimmering bioluminescent gradient
  const shift = 0.5 + 0.5 * Math.sin(elapsed * 0.65 + phase * 6.2831);
  const k = clamp(t * 0.75 + shift * 0.25, 0, 1);

  if (k < 0.45) {
    const u = k / 0.45;
    out[0] = lerp(PALETTE.idleDeep[0], PALETTE.idleTeal[0], u);
    out[1] = lerp(PALETTE.idleDeep[1], PALETTE.idleTeal[1], u);
    out[2] = lerp(PALETTE.idleDeep[2], PALETTE.idleTeal[2], u);
  } else {
    const u = (k - 0.45) / 0.55;
    out[0] = lerp(PALETTE.idleTeal[0], PALETTE.idleViolet[0], u);
    out[1] = lerp(PALETTE.idleTeal[1], PALETTE.idleViolet[1], u);
    out[2] = lerp(PALETTE.idleTeal[2], PALETTE.idleViolet[2], u);
  }

  // Velocity-driven alien plasma ignition
  if (energy > 0.05) {
    const e = clamp(energy * 0.85, 0, 1);
    out[0] = lerp(out[0], PALETTE.idlePlasma[0], e * 0.75);
    out[1] = lerp(out[1], PALETTE.idlePlasma[1], e * 0.85);
    out[2] = lerp(out[2], PALETTE.idlePlasma[2], e * 0.85);
  }
}

function evalLockedColor(t, elapsed, phase, out) {
  const pulse = 0.86 + 0.14 * Math.sin(elapsed * 2.8 + phase * 3.14);
  out[0] = lerp(PALETTE.lockedA[0], PALETTE.lockedB[0], t) * pulse;
  out[1] = lerp(PALETTE.lockedA[1], PALETTE.lockedB[1], t) * pulse;
  out[2] = lerp(PALETTE.lockedA[2], PALETTE.lockedB[2], t) * pulse;
}

function evalRevealColor(t, suit, isBorder, out) {
  const isRed = suit === 'H' || suit === 'D';
  if (isRed) {
    if (isBorder) {
      out[0] = lerp(PALETTE.redB[0], PALETTE.redC[0], t);
      out[1] = lerp(PALETTE.redB[1], PALETTE.redC[1], t);
      out[2] = lerp(PALETTE.redB[2], PALETTE.redC[2], t);
    } else {
      out[0] = lerp(PALETTE.redA[0], PALETTE.redB[0], t);
      out[1] = lerp(PALETTE.redA[1], PALETTE.redB[1], t);
      out[2] = lerp(PALETTE.redA[2], PALETTE.redB[2], t);
    }
  } else {
    if (isBorder) {
      out[0] = lerp(PALETTE.blackA[0], PALETTE.blackC[0], t);
      out[1] = lerp(PALETTE.blackA[1], PALETTE.blackC[1], t);
      out[2] = lerp(PALETTE.blackA[2], PALETTE.blackC[2], t);
    } else {
      out[0] = lerp(PALETTE.blackB[0], PALETTE.blackA[0], t);
      out[1] = lerp(PALETTE.blackB[1], PALETTE.blackA[1], t);
      out[2] = lerp(PALETTE.blackB[2], PALETTE.blackA[2], t);
    }
  }
}

export class FluidParticleEngine {
  constructor(container) {
    this.container = container;

    const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || window.innerWidth < 768;
    this.count = isMobile ? 14000 : 18500;

    // Alien liquid physics parameters
    this.gravityMultiplier = 20.0;
    this.fluidDrag = 2.35;
    this.maxSpeed = 8.4;
    this.pressureStrength = 2.8;
    this.wallRepulsion = 22.0;
    this.wallMargin = 0.28;
    this.boxHalfSize = { x: 2.15, y: 3.55, z: 1.5 };

    // Voxel density grid (20 x 35 x 12)
    this.gW = 20;
    this.gH = 35;
    this.gD = 12;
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
    this.revealVisualBlend = 0;
    this.currentRevealSuit = 'H';
    this.targetCount = 0;

    // Input gravity vector + optional desktop pointer attractor/wake
    this.gravityInput = { x: 0, y: -0.92, z: 0 };
    this.pointerRipple = { active: false, x: 0, y: 0, vx: 0, vy: 0, strength: 0 };

    // Three.js Renderer
    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.autoClear = false;
    container.appendChild(this.renderer.domElement);

    // Particle Scene & Camera
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.1, 100);
    this.baseCamZ = 8.8;
    this.camera.position.set(0, 0, this.baseCamZ);
    this.camera.lookAt(0, 0, 0);

    // Fullscreen Post-Processing Scenes (Trail ping-pong + Composite)
    this.orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const quadGeo = new THREE.PlaneGeometry(2, 2);

    this._initRenderTargets();

    this.trailMat = new THREE.ShaderMaterial({
      vertexShader: TRAIL_VERT,
      fragmentShader: TRAIL_FRAG,
      uniforms: {
        uPrevTrail: { value: this.trailReadRT.texture },
        uCurrentParticles: { value: this.particleRT.texture },
        uTexel: { value: new THREE.Vector2(1 / window.innerWidth, 1 / window.innerHeight) },
        uDecay: { value: 0.875 },
        uTime: { value: 0 },
        uFlowDrift: { value: new THREE.Vector2(0, 0) },
        uRevealAmount: { value: 0 },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.trailScene = new THREE.Scene();
    this.trailScene.add(new THREE.Mesh(quadGeo, this.trailMat));

    this.compMat = new THREE.ShaderMaterial({
      vertexShader: TRAIL_VERT,
      fragmentShader: COMPOSITE_FRAG,
      uniforms: {
        uTrailTex: { value: this.trailWriteRT.texture },
        uCurrentParticles: { value: this.particleRT.texture },
        uTexel: { value: new THREE.Vector2(1 / window.innerWidth, 1 / window.innerHeight) },
        uTime: { value: 0 },
        uGravity2D: { value: new THREE.Vector2(0, -0.5) },
        uPaletteBlend: { value: 0 },
        uRevealAmount: { value: 0 },
        uIsRedSuit: { value: 1 },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.compScene = new THREE.Scene();
    this.compScene.add(new THREE.Mesh(quadGeo, this.compMat));

    // Typed particle arrays
    this.positions = new Float32Array(this.count * 3);
    this.velocities = new Float32Array(this.count * 3);
    this.colors = new Float32Array(this.count * 4);
    this.sizes = new Float32Array(this.count);
    this.energies = new Float32Array(this.count);
    this.baseSizes = new Float32Array(this.count);
    this.particleT = new Float32Array(this.count);
    this.particlePhase = new Float32Array(this.count);

    // Reveal target arrays
    this.targetOrig = new Float32Array(this.count * 3);
    this.nearestBorder = new Float32Array(this.count * 3);
    this.targetColors = new Float32Array(this.count * 4);
    this.isBorder = new Uint8Array(this.count);
    this.migrationAmounts = new Float32Array(this.count);

    this._initParticles();
    this._buildPointsMesh();

    this._elapsed = 0;
    this._lastNow = performance.now();
    this._rafId = null;
    this._tmpIdle = [0, 0, 0];
    this._tmpLock = [0, 0, 0];
    this._tmpCol = [0, 0, 0];

    this._onResize = this._handleResize.bind(this);
    window.addEventListener('resize', this._onResize);
    this._handleResize();
  }

  _initRenderTargets() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rtW = Math.max(2, Math.floor(window.innerWidth * dpr));
    const rtH = Math.max(2, Math.floor(window.innerHeight * dpr));
    const opts = {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType, // 100% compatible on every iOS & Android GPU
      depthBuffer: false,
      stencilBuffer: false,
    };

    this.particleRT = new THREE.WebGLRenderTarget(rtW, rtH, opts);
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
    const col = [0, 0, 0];
    for (let i = 0; i < this.count; i++) {
      const i3 = i * 3;
      const i4 = i * 4;
      this.positions[i3] = (Math.random() * 2 - 1) * hx;
      this.positions[i3 + 1] = (Math.random() * 2 - 1) * hy;
      this.positions[i3 + 2] = (Math.random() * 2 - 1) * hz;
      this.velocities[i3] = 0;
      this.velocities[i3 + 1] = 0;
      this.velocities[i3 + 2] = 0;

      const t = Math.random();
      const ph = Math.random();
      this.particleT[i] = t;
      this.particlePhase[i] = ph;

      // Multi-strata alien sizing: 72% fine plasma mist, 23% medium droplets, 5% bright alien spores
      const r = Math.random();
      let sz;
      if (r < 0.72) sz = 0.022 + Math.random() * 0.024;
      else if (r < 0.95) sz = 0.044 + Math.random() * 0.026;
      else sz = 0.075 + Math.random() * 0.042;

      this.baseSizes[i] = sz;
      this.sizes[i] = sz;
      this.energies[i] = 0;

      evalAlienIdleColor(t, 0, ph, 0, col);
      this.colors[i4] = col[0];
      this.colors[i4 + 1] = col[1];
      this.colors[i4 + 2] = col[2];
      this.colors[i4 + 3] = 0.85;
    }
  }

  _buildPointsMesh() {
    this.geometry = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.positions, 3);
    this.colAttr = new THREE.BufferAttribute(this.colors, 4);
    this.sizeAttr = new THREE.BufferAttribute(this.sizes, 1);
    this.energyAttr = new THREE.BufferAttribute(this.energies, 1);

    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.colAttr.setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr.setUsage(THREE.DynamicDrawUsage);
    this.energyAttr.setUsage(THREE.DynamicDrawUsage);

    this.geometry.setAttribute('position', this.posAttr);
    this.geometry.setAttribute('aColor', this.colAttr);
    this.geometry.setAttribute('aSize', this.sizeAttr);
    this.geometry.setAttribute('aEnergy', this.energyAttr);

    this.material = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      uniforms: {
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
        uPointScale: { value: 920.0 },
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
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const aspect = w / Math.max(1, h);

    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h);

    const rtW = Math.max(2, Math.floor(w * dpr));
    const rtH = Math.max(2, Math.floor(h * dpr));
    this.particleRT.setSize(rtW, rtH);
    this.trailReadRT.setSize(rtW, rtH);
    this.trailWriteRT.setSize(rtW, rtH);
    this._clearTrailBuffers();

    this.trailMat.uniforms.uTexel.value.set(1 / rtW, 1 / rtH);
    this.compMat.uniforms.uTexel.value.set(1 / rtW, 1 / rtH);

    // Fill the entire viewport cleanly on both portrait phones & landscape desktops
    const visibleHeightAtZ0 = 2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * this.baseCamZ;
    const visibleWidthAtZ0 = visibleHeightAtZ0 * aspect;

    this.boxHalfSize.y = clamp(visibleHeightAtZ0 * 0.49, 3.2, 4.2);
    this.boxHalfSize.x = clamp(visibleWidthAtZ0 * 0.48, 2.0, 6.4);
    this.boxHalfSize.z = 1.5;
    this._updateGridMetrics();

    const scaleFactor = clamp(h / 840, 0.72, 1.25);
    this.material.uniforms.uPointScale.value = 880.0 * scaleFactor;
    this.material.uniforms.uPixelRatio.value = dpr;
  }

  setGravity(gx, gy, gz = 0) {
    this.gravityInput.x = gx;
    this.gravityInput.y = gy;
    this.gravityInput.z = gz;
  }

  /**
   * Desktop cursor wake: maps normalized screen coords (-1..1) into a local swirling fluid ripple!
   */
  setPointerWake(nx, ny, vx, vy) {
    this.pointerRipple.active = true;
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

  /**
   * Juicy alien plasma shockwave when shaken before a card is locked!
   */
  triggerScatterBurst(strength = 12.0) {
    if (this.isRevealing) return;
    for (let i = 0; i < this.count; i++) {
      const i3 = i * 3;
      const px = this.positions[i3];
      const py = this.positions[i3 + 1];
      const pz = this.positions[i3 + 2];
      const len = Math.hypot(px, py, pz) + 0.001;
      const k = (0.45 + Math.random() * 0.85) * strength;
      // Outward shockwave + spiral swirl torque
      this.velocities[i3] += (px / len) * k - (py / len) * k * 0.45;
      this.velocities[i3 + 1] += (py / len) * k + (px / len) * k * 0.45;
      this.velocities[i3 + 2] += (pz / len) * k * 0.4;
      this.energies[i] = 1.0;
    }
  }

  /**
   * Begin revealing the locked playing card from the alien fluid!
   */
  revealCard(value, suit, mode = 'full') {
    const cardBox = {
      x: Math.min(this.boxHalfSize.x, 2.55),
      y: this.boxHalfSize.y,
    };
    // Reserve ~1,200 ambient alien stardust motes floating subtly in deep space behind the card
    const maxTargets = Math.floor(this.count * 0.88);
    const data = generateCardTargets(value, suit, mode, cardBox, maxTargets);

    this.isRevealing = true;
    this.revealTimer = 0;
    this.currentRevealSuit = data.suit;
    this.targetCount = data.count;
    this.isBorder.fill(0);

    const col = this._tmpCol;
    const borderIndices = [];

    for (let i = 0; i < this.count; i++) {
      const i3 = i * 3;
      const i4 = i * 4;
      if (i < data.count) {
        this.targetOrig[i3] = data.positions[i3];
        this.targetOrig[i3 + 1] = data.positions[i3 + 1];
        this.targetOrig[i3 + 2] = data.positions[i3 + 2];

        const border = data.isBorder[i] === 1;
        this.isBorder[i] = border ? 1 : 0;
        if (border) borderIndices.push(i);

        this.migrationAmounts[i] = Math.random() < 0.72
          ? 0.6 + Math.random() * 0.4
          : Math.random() * 0.2;

        evalRevealColor(this.particleT[i], this.currentRevealSuit, border, col);
        this.targetColors[i4] = col[0];
        this.targetColors[i4 + 1] = col[1];
        this.targetColors[i4 + 2] = col[2];
        this.targetColors[i4 + 3] = border ? 1.0 : 0.88;
      } else {
        this.targetColors[i4] = 0;
        this.targetColors[i4 + 1] = 0;
        this.targetColors[i4 + 2] = 0;
        this.targetColors[i4 + 3] = 0;
      }
    }

    // Nearest border point lookup for interior edge migration
    const bCount = borderIndices.length;
    if (bCount > 0) {
      const step = Math.max(1, Math.floor(bCount / 260));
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
    this.revealVisualBlend = 0;
    this.targetCount = 0;

    const { x: hx, y: hy, z: hz } = this.boxHalfSize;
    for (let i = 0; i < this.count; i++) {
      const i3 = i * 3;
      const i4 = i * 4;
      if (this.colors[i4 + 3] < 0.25) {
        this.positions[i3] = (Math.random() * 2 - 1) * hx * 0.92;
        this.positions[i3 + 1] = (Math.random() * 2 - 1) * hy * 0.92;
        this.positions[i3 + 2] = (Math.random() * 2 - 1) * hz * 0.92;
      }
      this.velocities[i3] += (Math.random() - 0.5) * 4.5;
      this.velocities[i3 + 1] += (Math.random() - 0.5) * 4.5;
      this.velocities[i3 + 2] += (Math.random() - 0.5) * 2.0;
      this.colors[i4 + 3] = 0.85;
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

    // 1. Render fresh glowing particles into particleRT
    this.renderer.setRenderTarget(this.particleRT);
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);

    // 2. Update ping-pong liquid trail persistence buffer
    // Long silky wakes during alien fluid & initial explosion; shorter decay once card settles so pips stay razor-sharp
    let trailDecay = 0.885;
    if (this.isRevealing) {
      const settle = clamp((this.revealTimer - 0.9) / 1.4, 0, 1);
      trailDecay = lerp(0.90, 0.56, settle);
    }

    this.trailMat.uniforms.uPrevTrail.value = this.trailReadRT.texture;
    this.trailMat.uniforms.uCurrentParticles.value = this.particleRT.texture;
    this.trailMat.uniforms.uDecay.value = trailDecay;
    this.trailMat.uniforms.uTime.value = this._elapsed;
    this.trailMat.uniforms.uFlowDrift.value.set(this.gravityInput.x, this.gravityInput.y);
    this.trailMat.uniforms.uRevealAmount.value = this.revealVisualBlend;

    this.renderer.setRenderTarget(this.trailWriteRT);
    this.renderer.render(this.trailScene, this.orthoCam);

    // Swap ping-pong buffers
    const tmp = this.trailReadRT;
    this.trailReadRT = this.trailWriteRT;
    this.trailWriteRT = tmp;

    // 3. Final composite pass to screen (abyssal alien nebula + filmic bloom + vignette)
    this.compMat.uniforms.uTrailTex.value = this.trailReadRT.texture;
    this.compMat.uniforms.uCurrentParticles.value = this.particleRT.texture;
    this.compMat.uniforms.uTime.value = this._elapsed;
    this.compMat.uniforms.uGravity2D.value.set(this.gravityInput.x, this.gravityInput.y);
    this.compMat.uniforms.uPaletteBlend.value = this.paletteBlend;
    this.compMat.uniforms.uRevealAmount.value = this.revealVisualBlend;
    this.compMat.uniforms.uIsRedSuit.value = isRed ? 1.0 : 0.0;

    this.renderer.setRenderTarget(null);
    this.renderer.render(this.compScene, this.orthoCam);
  }

  _step(dt) {
    this._elapsed += dt;
    const t = this._elapsed;

    // Decay pointer wake smoothly
    if (this.pointerRipple.strength > 0.001) {
      this.pointerRipple.strength = Math.max(0, this.pointerRipple.strength - dt * 2.8);
    }

    if (this.isSelected && !this.isRevealing && this.showLockTell) {
      this.paletteBlend = Math.min(1, this.paletteBlend + dt * 0.42);
    } else if (!this.isSelected && !this.isRevealing) {
      this.paletteBlend = Math.max(0, this.paletteBlend - dt * 0.85);
    } else if (!this.showLockTell && !this.isRevealing) {
      this.paletteBlend = Math.max(0, this.paletteBlend - dt * 1.2);
    }

    if (this.isRevealing) {
      const targetVis = clamp((this.revealTimer - 0.6) / 1.5, 0, 1);
      this.revealVisualBlend = lerp(this.revealVisualBlend, targetVis, dt * 3.5);
    } else {
      this.revealVisualBlend = lerp(this.revealVisualBlend, 0, dt * 3.5);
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
    this.colAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;
    this.energyAttr.needsUpdate = true;
  }

  _stepAlienFluid(dt, t) {
    const N = this.count;
    const pos = this.positions;
    const vel = this.velocities;
    const col = this.colors;
    const sz = this.sizes;
    const en = this.energies;
    const bSz = this.baseSizes;
    const pT = this.particleT;
    const pPhase = this.particlePhase;

    const hx = this.boxHalfSize.x;
    const hy = this.boxHalfSize.y;
    const hz = this.boxHalfSize.z;
    const gW = this.gW;
    const gH = this.gH;
    const gD = this.gD;
    const slice = gW * gH;
    const invW = this.invCellW;
    const invH = this.invCellH;
    const invD = this.invCellD;

    // 1. Gravity from phone gyroscope or desktop cursor + subtle alien tide
    const at = t * 0.72;
    const gx = this.gravityInput.x * this.gravityMultiplier + Math.sin(at) * 1.4;
    const gy = this.gravityInput.y * this.gravityMultiplier + Math.cos(at * 0.78) * 1.1;
    const gz = this.gravityInput.z * this.gravityMultiplier + Math.sin(at * 0.52) * 0.9;

    // 2. Voxel density grid for true fluid pooling & incompressibility
    const density = this.density;
    const vIdx = this.voxelIndex;
    density.fill(0);

    for (let i = 0; i < N; i++) {
      const i3 = i * 3;
      const ix = clamp(((pos[i3] + hx) * invW) | 0, 0, gW - 1);
      const iy = clamp(((pos[i3 + 1] + hy) * invH) | 0, 0, gH - 1);
      const iz = clamp(((pos[i3 + 2] + hz) * invD) | 0, 0, gD - 1);
      const idx = ix + iy * gW + iz * slice;
      vIdx[i] = idx;
      density[idx] += 1;
    }

    // 3. Multi-octave divergence-free alien curl currents + cursor wake + pressure
    const swirlT1 = t * 0.55;
    const swirlT2 = t * 1.15;
    const dragFactor = Math.max(0.2, 1.0 - this.fluidDrag * dt);
    const maxSpd = this.maxSpeed;
    const maxSpd2 = maxSpd * maxSpd;
    const pressDt = this.pressureStrength * dt;
    const wallRepDt = this.wallRepulsion * dt;
    const wm = this.wallMargin;
    const blend = this.paletteBlend;
    const idleC = this._tmpIdle;
    const lockC = this._tmpLock;

    const ripStr = this.pointerRipple.strength;
    const ripX = this.pointerRipple.x;
    const ripY = this.pointerRipple.y;
    const ripVx = this.pointerRipple.vx;
    const ripVy = this.pointerRipple.vy;

    for (let i = 0; i < N; i++) {
      const i3 = i * 3;
      const i4 = i * 4;
      let px = pos[i3];
      let py = pos[i3 + 1];
      let pz = pos[i3 + 2];
      let vx = vel[i3];
      let vy = vel[i3 + 1];
      let vz = vel[i3 + 2];

      // Gravity pull
      vx += gx * dt;
      vy += gy * dt;
      vz += gz * dt;

      // Octave 1: large sweeping alien currents
      const f1x = px * 0.42;
      const f1y = py * 0.42;
      const f1z = pz * 0.42;
      let cx = Math.sin(f1y + swirlT1) + Math.cos(f1z - swirlT1 * 0.8);
      let cy = Math.sin(f1z + swirlT1 * 0.9) + Math.cos(f1x + swirlT1);
      let cz = Math.sin(f1x - swirlT1 * 0.7) + Math.cos(f1y + swirlT1 * 1.1);

      // Octave 2: finer organic tendrils & eddies
      const f2x = px * 1.15;
      const f2y = py * 1.15;
      const f2z = pz * 1.15;
      cx += 0.42 * (Math.cos(f2y * 1.2 - swirlT2) - Math.sin(f2z + swirlT2 * 0.7));
      cy += 0.42 * (Math.cos(f2z * 1.2 + swirlT2 * 0.8) - Math.sin(f2x - swirlT2));
      cz += 0.42 * (Math.cos(f2x * 1.2 + swirlT2) - Math.sin(f2y + swirlT2 * 0.9));

      vx += cx * 2.25 * dt;
      vy += cy * 2.25 * dt;
      vz += cz * 1.85 * dt;

      // Local cursor wake / swirl ripple on desktop
      if (ripStr > 0.02) {
        const dx = px - ripX;
        const dy = py - ripY;
        const d2 = dx * dx + dy * dy;
        if (d2 < 3.2) {
          const falloff = (1.0 - d2 / 3.2) * ripStr;
          vx += (ripVx * 1.3 - dy * 2.2) * falloff * dt;
          vy += (ripVy * 1.3 + dx * 2.2) * falloff * dt;
          vz += Math.sin(t * 4.0 + d2 * 2.0) * 1.8 * falloff * dt;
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
      if (ix < gW - 1) dpx += density[vi + 1];
      if (iy > 0) dpy -= density[vi - gW];
      if (iy < gH - 1) dpy += density[vi + gW];
      if (iz > 0) dpz -= density[vi - slice];
      if (iz < gD - 1) dpz += density[vi + slice];

      vx -= dpx * pressDt;
      vy -= dpy * pressDt;
      vz -= dpz * pressDt;

      // Smooth viscous drag & speed clamp
      vx *= dragFactor;
      vy *= dragFactor;
      vz *= dragFactor;

      const sp2 = vx * vx + vy * vy + vz * vz;
      let spd = Math.sqrt(sp2);
      if (sp2 > maxSpd2) {
        const s = maxSpd / spd;
        vx *= s;
        vy *= s;
        vz *= s;
        spd = maxSpd;
      }

      px += vx * dt;
      py += vy * dt;
      pz += vz * dt;

      // Elastic soft wall containment
      if (px < -hx + wm) vx += (-hx + wm - px) * wallRepDt;
      else if (px > hx - wm) vx += (hx - wm - px) * wallRepDt;
      if (py < -hy + wm) vy += (-hy + wm - py) * wallRepDt;
      else if (py > hy - wm) vy += (hy - wm - py) * wallRepDt;
      if (pz < -hz + wm) vz += (-hz + wm - pz) * wallRepDt;
      else if (pz > hz - wm) vz += (hz - wm - pz) * wallRepDt;

      px = clamp(px, -hx, hx);
      py = clamp(py, -hy, hy);
      pz = clamp(pz, -hz, hz);

      pos[i3] = px;
      pos[i3 + 1] = py;
      pos[i3 + 2] = pz;
      vel[i3] = vx;
      vel[i3 + 1] = vy;
      vel[i3 + 2] = vz;

      // Bioluminescent energy from speed + organic pulsing wave across space
      const wavePulse = 0.5 + 0.5 * Math.sin(px * 0.9 - py * 0.7 + t * 2.1 + pPhase[i] * 6.28);
      const speedEnergy = clamp((spd - 1.6) / 5.0, 0, 1);
      const energy = clamp(speedEnergy * 0.8 + wavePulse * 0.22, 0, 1);
      en[i] = lerp(en[i], energy, dt * 6.0);

      // Living breathing size
      const pt = pT[i];
      sz[i] = bSz[i] * (0.9 + 0.24 * wavePulse);

      // Alien iridescent color + optional locked aurora blend
      evalAlienIdleColor(pt, en[i], pPhase[i], t, idleC);
      if (blend > 0.001) {
        evalLockedColor(pt, t, pPhase[i], lockC);
        col[i4] = lerp(idleC[0], lockC[0], blend);
        col[i4 + 1] = lerp(idleC[1], lockC[1], blend);
        col[i4 + 2] = lerp(idleC[2], lockC[2], blend);
      } else {
        col[i4] = idleC[0];
        col[i4 + 1] = idleC[1];
        col[i4 + 2] = idleC[2];
      }
      col[i4 + 3] = lerp(col[i4 + 3], 0.84, dt * 4.0);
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
    const colorLerp = Math.min(1, dt * (0.9 + settle * 6.5));
    const wallRepDt = this.wallRepulsion * dt;
    const wm = this.wallMargin;
    const hx = this.boxHalfSize.x;
    const hy = this.boxHalfSize.y;
    const hz = this.boxHalfSize.z;

    const N = this.count;
    const tCount = this.targetCount;
    const pos = this.positions;
    const vel = this.velocities;
    const col = this.colors;
    const tCol = this.targetColors;
    const sz = this.sizes;
    const en = this.energies;
    const bSz = this.baseSizes;
    const pT = this.particleT;
    const pPhase = this.particlePhase;
    const tOrig = this.targetOrig;
    const nBord = this.nearestBorder;
    const isB = this.isBorder;
    const mig = this.migrationAmounts;

    for (let i = 0; i < N; i++) {
      const i3 = i * 3;
      const i4 = i * 4;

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
          tx = lerp(tx, nBord[i3], sm);
          ty = lerp(ty, nBord[i3 + 1], sm);
          tz = lerp(tz, nBord[i3 + 2], sm);
        }

        if (radialForce !== 0) {
          const rLen = Math.hypot(px, py, pz) + 0.0001;
          vx += (px / rLen) * radialForce * dt;
          vy += (py / rLen) * radialForce * dt;
          vz += (pz / rLen) * radialForce * dt;
        }

        const sx = px * 0.42;
        const sy = py * 0.42;
        const szp = pz * 0.42;
        const halfT = t * 0.55;
        const curlX = Math.sin(sy + halfT) + Math.cos(szp + halfT);
        const curlY = Math.sin(szp + halfT) + Math.cos(sx + halfT);
        const curlZ = Math.sin(sx + halfT) + Math.cos(sy + halfT);

        const dx = tx - px;
        const dy = ty - py;
        const dz = tz - pz;
        const dist = Math.hypot(dx, dy, dz);
        const distFade = clamp(dist / 2.0, 0, 1);
        const minTurb = border ? 0.012 : 0.065;
        const tScale = turbAmp * (minTurb + (1 - minTurb) * distFade) * dt;

        vx += curlX * tScale;
        vy += curlY * tScale;
        vz += curlZ * tScale;

        const k = border ? springK * 1.55 : springK;
        let ax = dx * k;
        let ay = dy * k;
        let az = dz * k;

        if (settle > 0.1) {
          const cLen = Math.hypot(curlX, curlY, curlZ) + 0.0001;
          const nx = curlX / cLen;
          const ny = curlY / cLen;
          const nz = curlZ / cLen;
          const swirlFactor = k * (border ? 0.14 : 0.34) * (1 - settle * 0.88);
          ax += (dy * nz - dz * ny) * swirlFactor;
          ay += (dz * nx - dx * nz) * swirlFactor;
          az += (dx * ny - dy * nx) * swirlFactor;
        }

        vx = (vx + ax * dt) * dampFactor;
        vy = (vy + ay * dt) * dampFactor;
        vz = (vz + az * dt) * dampFactor;

        const sp2 = vx * vx + vy * vy + vz * vz;
        let spd = Math.sqrt(sp2);
        if (sp2 > maxSpd2) {
          const s = maxSpd / spd;
          vx *= s;
          vy *= s;
          vz *= s;
          spd = maxSpd;
        }

        px += vx * dt;
        py += vy * dt;
        pz += vz * dt;

        if (px < -hx + wm) vx += (-hx + wm - px) * wallRepDt;
        else if (px > hx - wm) vx += (hx - wm - px) * wallRepDt;
        if (py < -hy + wm) vy += (-hy + wm - py) * wallRepDt;
        else if (py > hy - wm) vy += (hy - wm - py) * wallRepDt;
        if (pz < -hz + wm) vz += (-hz + wm - pz) * wallRepDt;
        else if (pz > hz - wm) vz += (hz - wm - pz) * wallRepDt;

        pos[i3] = clamp(px, -hx, hx);
        pos[i3 + 1] = clamp(py, -hy, hy);
        pos[i3 + 2] = clamp(pz, -hz, hz);
        vel[i3] = vx;
        vel[i3 + 1] = vy;
        vel[i3 + 2] = vz;

        // Uniformly crisp card sizing (reins in huge alien spores so pips/numbers stay razor sharp!)
        const cardBase = Math.min(bSz[i], 0.044);
        const targetSize = cardBase * (border ? 1.38 : 0.84);
        const speedShrink = clamp(spd / 14.0, 0, 1) * 0.35;
        sz[i] = lerp(sz[i], targetSize, Math.min(1, dt * 6.0)) * (1.0 - speedShrink);
        en[i] = lerp(en[i], clamp(spd / 8.0, 0, 1) + (border ? 0.25 : 0.0), dt * 6.0);

        let cr = tCol[i4];
        let cg = tCol[i4 + 1];
        let cb = tCol[i4 + 2];
        const ca = tCol[i4 + 3];

        // Luminous starlight shimmer along settled card
        if (rt > 2.1 && i % 5 === 0) {
          const tw = 0.70 + 0.30 * Math.sin(t * 16.0 + pT[i] * 90.0);
          cr *= tw;
          cg *= tw;
          cb *= tw;
        }

        // White-hot plasma streak while rushing into formation
        if (spd > 4.0) {
          const flash = clamp((spd - 4.0) / 8.0, 0, 1);
          cr = lerp(cr, 1.0, flash);
          cg = lerp(cg, 1.0, flash);
          cb = lerp(cb, 1.0, flash);
        }

        col[i4] = lerp(col[i4], cr, colorLerp);
        col[i4 + 1] = lerp(col[i4 + 1], cg, colorLerp);
        col[i4 + 2] = lerp(col[i4 + 2], cb, colorLerp);
        col[i4 + 3] = lerp(col[i4 + 3], ca, colorLerp);
      } else {
        // Keep ~1,000 subtle ambient alien background motes drifting softly in deep space
        const keepAmbient = i < tCount + 1000;
        if (!keepAmbient) {
          col[i4 + 3] = lerp(col[i4 + 3], 0, Math.min(1, dt * 3.5));
          continue;
        }
        const pt = pT[i];
        const ph = pPhase[i];
        pos[i3] += Math.sin(t * 0.4 + ph * 6.28) * 0.32 * dt;
        pos[i3 + 1] += Math.cos(t * 0.35 + pt * 6.28) * 0.28 * dt;
        pos[i3 + 2] = lerp(pos[i3 + 2], -1.2, dt * 0.8);
        sz[i] = lerp(sz[i], 0.025, dt * 3.0);
        en[i] = 0.1;
        col[i4] = lerp(col[i4], 0.08, dt * 2.0);
        col[i4 + 1] = lerp(col[i4 + 1], 0.25, dt * 2.0);
        col[i4 + 2] = lerp(col[i4 + 2], 0.42, dt * 2.0);
        col[i4 + 3] = lerp(col[i4 + 3], 0.28, dt * 2.0);
      }
    }

    // Subtle 3D holographic tilt camera parallax during reveal
    if (this.enableCamTilt) {
      const camT = clamp(rt / 2.6, 0, 1);
      const ease = camT * camT * (3 - 2 * camT);
      const targetX = clamp(this.gravityInput.x * 1.65, -1.45, 1.45) * ease + Math.sin(t * 0.55) * 0.28 * ease;
      const targetY = clamp(this.gravityInput.y * 1.15, -1.0, 1.0) * ease + Math.cos(t * 0.48) * 0.18 * ease;
      this.camera.position.x = lerp(this.camera.position.x, targetX, dt * 3.0);
      this.camera.position.y = lerp(this.camera.position.y, targetY, dt * 3.0);
      this.camera.position.z = lerp(this.camera.position.z, this.baseCamZ * 0.94, dt * 2.5);
      this.camera.lookAt(0, 0, 0);
    }
  }
}
