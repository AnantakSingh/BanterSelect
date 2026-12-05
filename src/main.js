import { FluidParticleEngine } from './fluidEngine.js';
import { SpeechMagicEngine } from './speechEngine.js';
import { SensorEngine } from './sensorEngine.js';
import { formatCardLabel } from './cardGenerator.js';

// ---- DOM Elements ----
const canvasContainer = document.getElementById('canvas-container');
const secretTrigger = document.getElementById('secret-trigger');

const drawer = document.getElementById('magician-drawer');
const closeDrawerBtn = document.getElementById('close-drawer-btn');

const statPhase = document.getElementById('stat-phase');
const statCard = document.getElementById('stat-card');
const statMic = document.getElementById('stat-mic');
const statSensors = document.getElementById('stat-sensors');

const windowPendingLabel = document.getElementById('window-pending-label');
const windowTimerLabel = document.getElementById('window-timer-label');
const windowBarFill = document.getElementById('window-bar-fill');
const transcriptBox = document.getElementById('transcript-box');

const btnToggleMic = document.getElementById('btn-toggle-mic');
const btnSimShake = document.getElementById('btn-sim-shake');
const btnFullscreen = document.getElementById('btn-fullscreen');
const btnReset = document.getElementById('btn-reset');

const simSpeechForm = document.getElementById('sim-speech-form');
const simSpeechInput = document.getElementById('sim-speech-input');

const forceValueSelect = document.getElementById('force-value');
const forceSuitSelect = document.getElementById('force-suit');
const btnForceLock = document.getElementById('btn-force-lock');

const settingRevealMode = document.getElementById('setting-reveal-mode');
const settingLockTell = document.getElementById('setting-lock-tell');
const settingAllowGood = document.getElementById('setting-allow-good');
const settingCamTilt = document.getElementById('setting-cam-tilt');
const settingTimeWindow = document.getElementById('setting-time-window');
const valTimeWindow = document.getElementById('val-time-window');
const settingShakeThresh = document.getElementById('setting-shake-thresh');
const valShakeThresh = document.getElementById('val-shake-thresh');

const keywordEditor = document.getElementById('keyword-editor');
const btnResetKeywords = document.getElementById('btn-reset-keywords');

// ---- App State ----
const state = {
  phase: 'IDLE', // 'IDLE' | 'LOCKED' | 'REVEALED'
  lockedValue: null,
  lockedSuit: null,
  revealMode: 'full',
  gestureUnlocked: false,
};

// ---- Initialize Engines Immediately (No Splash / Straight Into Trick) ----
const fluid = new FluidParticleEngine(canvasContainer);
fluid.start();

const speech = new SpeechMagicEngine({
  onLock: ({ value, suit }) => {
    lockCard(value, suit);
  },
  onPendingChange: () => {
    refreshWindowUI();
  },
  onTranscript: (text) => {
    transcriptBox.textContent = text;
  },
  onStatusChange: (status) => {
    statMic.textContent = status;
    btnToggleMic.textContent = speech.shouldListen ? 'Stop Mic' : 'Start Mic';
  },
});

const sensors = new SensorEngine({
  onGravity: (gx, gy, gz) => {
    fluid.setGravity(gx, gy, gz);
  },
  onPointerWake: (nx, ny, vx, vy) => {
    fluid.setPointerWake(nx, ny, vx, vy);
  },
  onShake: () => {
    handleShake();
  },
  onStatusChange: (status) => {
    statSensors.textContent = status;
  },
});

// Bind cursor & non-gated sensors immediately on load!
sensors.bindListeners();

// Try starting speech recognition immediately (works automatically on Android/Desktop if permitted)
if (speech.supported) {
  speech.start();
} else {
  statMic.textContent = 'UNSUPPORTED';
}

function lockPortraitSafe() {
  try {
    if (screen.orientation && typeof screen.orientation.lock === 'function') {
      screen.orientation.lock('portrait-primary').catch(() => {
        screen.orientation.lock('portrait').catch(() => {});
      });
    }
  } catch {
    // Not supported on desktop or iOS Safari
  }
}

function requestFullscreenSafe() {
  const el = document.documentElement;
  if (document.fullscreenElement || document.webkitFullscreenElement) {
    lockPortraitSafe();
    return;
  }
  try {
    if (el.requestFullscreen) {
      el.requestFullscreen({ navigationUI: 'hide' })
        .then(() => lockPortraitSafe())
        .catch(() => {});
    } else if (el.webkitRequestFullscreen) {
      el.webkitRequestFullscreen();
      lockPortraitSafe();
    }
  } catch {
    // Ignore on browsers that disallow fullscreen
  }
}

document.addEventListener('fullscreenchange', () => {
  if (document.fullscreenElement) {
    lockPortraitSafe();
  }
});

// Try locking immediately (works in installed Android PWAs)
lockPortraitSafe();

