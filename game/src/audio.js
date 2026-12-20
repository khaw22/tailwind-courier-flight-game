// TAILWIND COURIER — tiny WebAudio synth (no audio files, no network).
// Engine hum follows the throttle, a chime marks a delivered package,
// a low thud marks a missed ring. M toggles mute. Everything is
// created lazily on the first user gesture so headless renders and
// screenshot captures stay silent and exception-free.

let ctx = null;
let master = null;
let humOsc = null;
let humGain = null;
let muted = false;

function ensure() {
  if (ctx) return true;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.5;
    master.connect(ctx.destination);
    humOsc = ctx.createOscillator();
    humOsc.type = 'sawtooth';
    humOsc.frequency.value = 82;
    humGain = ctx.createGain();
    humGain.gain.value = 0;
    const humFilter = ctx.createBiquadFilter();
    humFilter.type = 'lowpass';
    humFilter.frequency.value = 420;
    humOsc.connect(humFilter);
    humFilter.connect(humGain);
    humGain.connect(master);
    humOsc.start();
    return true;
  } catch {
    return false;
  }
}

export function audioStart() {
  if (ensure() && ctx.state === 'suspended') ctx.resume().catch(() => {});
}

export function audioSetMode(mode, playing) {
  if (!ctx || !humOsc) return;
  const freq = mode === 'boost' ? 128 : mode === 'eco' ? 58 : 86;
  humOsc.frequency.setTargetAtTime(freq, ctx.currentTime, 0.08);
  humGain.gain.setTargetAtTime(playing ? 0.05 : 0, ctx.currentTime, 0.1);
}

function blip(freq, dur, type = 'sine', gain = 0.16, slideTo = null) {
  if (!ensure()) return;
  const t = ctx.currentTime;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g);
  g.connect(master);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

export function audioEvent(type) {
  if (!ctx) return;
  if (type === 'delivered') { blip(660, 0.12); setTimeout(() => blip(880, 0.16), 70); }
  else if (type === 'threaded') blip(520, 0.07, 'triangle', 0.08);
  else if (type === 'missed' || type === 'drop-missed') blip(180, 0.22, 'square', 0.1, 90);
  else if (type === 'overshot') blip(320, 0.18, 'triangle', 0.12, 150);
  else if (type === 'gust-near-miss') blip(240, 0.14, 'sawtooth', 0.07, 420);
  else if (type === 'finished') { blip(523, 0.16); setTimeout(() => blip(659, 0.16), 110); setTimeout(() => blip(784, 0.3), 220); }
  else if (type === 'failed') blip(220, 0.5, 'sawtooth', 0.12, 55);
}

export function audioToggleMute() {
  muted = !muted;
  if (master) master.gain.value = muted ? 0 : 0.5;
  return muted;
}
