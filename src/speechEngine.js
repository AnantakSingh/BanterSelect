/**
 * Voice Keyword Engine with Strict 3-Second Sliding Window
 *
 * Cross-platform Web Speech API wrapper (iOS Safari + Android Chrome + Desktop Chrome/Edge)
 * with interim-result deduplication so a codeword is timestamped ONCE when spoken,
 * expires cleanly after `timeWindowMs` (default 3000ms), and locks the card ONLY when
 * both a value code and a suit code are spoken within the window (in either order).
 */

export const DEFAULT_VALUE_KEYWORDS = {
  A: 'awesome',
  '2': 'terrific',
  '3': 'thrilling',
  '4': 'fancy',
  '5': 'fantastic',
  '6': 'silly',
  '7': 'simple',
  '8': 'extraordinary',
  '9': 'new',
  '10': 'interesting',
  J: 'great',
  Q: 'weird',
  K: 'clever',
};

export const DEFAULT_SUIT_KEYWORDS = {
  C: 'card',
  H: 'hack',
  S: 'sorcery',
  D: 'technology',
};

const STORAGE_KEY = 'banter_select_keywords_v1';

export class SpeechMagicEngine {
  constructor(callbacks = {}) {
    this.onLock = callbacks.onLock || (() => {});
    this.onPendingChange = callbacks.onPendingChange || (() => {});
    this.onTranscript = callbacks.onTranscript || (() => {});
    this.onStatusChange = callbacks.onStatusChange || (() => {});

    this.timeWindowMs = 3000;
    this.allowGoodAlias = false;

    const saved = this._loadKeywords();
    this.valueKeywords = { ...DEFAULT_VALUE_KEYWORDS, ...(saved?.values || {}) };
    this.suitKeywords = { ...DEFAULT_SUIT_KEYWORDS, ...(saved?.suits || {}) };

    // State machine
    this.locked = false;
    this.pendingValue = null;
    this.pendingValueTime = 0;
    this.pendingValueWord = '';
    this.pendingSuit = null;
    this.pendingSuitTime = 0;
    this.pendingSuitWord = '';
    this._expiryTimer = null;

    // Web Speech API state
    this.SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition || null;
    this.supported = Boolean(this.SpeechRecognition);
    this.recognition = null;
    this.shouldListen = false;
    this.isListening = false;
    this._sessionId = 0;
    this._consumedKeys = new Set();
    this._restartTimeout = null;
    this._consecutiveErrors = 0;
  }