function toggleFullscreen() {
  if (document.fullscreenElement || document.webkitFullscreenElement) {
    try {
      if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
      else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
    } catch {
      // Ignore
    }
  } else {
    requestFullscreenSafe();
  }
}

// Silently unlock iOS motion/gyro permissions & mic on first touch,
// and request native fullscreen on `click` (required by Android Chrome user-activation rules)
async function silentUnlockOnFirstGesture() {
  if (state.gestureUnlocked) return;
  state.gestureUnlocked = true;

  await sensors.requestPermissionsAndStart();

  if (speech.supported && !speech.isListening) {
    speech.start();
  }
}

window.addEventListener(
  'pointerdown',
  (e) => {
    if (e.target.closest('#magician-drawer')) return;
    silentUnlockOnFirstGesture();
  },
  { passive: true }
);

window.addEventListener('click', (e) => {
  if (e.target.closest('#magician-drawer')) return;
  silentUnlockOnFirstGesture();
  if (!document.fullscreenElement && !document.webkitFullscreenElement) {
    requestFullscreenSafe();
  }
});

// ---- Core Trick State Machine ----
function lockCard(value, suit) {
  if (state.phase === 'REVEALED') return;
  state.phase = 'LOCKED';
  state.lockedValue = value;
  state.lockedSuit = suit;

  speech.setLocked(true);
  fluid.setSelected(true);
  updateStatusUI();
}

function handleShake() {
  if (state.phase === 'LOCKED' && state.lockedValue && state.lockedSuit) {
    state.phase = 'REVEALED';
    fluid.revealCard(state.lockedValue, state.lockedSuit, state.revealMode);
    updateStatusUI();
  } else if (state.phase === 'IDLE') {
    fluid.triggerScatterBurst(10.5);
  }
}

function toggleRevealMode() {
  if (state.phase !== 'REVEALED' || !state.lockedValue || !state.lockedSuit) return;
  state.revealMode = state.revealMode === 'full' ? 'emblem' : 'full';
  settingRevealMode.value = state.revealMode;
  fluid.revealCard(state.lockedValue, state.lockedSuit, state.revealMode);
}

function resetTrick() {
  state.phase = 'IDLE';
  state.lockedValue = null;
  state.lockedSuit = null;
  speech.reset();
  fluid.reset();
  updateStatusUI();
}

// ---- UI Updates ----
function updateStatusUI() {
  statPhase.textContent = state.phase;
  statPhase.className = 'stat-v ' + (
    state.phase === 'LOCKED'
      ? 'badge-locked'
      : state.phase === 'REVEALED'
        ? 'badge-revealed'
        : 'badge-idle'
  );

  if (state.lockedValue && state.lockedSuit) {
    statCard.textContent = formatCardLabel(state.lockedValue, state.lockedSuit);
  } else {
    statCard.textContent = '\u2014';
  }
  refreshWindowUI();
}

function refreshWindowUI() {
  const info = speech.getPendingInfo();
  windowPendingLabel.textContent = info.label;
  windowTimerLabel.textContent = info.active ? `${(info.remainingMs / 1000).toFixed(1)}s` : '0.0s';
  windowBarFill.style.width = `${Math.round(info.progress * 100)}%`;
}

// Only run countdown UI updates while drawer is actually open (zero overhead during stage performance!)
let drawerInterval = null;
function setDrawerOpen(open) {
  drawer.classList.toggle('open', open);
  drawer.setAttribute('aria-hidden', open ? 'false' : 'true');
  if (open) {
    refreshWindowUI();
    if (!drawerInterval) {
      drawerInterval = setInterval(refreshWindowUI, 80);
    }
  } else if (drawerInterval) {
    clearInterval(drawerInterval);
    drawerInterval = null;
  }
}

closeDrawerBtn.addEventListener('click', () => setDrawerOpen(false));

// ---- Build Editable Keyword Grid ----
const RANK_ORDER = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUIT_META = [
  { code: 'C', label: '\u2663', cls: 'suit-black' },
  { code: 'H', label: '\u2665', cls: 'suit-red' },
  { code: 'S', label: '\u2660', cls: 'suit-black' },
  { code: 'D', label: '\u2666', cls: 'suit-red' },
];

function renderKeywordEditor() {
  keywordEditor.innerHTML = '';

  for (const rank of RANK_ORDER) {
    const item = document.createElement('div');
    item.className = 'kw-item';
    const badge = document.createElement('span');
    badge.className = 'kw-badge';
    badge.textContent = rank;

    const input = document.createElement('input');
    input.className = 'kw-input';
    input.type = 'text';
    input.value = speech.valueKeywords[rank] || '';
    input.addEventListener('change', () => {
      speech.setKeyword('value', rank, input.value);
      input.value = speech.valueKeywords[rank];
    });

    item.append(badge, input);
    keywordEditor.appendChild(item);
  }

  for (const suit of SUIT_META) {
    const item = document.createElement('div');
    item.className = 'kw-item';
    const badge = document.createElement('span');
    badge.className = `kw-badge ${suit.cls}`;
    badge.textContent = suit.label;

    const input = document.createElement('input');
    input.className = 'kw-input';
    input.type = 'text';
    input.value = speech.suitKeywords[suit.code] || '';
    input.addEventListener('change', () => {
      speech.setKeyword('suit', suit.code, input.value);
      input.value = speech.suitKeywords[suit.code];
    });

    item.append(badge, input);
    keywordEditor.appendChild(item);
  }
}

