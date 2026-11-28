// Audio bridge. shared/audio.js is written by someone else and may be missing: every call is a silent no-op then.
// API used: unlock(), music(track|null), sfx(name), setVolume(0..1), mute(bool), intensity(0..1), isMuted().
let au = null;
let pending = null;
let vol = 0.7;
let muted = false;
let curMusic;
let synced = false;
let unlockRequested = false;

// Audio loads alongside the game. Restore the current track and settings if the room opened first.
export function loadAudio() {
  return pending || (pending = import('/shared/audio.js').then(({ audio }) => {
    au = audio || null;
    if (au && unlockRequested) {
      sound.unlock();
      sound.replayMusic();
    }
    return au;
  }, () => null));
}
// A test tool may set window.__dfAudioLog = [] before the page loads to see every audio call (tools/present-check.mjs).
const call = (fn, ...a) => { try { if (Array.isArray(globalThis.__dfAudioLog)) globalThis.__dfAudioLog.push({ t: Date.now(), fn, a }); } catch (e) { /* ignore */ } try { if (au && typeof au[fn] === 'function') return au[fn](...a); } catch (e) { console.warn('audio', fn, e); } return undefined; };

export const sound = {
  get ready() { return !!au; },
  // shared/audio.js reads a saved mute when it first makes its sound engine; this page starts with sound on and shows
  // MUTED only after V, so the first unlock with the engine loaded sends this page's state (a mute from an earlier
  // launch never carries into class silently)
  unlock() { unlockRequested = true; call('unlock'); if (au && !synced) { synced = true; call('mute', muted); } call('setVolume', vol); },
  music(track) { if (track === curMusic) return; curMusic = track; call('music', track); },
  replayMusic() { const t = curMusic; curMusic = undefined; this.music(t); },
  sfx(name) { call('sfx', name); },
  intensity(v) { call('intensity', Math.max(0, Math.min(1, v))); },
  volume() { return vol; },
  setVolume(v) { vol = Math.max(0, Math.min(1, v)); call('setVolume', vol); return vol; },
  toggleMute() { muted = !muted; call('mute', muted); return muted; },
  get muted() { return muted; },
};

// Which music track plays on which projector step.
export const STEP_MUSIC = ['lobby', 'rules', 'rules', 'deal', 'reveal', 'rules', 'rules', 'drill', 'wrap'];
