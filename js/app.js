/**
 * app.js — Main orchestrator
 *
 * State machine:
 *   SETUP → CALIBRATION → MONITORING ⇄ ALERT
 *                       ↑_______________|  (silence → monitoring)
 *   CALIBRATION / ALERT → SETUP  (stop / recalibrate)
 */
(() => {

  // ── DOM refs ──────────────────────────────────────────────────────────────
  const screens = {
    setup:       document.getElementById('screen-setup'),
    calibration: document.getElementById('screen-calibration'),
    monitoring:  document.getElementById('screen-monitoring'),
    alert:       document.getElementById('screen-alert'),
  };

  const $ = id => document.getElementById(id);

  // Shared video stream is attached to both <video> elements
  const videoCalib   = $('video');
  const canvasCalib  = $('overlay');
  const videoMon     = $('video-monitor');
  const canvasMon    = $('overlay-monitor');

  const btnStartCamera  = $('btn-start-camera');
  const btnStop         = $('btn-stop');
  const btnSilence      = $('btn-silence');
  const btnRecalibrate  = $('btn-recalibrate');

  const calibBar    = $('calib-bar');
  const calibStatus = $('calib-status');
  const setupError  = $('setup-error');
  const wlBanner    = $('wakelock-banner');
  const wlStatus    = $('wakelock-status');
  const scoreFill   = $('score-fill');
  const scoreValue  = $('score-value');

  const sensitivityCtrl = $('sensitivity');

  // ── State ─────────────────────────────────────────────────────────────────
  let mediaStream  = null;
  let wakeLock     = null;
  let alertFired   = false;
  const CALIB_MS   = 5000;

  // ── Screen helper ─────────────────────────────────────────────────────────
  function showScreen(name) {
    Object.values(screens).forEach(s => s.classList.remove('active'));
    screens[name].classList.add('active');
  }

  // ── Check-list helpers ────────────────────────────────────────────────────
  function markCheck(id, ok) {
    const el = $(id);
    el.classList.toggle('ok',   ok);
    el.classList.toggle('fail', !ok);
    el.querySelector('.check-icon').textContent = ok ? '✅' : '❌';
  }

  function runChecks() {
    const isHttps = location.protocol === 'https:' || location.hostname === 'localhost';
    markCheck('check-https', isHttps);
    if (!isHttps) {
      showError('HTTPS is required. Please open this app over a secure connection.');
    }
  }

  function showError(msg) {
    setupError.textContent = msg;
    setupError.classList.remove('hidden');
  }

  // ── Wake Lock ─────────────────────────────────────────────────────────────
  async function requestWakeLock() {
    if (!('wakeLock' in navigator)) {
      wlBanner.classList.remove('hidden');
      markCheck('check-wakelock', false);
      updateWakeLockStatus(false);
      return;
    }
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      markCheck('check-wakelock', true);
      updateWakeLockStatus(true);
      wakeLock.addEventListener('release', () => {
        updateWakeLockStatus(false);
      });
    } catch (err) {
      console.warn('Wake Lock failed:', err);
      markCheck('check-wakelock', false);
      updateWakeLockStatus(false);
      wlBanner.classList.remove('hidden');
    }
  }

  function updateWakeLockStatus(active) {
    wlStatus.textContent = active
      ? '🔆 Screen always-on: ON'
      : '⚠ Screen always-on: OFF — keep screen on manually';
    wlStatus.className = 'wl-status ' + (active ? 'wl-status--ok' : 'wl-status--warn');
  }

  // Re-acquire wake lock when the tab becomes visible again
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible' && !wakeLock) {
      await requestWakeLock();
    }
  });

  // ── Camera ────────────────────────────────────────────────────────────────
  async function startCamera() {
    const constraints = {
      video: {
        facingMode: { ideal: 'environment' }, // rear camera on mobile
        width:  { ideal: 640 },
        height: { ideal: 360 },
      },
      audio: false,
    };
    mediaStream = await navigator.mediaDevices.getUserMedia(constraints);
    markCheck('check-camera', true);

    // Attach stream to both video elements
    videoCalib.srcObject = mediaStream;
    videoMon.srcObject   = mediaStream;

    await new Promise(resolve => {
      videoCalib.onloadedmetadata = () => {
        videoCalib.play();
        videoMon.play();
        // Match canvas dimensions to video
        [canvasCalib, canvasMon].forEach(c => {
          c.width  = videoCalib.videoWidth;
          c.height = videoCalib.videoHeight;
        });
        resolve();
      };
    });
  }

  function stopCamera() {
    if (mediaStream) {
      mediaStream.getTracks().forEach(t => t.stop());
      mediaStream = null;
    }
  }

  // ── Sensitivity control ───────────────────────────────────────────────────
  sensitivityCtrl.querySelectorAll('.seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      sensitivityCtrl.querySelectorAll('.seg-btn').forEach(b => b.classList.remove('seg-btn--active'));
      btn.classList.add('seg-btn--active');
      Detector.setSensitivity(btn.dataset.value);
    });
  });

  // ── Score bar update ──────────────────────────────────────────────────────
  function updateScore(score) {
    const pct = Math.round(score * 100);
    scoreFill.style.width = pct + '%';
    // Green → yellow → red
    if (score < 0.5) {
      scoreFill.style.background = '#3fb950';
    } else if (score < 0.8) {
      scoreFill.style.background = '#d29922';
    } else {
      scoreFill.style.background = '#f85149';
    }
    scoreValue.textContent = pct + '%';
  }

  // ── Alert ─────────────────────────────────────────────────────────────────
  function triggerAlert() {
    if (alertFired) return;   // don't fire twice
    alertFired = true;
    Detector.stopMonitoring();
    Siren.start();
    showScreen('alert');
  }

  // ── Buttons ───────────────────────────────────────────────────────────────
  btnStartCamera.addEventListener('click', async () => {
    btnStartCamera.disabled = true;
    btnStartCamera.textContent = 'Starting…';

    // Prime AudioContext on this gesture (required by iOS Safari)
    Siren.init();

    try {
      await startCamera();
      await requestWakeLock();
      showScreen('calibration');
      await runCalibration();
    } catch (err) {
      console.error(err);
      markCheck('check-camera', false);
      showError('Camera access denied or unavailable: ' + err.message);
      btnStartCamera.disabled = false;
      btnStartCamera.textContent = 'Allow Camera & Start';
    }
  });

  btnStop.addEventListener('click', () => {
    Detector.stopMonitoring();
    stopCamera();
    Siren.stop();
    alertFired = false;
    updateScore(0);
    showScreen('setup');
    // Reset button state
    btnStartCamera.disabled = false;
    btnStartCamera.textContent = 'Allow Camera & Start';
    setupError.classList.add('hidden');
  });

  btnSilence.addEventListener('click', () => {
    Siren.stop();
    alertFired = false;
    Detector.resetTrigger();
    showScreen('monitoring');
    // Resume monitoring on the same baseline
    Detector.startMonitoring(videoMon, canvasMon, triggerAlert, updateScore);
  });

  btnRecalibrate.addEventListener('click', async () => {
    Siren.stop();
    alertFired = false;
    Detector.clearBaseline();
    showScreen('calibration');
    await runCalibration();
  });

  // ── Calibration flow ──────────────────────────────────────────────────────
  async function runCalibration() {
    calibBar.style.width = '0%';
    calibStatus.textContent = 'Detecting patient…';

    // Load model lazily (only once)
    if (!Detector._loaded) {
      calibStatus.textContent = 'Loading AI model… (first time only)';
      try {
        await Detector.load();
        Detector._loaded = true;
      } catch (err) {
        console.error('Model load error', err);
        showScreen('setup');
        showError('Failed to load AI model. Check your internet connection.');
        return;
      }
    }

    calibStatus.textContent = 'Keep patient still…';

    const success = await Detector.calibrate(
      videoCalib,
      canvasCalib,
      CALIB_MS,
      progress => {
        calibBar.style.width = Math.round(progress * 100) + '%';
        if (progress > 0.2) calibStatus.textContent = 'Calibrating baseline…';
        if (progress > 0.8) calibStatus.textContent = 'Almost done…';
      }
    );

    if (!success) {
      calibStatus.textContent = 'Could not detect patient. Retrying…';
      await new Promise(r => setTimeout(r, 1500));
      await runCalibration();
      return;
    }

    // Switch to monitoring
    showScreen('monitoring');
    Detector.startMonitoring(videoMon, canvasMon, triggerAlert, updateScore);
  }

  // ── Init ──────────────────────────────────────────────────────────────────
  runChecks();

})();
