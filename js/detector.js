/**
 * detector.js — MoveNet pose detection + bed-exit logic
 *
 * Camera position: side of bed, phone in landscape.
 * Patient viewed in profile; torso is horizontal when lying flat.
 *
 * Detection uses two complementary signals:
 *   1. Torso angle change  — most reliable for side-view
 *   2. Hip vertical rise   — secondary confirmation
 *
 * Both signals use a rolling 5-frame window to debounce noise.
 */
const Detector = (() => {

  // ── MoveNet keypoint indices ──────────────────────────────────────────────
  const KP = {
    LEFT_SHOULDER:  5,
    RIGHT_SHOULDER: 6,
    LEFT_HIP:      11,
    RIGHT_HIP:     12,
  };

  // Minimum per-keypoint confidence to trust the reading
  const MIN_CONF = 0.3;

  // Sensitivity presets: [angleDeg, hipFraction]
  // angleDeg   – how many degrees torso must rotate from baseline to alert
  // hipFraction – hip-rise fraction of video height to alert
  const SENSITIVITY = {
    low:    { angleDeg: 35, hipFraction: 0.12 },
    medium: { angleDeg: 25, hipFraction: 0.08 },
    high:   { angleDeg: 18, hipFraction: 0.05 },
  };

  // How many of the last N frames must be "triggered" to fire the alert
  const TRIGGER_WINDOW = 5;
  const TRIGGER_MIN    = 3;

  // ── State ─────────────────────────────────────────────────────────────────
  let detector   = null;
  let baseline   = null;   // { torsoAngle, hipY }
  let calibFrames = [];    // raw frames collected during calibration
  let sensitivity = 'medium';
  let triggerHistory = []; // boolean ring buffer (TRIGGER_WINDOW entries)
  let onAlert    = null;   // callback fired when alert triggers
  let onScore    = null;   // callback(0-1) for UI score bar
  let rafId      = null;
  let video      = null;
  let canvas     = null;
  let ctx2d      = null;
  let running    = false;

  // ── Helpers ───────────────────────────────────────────────────────────────

  /** Pull the four keypoints we care about from a pose, with confidence guard */
  function extractKP(pose) {
    const kps = pose.keypoints;
    const ls = kps[KP.LEFT_SHOULDER];
    const rs = kps[KP.RIGHT_SHOULDER];
    const lh = kps[KP.LEFT_HIP];
    const rh = kps[KP.RIGHT_HIP];
    // All must exceed minimum confidence
    if ([ls, rs, lh, rh].some(k => (k.score ?? 0) < MIN_CONF)) return null;
    return {
      shoulderX: (ls.x + rs.x) / 2,
      shoulderY: (ls.y + rs.y) / 2,
      hipX:      (lh.x + rh.x) / 2,
      hipY:      (lh.y + rh.y) / 2,
    };
  }

  /**
   * Torso angle: angle of the vector from hip midpoint → shoulder midpoint.
   * When lying horizontally this is close to 0° or 180°.
   * When sitting up it approaches ±90°.
   */
  function torsoAngle(pts) {
    return Math.atan2(pts.shoulderY - pts.hipY, pts.shoulderX - pts.hipX);
  }

  function toDeg(rad) { return rad * (180 / Math.PI); }

  /** Angular difference, accounting for wrap-around */
  function angleDelta(a, b) {
    let d = Math.abs(toDeg(a) - toDeg(b));
    if (d > 180) d = 360 - d;
    return d;
  }

  /** Draw skeleton on overlay canvas for feedback */
  function drawSkeleton(pose) {
    if (!ctx2d) return;
    ctx2d.clearRect(0, 0, canvas.width, canvas.height);
    const kps = pose.keypoints;
    // Connections relevant to upper body
    const PAIRS = [
      [KP.LEFT_SHOULDER,  KP.RIGHT_SHOULDER],
      [KP.LEFT_SHOULDER,  KP.LEFT_HIP],
      [KP.RIGHT_SHOULDER, KP.RIGHT_HIP],
      [KP.LEFT_HIP,       KP.RIGHT_HIP],
    ];
    ctx2d.strokeStyle = 'rgba(63,185,80,0.85)';
    ctx2d.lineWidth   = 3;
    PAIRS.forEach(([a, b]) => {
      const kpA = kps[a], kpB = kps[b];
      if ((kpA.score ?? 0) < MIN_CONF || (kpB.score ?? 0) < MIN_CONF) return;
      // Scale from model coords (video px) to canvas display size
      const sx = canvas.width  / video.videoWidth;
      const sy = canvas.height / video.videoHeight;
      ctx2d.beginPath();
      ctx2d.moveTo(kpA.x * sx, kpA.y * sy);
      ctx2d.lineTo(kpB.x * sx, kpB.y * sy);
      ctx2d.stroke();
    });
    // Dots
    [KP.LEFT_SHOULDER, KP.RIGHT_SHOULDER, KP.LEFT_HIP, KP.RIGHT_HIP].forEach(i => {
      const k = kps[i];
      if ((k.score ?? 0) < MIN_CONF) return;
      const sx = canvas.width  / video.videoWidth;
      const sy = canvas.height / video.videoHeight;
      ctx2d.beginPath();
      ctx2d.arc(k.x * sx, k.y * sy, 6, 0, Math.PI * 2);
      ctx2d.fillStyle = 'rgba(88,166,255,0.9)';
      ctx2d.fill();
    });
  }

  // ── Public API ────────────────────────────────────────────────────────────

  async function load() {
    await tf.ready();
    detector = await poseDetection.createDetector(
      poseDetection.SupportedModels.MoveNet,
      {
        modelType: poseDetection.movenet.modelType.SINGLEPOSE_LIGHTNING,
        enableSmoothing: true,
      }
    );
  }

  /**
   * Collect CALIB_FRAMES poses over calibDuration ms, then resolve with baseline.
   * @param {HTMLVideoElement} videoEl
   * @param {HTMLCanvasElement} canvasEl
   * @param {number} calibDuration ms (default 5000)
   * @param {function} onProgress (0-1)
   * @returns {Promise<boolean>} true if calibration succeeded
   */
  async function calibrate(videoEl, canvasEl, calibDuration = 5000, onProgress = () => {}) {
    video    = videoEl;
    canvas   = canvasEl;
    ctx2d    = canvas.getContext('2d');
    calibFrames = [];
    baseline = null;
    const startTime = performance.now();

    return new Promise(resolve => {
      async function frame() {
        const elapsed = performance.now() - startTime;
        onProgress(Math.min(elapsed / calibDuration, 1));

        if (elapsed >= calibDuration) {
          // Compute baseline from collected frames
          if (calibFrames.length < 5) {
            resolve(false); // not enough valid frames
            return;
          }
          const avgAngle = calibFrames.reduce((s, f) => s + f.angle, 0) / calibFrames.length;
          const avgHipY  = calibFrames.reduce((s, f) => s + f.hipY,  0) / calibFrames.length;
          baseline = { torsoAngle: avgAngle, hipY: avgHipY };
          triggerHistory = [];
          resolve(true);
          return;
        }

        try {
          const poses = await detector.estimatePoses(videoEl);
          if (poses.length > 0) {
            const pts = extractKP(poses[0]);
            if (pts) {
              calibFrames.push({ angle: torsoAngle(pts), hipY: pts.hipY });
              drawSkeleton(poses[0]);
            }
          }
        } catch (_) {}
        rafId = requestAnimationFrame(frame);
      }
      rafId = requestAnimationFrame(frame);
    });
  }

  /**
   * Begin the monitoring loop.
   * @param {HTMLVideoElement} videoEl
   * @param {HTMLCanvasElement} canvasEl
   * @param {function} alertCb   called when bed-exit detected
   * @param {function} scoreCb   called each frame with score 0-1
   */
  function startMonitoring(videoEl, canvasEl, alertCb, scoreCb) {
    video   = videoEl;
    canvas  = canvasEl;
    ctx2d   = canvas.getContext('2d');
    onAlert = alertCb;
    onScore = scoreCb;
    running = true;

    async function frame() {
      if (!running) return;
      try {
        const poses = await detector.estimatePoses(videoEl);
        if (poses.length > 0) {
          const pts = extractKP(poses[0]);
          if (pts && baseline) {
            const preset   = SENSITIVITY[sensitivity];
            const adelta   = angleDelta(torsoAngle(pts), baseline.torsoAngle);
            const hipRise  = (baseline.hipY - pts.hipY) / videoEl.videoHeight;

            // Normalise both signals to 0-1 and take max
            const angleScore = Math.min(adelta / preset.angleDeg, 1);
            const hipScore   = Math.max(0, Math.min(hipRise / preset.hipFraction, 1));
            const score      = Math.max(angleScore, hipScore);

            // Debounce via rolling window
            const triggered = score >= 1.0;
            triggerHistory.push(triggered);
            if (triggerHistory.length > TRIGGER_WINDOW) triggerHistory.shift();
            const fireCount = triggerHistory.filter(Boolean).length;

            if (scoreCb) scoreCb(score);
            if (fireCount >= TRIGGER_MIN && typeof onAlert === 'function') {
              onAlert();
            }
            drawSkeleton(poses[0]);
          }
        }
      } catch (_) {}
      if (running) rafId = requestAnimationFrame(frame);
    }
    rafId = requestAnimationFrame(frame);
  }

  function stopMonitoring() {
    running = false;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = null;
    if (ctx2d && canvas) ctx2d.clearRect(0, 0, canvas.width, canvas.height);
  }

  function setSensitivity(s) {
    if (SENSITIVITY[s]) sensitivity = s;
  }

  /** Reset trigger history so a new alert can fire after silencing */
  function resetTrigger() {
    triggerHistory = [];
  }

  /** Replace baseline with a fresh calibration snapshot (re-calibrate) */
  function clearBaseline() {
    baseline = null;
    calibFrames = [];
    triggerHistory = [];
  }

  return { load, calibrate, startMonitoring, stopMonitoring, setSensitivity, resetTrigger, clearBaseline };
})();
