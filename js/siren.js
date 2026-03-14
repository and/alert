/**
 * siren.js — Web Audio API alarm
 *
 * Generates a loud two-tone sweep (440 Hz ↔ 880 Hz) without any audio files.
 * Must be initialised inside a user-gesture handler (button tap) so that
 * iOS Safari allows audio playback.
 */
const Siren = (() => {
  let ctx = null;
  let oscillator = null;
  let gainNode = null;
  let lfoInterval = null;
  let active = false;

  /**
   * Call once inside a user-gesture (e.g. button click) to prime the
   * AudioContext so it can play immediately when the alert fires.
   */
  function init() {
    if (ctx) return;
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    // Create a silent buffer and play it to unlock audio on iOS
    const buf = ctx.createBuffer(1, 1, 22050);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.start(0);
  }

  function start() {
    if (active) return;
    if (!ctx) init();
    active = true;

    gainNode = ctx.createGain();
    gainNode.gain.setValueAtTime(1.0, ctx.currentTime);
    gainNode.connect(ctx.destination);

    oscillator = ctx.createOscillator();
    oscillator.type = 'sawtooth';
    oscillator.frequency.setValueAtTime(440, ctx.currentTime);
    oscillator.connect(gainNode);
    oscillator.start();

    // Sweep: 440 Hz → 880 Hz → 440 Hz every 800 ms
    let high = false;
    _sweep();
    lfoInterval = setInterval(_sweep, 800);

    function _sweep() {
      if (!oscillator) return;
      const now = ctx.currentTime;
      const target = high ? 440 : 880;
      oscillator.frequency.cancelScheduledValues(now);
      oscillator.frequency.linearRampToValueAtTime(target, now + 0.8);
      high = !high;
    }
  }

  function stop() {
    if (!active) return;
    active = false;
    clearInterval(lfoInterval);
    lfoInterval = null;
    try {
      gainNode.gain.setValueAtTime(gainNode.gain.value, ctx.currentTime);
      gainNode.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.1);
      oscillator.stop(ctx.currentTime + 0.15);
    } catch (_) {}
    oscillator = null;
    gainNode = null;
  }

  function isActive() { return active; }

  return { init, start, stop, isActive };
})();
