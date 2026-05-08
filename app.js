/* ============================================================
   Gym Timer — App Logic
   Estados: IDLE → WARMUP → IDLE → WORK ↔ REST(min)→READY → WORK ...
   Persistencia local en localStorage.
   ============================================================ */

(() => {
  'use strict';

  // ---------- DOM helpers ----------
  const $  = (sel, ctx = document) => ctx.querySelector(sel);
  const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));

  // ---------- Format helpers ----------
  const pad = (n) => String(n).padStart(2, '0');
  const fmtMS = (ms) => {
    if (ms < 0) ms = 0;
    const totalSec = Math.floor(ms / 1000);
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${pad(m)}:${pad(s)}`;
  };
  const fmtMSdec = (ms) => {
    if (ms < 0) ms = 0;
    const totalSec = Math.floor(ms / 100) / 10;
    const m = Math.floor(totalSec / 60);
    const s = (totalSec % 60).toFixed(1).padStart(4, '0');
    return `${pad(m)}:${s}`;
  };

  // ---------- Persisted settings ----------
  const SETTINGS_KEY = 'gymtimer.settings.v1';
  const SESSION_KEY  = 'gymtimer.session.v1';

  const defaultSettings = {
    restSec: 120,        // 2 min mínimo
    warmupSec: 420,      // 7 min default
    sound: true,
    vibrate: true,
  };

  let settings = loadJSON(SETTINGS_KEY, defaultSettings);
  let session  = loadJSON(SESSION_KEY, defaultSession());

  function defaultSession() {
    return {
      sets: [],            // [{idx, workMs, restMs, restMinSec, overflow}]
      totalWorkMs: 0,
      totalRestMs: 0,
      sessionStart: null,  // ms timestamp
    };
  }

  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return { ...fallback };
      return { ...fallback, ...JSON.parse(raw) };
    } catch { return { ...fallback }; }
  }
  function save() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
      localStorage.setItem(SESSION_KEY,  JSON.stringify(session));
    } catch {}
  }

  // ---------- App State Machine ----------
  const State = Object.freeze({
    IDLE:    'idle',
    WARMUP:  'warmup',
    WORK:    'work',
    REST:    'rest',     // resting, but min not met yet
    READY:   'ready',    // resting overflow, can start next set
  });

  let appState = State.IDLE;

  // Phase trackers (timestamps)
  let phaseStart   = 0;        // Date.now() when current phase started
  let phaseAccum   = 0;        // total ms in current phase (for live render)
  let warmupEndAt  = 0;
  let restMinSec   = settings.restSec;

  // ---------- DOM refs ----------
  const totalTimeEl   = $('#totalTime');
  const metaWorkEl    = $('#metaWork');
  const metaRestEl    = $('#metaRest');
  const metaSetsEl    = $('#metaSets');

  const warmupCard    = $('#warmupCard');
  const warmupRing    = $('#warmupRing');
  const warmupProgress= $('#warmupProgress');
  const warmupTimeEl  = $('#warmupTime');
  const warmupPill    = $('#warmupPill');
  const warmupStartBtn= $('#warmupStartBtn');
  const warmupResetBtn= $('#warmupResetBtn');

  const workoutCard   = $('#workoutCard');
  const statePill     = $('#statePill');
  const bigTimeEl     = $('#bigTime');
  const phaseLabelEl  = $('#phaseLabel');

  const restBarWrap   = $('#restBarWrap');
  const restBarFill   = $('#restBarFill');
  const restBarText   = $('#restBarText');
  const restOverflowEl= $('#restOverflow');

  const actionBtn     = $('#actionBtn');
  const actionBtnLabel= $('#actionBtnLabel');
  const actionBtnSub  = $('#actionBtnSub');

  const historyList   = $('#historyList');
  const clearHistBtn  = $('#clearHistoryBtn');
  const resetSessionBtn = $('#resetSessionBtn');

  // Settings modal
  const settingsBtn   = $('#settingsBtn');
  const settingsModal = $('#settingsModal');
  const restValueEl   = $('#restValue');
  const soundToggle   = $('#soundToggle');
  const vibrateToggle = $('#vibrateToggle');

  // Toast
  const toastEl = $('#toast');

  // ---------- Audio (simple beep) ----------
  let audioCtx = null;
  function beep(freq = 660, dur = 0.18, vol = 0.06) {
    if (!settings.sound) return;
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = 'sine';
      o.frequency.value = freq;
      g.gain.value = vol;
      o.connect(g); g.connect(audioCtx.destination);
      o.start();
      g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + dur);
      o.stop(audioCtx.currentTime + dur + 0.02);
    } catch {}
  }
  function chimeReady() {
    beep(523, .12); setTimeout(() => beep(784, .18), 130);
  }
  function vibrate(pattern) {
    if (!settings.vibrate) return;
    try { navigator.vibrate?.(pattern); } catch {}
  }

  // ---------- Toast ----------
  let toastTimer;
  function toast(msg, ms = 1800) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms);
  }

  // ---------- Timer loop ----------
  let rafId = null;
  function loop() {
    const now = Date.now();

    // Total session time = sum of work + rest accumulators (live)
    const liveExtra = computeLiveExtra(now);
    const totalWork = session.totalWorkMs + liveExtra.work;
    const totalRest = session.totalRestMs + liveExtra.rest;

    totalTimeEl.textContent = fmtMS(totalWork + totalRest);
    metaWorkEl.textContent  = fmtMS(totalWork);
    metaRestEl.textContent  = fmtMS(totalRest);

    if (appState === State.WARMUP) {
      const remaining = Math.max(0, warmupEndAt - now);
      warmupTimeEl.textContent = fmtMS(remaining);
      const total = settings.warmupSec * 1000;
      const elapsed = total - remaining;
      const ratio = Math.min(1, elapsed / total);
      const C = 326.7;
      warmupProgress.style.strokeDashoffset = String(C * (1 - ratio));
      if (remaining <= 10_000 && remaining > 0) warmupRing.classList.add('warning');
      if (remaining <= 0) finishWarmup();
    } else if (appState === State.WORK) {
      const ms = now - phaseStart;
      bigTimeEl.textContent = fmtMSdec(ms);
    } else if (appState === State.REST || appState === State.READY) {
      const ms = now - phaseStart;
      bigTimeEl.textContent = fmtMSdec(ms);
      const minMs = restMinSec * 1000;
      const ratio = Math.min(1, ms / minMs);
      restBarFill.style.width = `${(ratio * 100).toFixed(2)}%`;
      restBarText.textContent = `${fmtMS(ms)} / ${fmtMS(minMs)}`;
      if (ms >= minMs) {
        if (appState === State.REST) transitionRestToReady();
        const over = ms - minMs;
        restOverflowEl.textContent = `+${fmtMS(over)} extra`;
      } else {
        restOverflowEl.textContent = '';
      }
    }

    rafId = requestAnimationFrame(loop);
  }

  function computeLiveExtra(now) {
    if (appState === State.WORK) return { work: now - phaseStart, rest: 0 };
    if (appState === State.REST || appState === State.READY) return { work: 0, rest: now - phaseStart };
    return { work: 0, rest: 0 };
  }

  function startLoop() {
    if (rafId == null) rafId = requestAnimationFrame(loop);
  }

  // ---------- Warmup ----------
  function startWarmup() {
    if (appState !== State.IDLE) return;
    appState = State.WARMUP;
    if (!session.sessionStart) session.sessionStart = Date.now();
    warmupEndAt = Date.now() + settings.warmupSec * 1000;
    warmupRing.classList.remove('warning', 'done');
    warmupPill.textContent = 'En curso';
    warmupPill.classList.add('active');
    warmupStartBtn.disabled = true;
    warmupResetBtn.disabled = false;
    warmupResetBtn.textContent = 'Cancelar';
    toast('Calentamiento iniciado');
    save();
  }
  function finishWarmup() {
    appState = State.IDLE;
    warmupRing.classList.remove('warning');
    warmupRing.classList.add('done');
    warmupPill.textContent = '¡Listo!';
    warmupPill.classList.remove('active');
    warmupPill.classList.add('ready');
    warmupTimeEl.textContent = '00:00';
    warmupProgress.style.strokeDashoffset = '0';
    warmupStartBtn.disabled = false;
    warmupResetBtn.disabled = false;
    warmupResetBtn.textContent = 'Reiniciar';
    chimeReady();
    vibrate([120, 60, 120]);
    toast('Calentamiento listo. ¡A entrenar!');
    refreshUI();
  }
  function resetWarmup() {
    appState = State.IDLE;
    warmupRing.classList.remove('warning', 'done');
    warmupPill.textContent = 'Listo';
    warmupPill.classList.remove('active', 'ready');
    warmupTimeEl.textContent = fmtMS(settings.warmupSec * 1000);
    warmupProgress.style.strokeDashoffset = '326.7';
    warmupStartBtn.disabled = false;
    warmupResetBtn.disabled = true;
    warmupResetBtn.textContent = 'Reiniciar';
  }

  // ---------- Workout state transitions ----------
  function startWork() {
    if (appState === State.WORK) return;
    // If currently resting, finalize that rest segment first
    if (appState === State.REST || appState === State.READY) finalizeRest();

    appState = State.WORK;
    phaseStart = Date.now();
    if (!session.sessionStart) session.sessionStart = Date.now();
    refreshUI();
    beep(660, .1);
    vibrate(40);
  }

  function endWork() {
    if (appState !== State.WORK) return;
    const ms = Date.now() - phaseStart;
    // push pending set; rest is filled when next start (or session end) happens
    session.sets.push({
      idx: session.sets.length + 1,
      workMs: ms,
      restMs: 0,
      restMinSec: settings.restSec,
      overflow: 0,
      pending: true, // rest still in progress
    });
    session.totalWorkMs += ms;
    appState = State.REST;
    restMinSec = settings.restSec;
    phaseStart = Date.now();
    refreshUI();
    save();
    beep(440, .12);
    vibrate(50);
  }

  function transitionRestToReady() {
    if (appState !== State.REST) return;
    appState = State.READY;
    refreshUI();
    chimeReady();
    vibrate([100, 50, 100]);
    toast('Descanso completado — puedes iniciar la siguiente serie');
    workoutCard.classList.add('flash');
    setTimeout(() => workoutCard.classList.remove('flash'), 350);
  }

  function finalizeRest() {
    if (appState !== State.REST && appState !== State.READY) return;
    const ms = Date.now() - phaseStart;
    const minMs = restMinSec * 1000;
    const overflow = Math.max(0, ms - minMs);

    // Update last pending set
    const last = session.sets[session.sets.length - 1];
    if (last && last.pending) {
      last.restMs = ms;
      last.overflow = overflow;
      last.pending = false;
    }
    session.totalRestMs += ms;
    save();
  }

  function endSession() {
    // finalize whatever is pending
    if (appState === State.WORK) {
      const ms = Date.now() - phaseStart;
      session.sets.push({
        idx: session.sets.length + 1,
        workMs: ms, restMs: 0, restMinSec: settings.restSec,
        overflow: 0, pending: false,
      });
      session.totalWorkMs += ms;
    } else if (appState === State.REST || appState === State.READY) {
      finalizeRest();
    }
    appState = State.IDLE;
    save();
    refreshUI();
    toast('Sesión terminada');
  }

  function resetSession() {
    if (!confirm('¿Terminar y reiniciar la sesión actual? Se borrará el historial.')) return;
    endSession();
    session = defaultSession();
    save();
    resetWarmup();
    bigTimeEl.textContent = '00:00.0';
    refreshUI();
  }

  // ---------- UI rendering ----------
  function refreshUI() {
    // State pill
    const pillMap = {
      [State.IDLE]:   { text: 'Listo',     cls: '' },
      [State.WARMUP]: { text: 'Calent.',   cls: 'active' },
      [State.WORK]:   { text: 'Ejercicio', cls: 'active' },
      [State.REST]:   { text: 'Descanso',  cls: 'rest' },
      [State.READY]:  { text: 'Listo!',    cls: 'ready' },
    };
    const p = pillMap[appState];
    statePill.className = 'pill state-pill ' + p.cls;
    statePill.textContent = p.text;

    // Card visual state
    workoutCard.classList.toggle('is-work',  appState === State.WORK);
    workoutCard.classList.toggle('is-rest',  appState === State.REST);
    workoutCard.classList.toggle('is-ready', appState === State.READY);

    // Big time color
    bigTimeEl.classList.remove('work', 'rest', 'ready');
    if (appState === State.WORK)  bigTimeEl.classList.add('work');
    if (appState === State.REST)  bigTimeEl.classList.add('rest');
    if (appState === State.READY) bigTimeEl.classList.add('ready');

    // Phase label
    const labelMap = {
      [State.IDLE]:   'Listo para empezar',
      [State.WARMUP]: 'Calentamiento en curso…',
      [State.WORK]:   'Serie en progreso',
      [State.REST]:   `Descansando (mín. ${fmtMS(settings.restSec * 1000)})`,
      [State.READY]:  'Descanso completado — siguiente serie disponible',
    };
    phaseLabelEl.textContent = labelMap[appState] || '';

    // Action button
    if (appState === State.IDLE) {
      bigTimeEl.textContent = '00:00.0';
      actionBtn.className = 'btn-action';
      actionBtnLabel.textContent = 'Empezar';
      actionBtnSub.textContent = session.sets.length === 0 ? 'Inicia tu primera serie' : 'Iniciar siguiente serie';
    } else if (appState === State.WORK) {
      actionBtn.className = 'btn-action is-stop';
      actionBtnLabel.textContent = 'Terminar serie';
      actionBtnSub.textContent = 'Toca al finalizar el ejercicio';
    } else if (appState === State.REST) {
      actionBtn.className = 'btn-action is-disabled';
      actionBtnLabel.textContent = 'Descansando…';
      actionBtnSub.textContent = `Espera al menos ${fmtMS(settings.restSec * 1000)}`;
    } else if (appState === State.READY) {
      actionBtn.className = 'btn-action is-ready';
      actionBtnLabel.textContent = 'Empezar siguiente';
      actionBtnSub.textContent = 'Descanso completado';
    }

    // Rest bar visibility
    const showRest = appState === State.REST || appState === State.READY;
    restBarWrap.classList.toggle('visible', showRest);
    restBarWrap.classList.toggle('ready', appState === State.READY);
    if (!showRest) {
      restBarFill.style.width = '0%';
      restBarText.textContent = `00:00 / ${fmtMS(settings.restSec * 1000)}`;
      restOverflowEl.textContent = '';
    }

    // Sets count
    metaSetsEl.textContent = String(session.sets.length);

    // History
    renderHistory();
  }

  function renderHistory() {
    if (session.sets.length === 0) {
      historyList.innerHTML = `<li class="history-empty">Aún no has registrado ninguna serie.</li>`;
      return;
    }
    historyList.innerHTML = '';
    [...session.sets].reverse().forEach((s) => {
      const li = document.createElement('li');
      li.className = 'history-item';
      const ok = s.overflow > 0 ? 'over' : 'ok';
      const okText = s.overflow > 0 ? `+${fmtMS(s.overflow)}` : 'OK';
      const restPart = s.pending ? '…' : fmtMS(s.restMs);
      li.innerHTML = `
        <span class="num">${s.idx}</span>
        <span class="times">
          <span>Work <span class="v">${fmtMS(s.workMs)}</span></span>
          <span>Rest <span class="v">${restPart}</span></span>
        </span>
        <span class="badge ${ok}">${okText}</span>
      `;
      historyList.appendChild(li);
    });
  }

  // ---------- Event wiring ----------
  // Warmup chips
  $$('.chip[data-warmup]').forEach((btn) => {
    btn.addEventListener('click', () => {
      $$('.chip[data-warmup]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      settings.warmupSec = parseInt(btn.dataset.warmup, 10);
      save();
      if (appState !== State.WARMUP) {
        warmupTimeEl.textContent = fmtMS(settings.warmupSec * 1000);
        warmupProgress.style.strokeDashoffset = '326.7';
      }
    });
  });

  warmupStartBtn.addEventListener('click', () => {
    if (appState === State.WARMUP) return;
    if (appState === State.WORK || appState === State.REST || appState === State.READY) {
      toast('Termina la serie actual antes de calentar');
      return;
    }
    startWarmup();
  });
  warmupResetBtn.addEventListener('click', () => resetWarmup());

  // Action button (main)
  actionBtn.addEventListener('click', () => {
    if (appState === State.IDLE)  return startWork();
    if (appState === State.WORK)  return endWork();
    if (appState === State.READY) return startWork();
    // REST: disabled
  });

  clearHistBtn.addEventListener('click', () => {
    if (!session.sets.length) return;
    if (!confirm('¿Borrar el historial de series?')) return;
    session.sets = [];
    session.totalWorkMs = 0;
    session.totalRestMs = 0;
    save();
    refreshUI();
  });

  resetSessionBtn.addEventListener('click', () => resetSession());

  // Settings modal
  function openSettings() {
    settingsModal.classList.add('visible');
    settingsModal.setAttribute('aria-hidden', 'false');
    syncSettingsUI();
  }
  function closeSettings() {
    settingsModal.classList.remove('visible');
    settingsModal.setAttribute('aria-hidden', 'true');
  }
  settingsBtn.addEventListener('click', openSettings);
  settingsModal.addEventListener('click', (e) => {
    if (e.target.dataset?.close !== undefined || e.target.matches('[data-close]')) closeSettings();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeSettings();
  });

  // Stepper for rest
  $$('.step-btn[data-step="rest"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const delta = parseInt(btn.dataset.delta, 10);
      let v = settings.restSec + delta;
      v = Math.max(15, Math.min(600, v)); // 15s — 10min
      settings.restSec = v;
      save();
      syncSettingsUI();
      refreshUI();
    });
  });
  soundToggle.addEventListener('change', () => { settings.sound = soundToggle.checked; save(); });
  vibrateToggle.addEventListener('change', () => { settings.vibrate = vibrateToggle.checked; save(); });

  function syncSettingsUI() {
    restValueEl.textContent = fmtMS(settings.restSec * 1000).replace(/^0/, '');
    soundToggle.checked = settings.sound;
    vibrateToggle.checked = settings.vibrate;
    const chip = $$('.chip[data-warmup]').find(b => parseInt(b.dataset.warmup, 10) === settings.warmupSec);
    if (chip) {
      $$('.chip[data-warmup]').forEach((b) => b.classList.remove('active'));
      chip.classList.add('active');
    }
  }

  // Keyboard shortcut: Space = primary action
  document.addEventListener('keydown', (e) => {
    if (e.target.matches('input, textarea, select, button')) return;
    if (e.code === 'Space') {
      e.preventDefault();
      actionBtn.click();
    }
  });

  // Hide warmup phase on first paint to align with stored warmup duration
  function bootUI() {
    warmupTimeEl.textContent = fmtMS(settings.warmupSec * 1000);
    warmupProgress.style.strokeDashoffset = '326.7';
    syncSettingsUI();
    refreshUI();
  }

  // ---------- Service worker ----------
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    });
  }

  // ---------- Boot ----------
  bootUI();
  startLoop();

})();