  _loadKeywords() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  saveKeywords() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ values: this.valueKeywords, suits: this.suitKeywords })
      );
    } catch {
      // Ignore storage quota errors in private browsing
    }
  }

  resetKeywordsToDefaults() {
    this.valueKeywords = { ...DEFAULT_VALUE_KEYWORDS };
    this.suitKeywords = { ...DEFAULT_SUIT_KEYWORDS };
    this.saveKeywords();
  }

  setKeyword(kind, code, word) {
    const cleaned = String(word || '').trim().toLowerCase();
    if (!cleaned) return;
    if (kind === 'value') this.valueKeywords[code] = cleaned;
    else this.suitKeywords[code] = cleaned;
    this.saveKeywords();
  }

  setTimeWindowSeconds(sec) {
    this.timeWindowMs = Math.max(500, Math.round(sec * 1000));
  }

  setAllowGoodAlias(allow) {
    this.allowGoodAlias = Boolean(allow);
  }

  setLocked(locked) {
    this.locked = locked;
    if (locked) {
      this._clearPending(false);
    }
  }

  reset() {
    this.locked = false;
    this._clearPending(true);
    this._consumedKeys.clear();
  }

  /**
   * Returns current pending state & remaining ms for UI countdown bar.
   */
  getPendingInfo(now = performance.now()) {
    if (this.locked) {
      return { active: false, remainingMs: 0, progress: 0, label: 'Card locked (hidden until shake)' };
    }
    const hasV = Boolean(this.pendingValue);
    const hasS = Boolean(this.pendingSuit);
    if (!hasV && !hasS) {
      return { active: false, remainingMs: 0, progress: 0, label: 'Listening for value or suit code...' };
    }
    const anchor = hasV ? this.pendingValueTime : this.pendingSuitTime;
    const elapsed = now - anchor;
    const remaining = Math.max(0, this.timeWindowMs - elapsed);
    if (remaining <= 0) {
      this._clearPending(true);
      return { active: false, remainingMs: 0, progress: 0, label: 'Window expired — listening again...' };
    }
    const label = hasV
      ? `Caught Value "${this.pendingValueWord}" (${this.pendingValue}) — waiting for suit...`
      : `Caught Suit "${this.pendingSuitWord}" (${this.pendingSuit}) — waiting for value...`;

    return {
      active: true,
      remainingMs: remaining,
      progress: remaining / this.timeWindowMs,
      label,
    };
  }

  start() {
    if (!this.supported) {
      this.onStatusChange('UNSUPPORTED');
      return false;
    }
    this.shouldListen = true;
    this._consecutiveErrors = 0;
    this._startSession();
    return true;
  }

  stop() {
    this.shouldListen = false;
    clearTimeout(this._restartTimeout);
    if (this.recognition) {
      try {
        this.recognition.onend = null;
        this.recognition.stop();
      } catch {
        // Ignore
      }
      this.recognition = null;
    }
    this.isListening = false;
    this.onStatusChange('OFF');
  }

  /**
   * iOS Safari sometimes pauses continuous SpeechRecognition after silence;
   * calling this gently on a touch event wakes it back up if desired.
   */
  ensureAwake() {
    if (this.shouldListen && !this.isListening && !this.locked && this.supported) {
      this._startSession();
    }
  }

  _startSession() {
    if (!this.supported || !this.shouldListen) return;
    clearTimeout(this._restartTimeout);

    if (this.recognition) {
      try {
        this.recognition.onend = null;
        this.recognition.abort();
      } catch {
        // Ignore
      }
    }

    const rec = new this.SpeechRecognition();
    rec.lang = 'en-US';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 3;

    const mySession = ++this._sessionId;
    this._consumedKeys.clear();

    rec.onstart = () => {
      if (mySession !== this._sessionId) return;
      this.isListening = true;
      this._consecutiveErrors = 0;
      this.onStatusChange('LISTENING');
    };

    rec.onresult = (event) => {
      if (mySession !== this._sessionId) return;
      let displayLine = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        if (!res || !res[0]) continue;
        displayLine = res[0].transcript;

        // Check up to 3 recognition alternatives for better codeword catch accuracy
        const altCount = Math.min(res.length, 3);
        for (let a = 0; a < altCount; a++) {
          const altText = res[a]?.transcript || '';
          if (altText) {
            this._scanTranscript(altText, `${mySession}:${i}`);
          }
        }
      }
      if (displayLine) {
        this.onTranscript(displayLine);
      }
    };

    rec.onerror = (event) => {
      if (mySession !== this._sessionId) return;
      const err = event?.error || 'unknown';
      if (err === 'not-allowed' || err === 'service-not-allowed') {
        this.shouldListen = false;
        this.isListening = false;
        this.onStatusChange('DENIED');
        return;
      }
      // Transient errors like "no-speech", "aborted", "network" -> allow restart in onend
      this._consecutiveErrors++;
      if (err !== 'no-speech') {
        this.onStatusChange(`RETRY (${err})`);
      }
    };

    rec.onend = () => {
      if (mySession !== this._sessionId) return;
      this.isListening = false;
      if (!this.shouldListen) {
        this.onStatusChange('OFF');
        return;
      }
      const delay = Math.min(250 + this._consecutiveErrors * 350, 2200);
      this.onStatusChange('RESTARTING');
      this._restartTimeout = setTimeout(() => {
        if (this.shouldListen) this._startSession();
      }, delay);
    };

    this.recognition = rec;
    try {
      rec.start();
    } catch {
      this._restartTimeout = setTimeout(() => {
        if (this.shouldListen) this._startSession();
      }, 600);
    }
  }

  /**
   * Process manual/simulated banter phrase (works identically to live speech!).
   */
  simulateSpeech(phrase) {
    const text = String(phrase || '').trim();
    if (!text) return;
    this.onTranscript(`[Test] ${text}`);
    const simKey = `sim:${Date.now()}:${Math.random()}`;
    this._scanTranscript(text, simKey);
  }

  _scanTranscript(rawText, utteranceKey) {
    if (this.locked) return;

    const now = performance.now();
    // Prune expired pending codeword before checking new tokens
    this._pruneExpired(now);

    const words = rawText
      .toLowerCase()
      .replace(/[^a-z0-9'\s-]/g, ' ')
      .split(/\s+/)
      .filter(Boolean);

    for (let wIdx = 0; wIdx < words.length; wIdx++) {
      if (this.locked) return;
      const word = words[wIdx];

      // Match Value codeword
      const matchedVal = this._matchValueWord(word);
      if (matchedVal) {
        const tokenKey = `${utteranceKey}:V:${wIdx}:${matchedVal}`;
        if (!this._consumedKeys.has(tokenKey)) {
          this._consumedKeys.add(tokenKey);
          this._registerCatch('value', matchedVal, word, performance.now());
        }
      }

      // Match Suit codeword
      const matchedSuit = this._matchSuitWord(word);
      if (matchedSuit) {
        const tokenKey = `${utteranceKey}:S:${wIdx}:${matchedSuit}`;
        if (!this._consumedKeys.has(tokenKey)) {
          this._consumedKeys.add(tokenKey);
          this._registerCatch('suit', matchedSuit, word, performance.now());
        }
      }
    }
  }

  _matchValueWord(word) {
    for (const [rank, kw] of Object.entries(this.valueKeywords)) {
      if (!kw) continue;
      if (word === kw || (kw.length >= 5 && word.startsWith(kw))) {
        return rank;
      }
    }
    if (this.allowGoodAlias && word === 'good') {
      return 'J';
    }
    return null;
  }

  _matchSuitWord(word) {
    for (const [suit, kw] of Object.entries(this.suitKeywords)) {
      if (!kw) continue;
      // Match exact word or simple plural (e.g. card/cards, hack/hacks)
      if (word === kw || word === `${kw}s`) {
        return suit;
      }
    }
    return null;
  }

  _registerCatch(kind, code, word, now) {
    if (this.locked) return;
    this._pruneExpired(now);

    if (kind === 'value') {
      this.pendingValue = code;
      this.pendingValueTime = now;
      this.pendingValueWord = word;
    } else {
      this.pendingSuit = code;
      this.pendingSuitTime = now;
      this.pendingSuitWord = word;
    }

    // Check if both value and suit are caught within the strict 3-second window
    if (this.pendingValue && this.pendingSuit) {
      const gap = Math.abs(this.pendingValueTime - this.pendingSuitTime);
      if (gap <= this.timeWindowMs) {
        const finalValue = this.pendingValue;
        const finalSuit = this.pendingSuit;
        this.locked = true;
        this._clearPending(false);
        this.onLock({ value: finalValue, suit: finalSuit, gapMs: Math.round(gap) });
        return;
      }
    }

    // Only one half caught so far — arm strict 3-second expiry timer
    this._armExpiryTimer();
    this.onPendingChange(this.getPendingInfo(now));
  }

  _pruneExpired(now) {
    let changed = false;
    if (this.pendingValue && now - this.pendingValueTime > this.timeWindowMs) {
      this.pendingValue = null;
      this.pendingValueTime = 0;
      this.pendingValueWord = '';
      changed = true;
    }
    if (this.pendingSuit && now - this.pendingSuitTime > this.timeWindowMs) {
      this.pendingSuit = null;
      this.pendingSuitTime = 0;
      this.pendingSuitWord = '';
      changed = true;
    }
    if (changed) {
      this.onPendingChange(this.getPendingInfo(now));
    }
  }

  _armExpiryTimer() {
    clearTimeout(this._expiryTimer);
    this._expiryTimer = setTimeout(() => {
      if (!this.locked) {
        this._clearPending(true);
      }
    }, this.timeWindowMs + 30);
  }

  _clearPending(notify = true) {
    clearTimeout(this._expiryTimer);
    this._expiryTimer = null;
    this.pendingValue = null;
    this.pendingValueTime = 0;
    this.pendingValueWord = '';
    this.pendingSuit = null;
    this.pendingSuitTime = 0;
    this.pendingSuitWord = '';
    if (notify) {
      this.onPendingChange(this.getPendingInfo());
    }
  }
}