renderKeywordEditor();

// ---- Secret Top-Left Long-Press ----
let longPressTimer = null;
const startLongPress = (e) => {
  e.stopPropagation();
  clearTimeout(longPressTimer);
  longPressTimer = setTimeout(() => {
    setDrawerOpen(!drawer.classList.contains('open'));
  }, 1050);
};
const cancelLongPress = () => clearTimeout(longPressTimer);

secretTrigger.addEventListener('pointerdown', startLongPress);
secretTrigger.addEventListener('pointerup', cancelLongPress);
secretTrigger.addEventListener('pointerleave', cancelLongPress);
secretTrigger.addEventListener('pointercancel', cancelLongPress);

// ---- Secret Stage Tap Gestures (Double-Tap Mode Toggle, Triple-Tap Reset) ----
let tapCount = 0;
let lastTapTime = 0;
let doubleTapActionTimer = null;

canvasContainer.addEventListener('pointerdown', (e) => {
  if (drawer.classList.contains('open')) return;
  if (e.clientX < 68 && e.clientY < 68) return;

  speech.ensureAwake();

  const now = performance.now();
  if (now - lastTapTime < 420) {
    tapCount++;
  } else {
    tapCount = 1;
  }
  lastTapTime = now;

  clearTimeout(doubleTapActionTimer);

  if (tapCount >= 3) {
    tapCount = 0;
    resetTrick();
    return;
  }

  if (tapCount === 2 && state.phase === 'REVEALED') {
    doubleTapActionTimer = setTimeout(() => {
      if (tapCount === 2) {
        toggleRevealMode();
      }
      tapCount = 0;
    }, 280);
  }
});

// ---- Keyboard Shortcuts for Desktop Practice ----
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  const key = e.key.toLowerCase();
  if (key === 'm') {
    setDrawerOpen(!drawer.classList.contains('open'));
  } else if (key === 'f') {
    toggleFullscreen();
  } else if (e.code === 'Space') {
    e.preventDefault();
    handleShake();
  } else if (key === 'r') {
    resetTrick();
  } else if (key === 't' && state.phase === 'REVEALED') {
    toggleRevealMode();
  }
});

// ---- Drawer Controls ----
btnToggleMic.addEventListener('click', () => {
  if (speech.shouldListen) {
    speech.stop();
  } else {
    speech.start();
  }
});

btnSimShake.addEventListener('click', () => {
  handleShake();
});

btnFullscreen?.addEventListener('click', () => {
  toggleFullscreen();
});

btnReset.addEventListener('click', () => {
  resetTrick();
});

simSpeechForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const phrase = simSpeechInput.value.trim();
  if (!phrase) return;
  speech.simulateSpeech(phrase);
  simSpeechInput.value = '';
});

document.querySelectorAll('.chip[data-phrase]').forEach((chip) => {
  chip.addEventListener('click', () => {
    speech.simulateSpeech(chip.dataset.phrase);
  });
});

btnForceLock.addEventListener('click', () => {
  if (state.phase === 'REVEALED') resetTrick();
  lockCard(forceValueSelect.value, forceSuitSelect.value);
});

settingRevealMode.addEventListener('change', () => {
  state.revealMode = settingRevealMode.value;
  if (state.phase === 'REVEALED' && state.lockedValue && state.lockedSuit) {
    fluid.revealCard(state.lockedValue, state.lockedSuit, state.revealMode);
  }
});

settingLockTell.addEventListener('change', () => {
  fluid.setLockTellEnabled(settingLockTell.checked);
});

settingAllowGood.addEventListener('change', () => {
  speech.setAllowGoodAlias(settingAllowGood.checked);
});

settingCamTilt.addEventListener('change', () => {
  fluid.setCameraTiltEnabled(settingCamTilt.checked);
});

settingTimeWindow.addEventListener('input', () => {
  const v = parseFloat(settingTimeWindow.value);
  valTimeWindow.textContent = `${v.toFixed(1)}s`;
  speech.setTimeWindowSeconds(v);
});

settingShakeThresh.addEventListener('input', () => {
  const v = parseFloat(settingShakeThresh.value);
  valShakeThresh.textContent = `${v.toFixed(1)} m/s\u00B2`;
  sensors.setShakeThreshold(v);
});

btnResetKeywords.addEventListener('click', () => {
  speech.resetKeywordsToDefaults();
  renderKeywordEditor();
});

updateStatusUI();
