type AudioContextCtor = typeof AudioContext;

const STORAGE_KEY = 'augdeck.notify.sound';

function storage(): Storage | undefined {
  try {
    return (globalThis as { localStorage?: Storage }).localStorage;
  } catch {
    return undefined;
  }
}

/** Off unless explicitly turned on: silence is the default the spec asks for. */
export function isSoundEnabled(): boolean {
  try {
    return storage()?.getItem(STORAGE_KEY) === 'on';
  } catch {
    return false;
  }
}

export function setSoundEnabled(on: boolean): void {
  try {
    storage()?.setItem(STORAGE_KEY, on ? 'on' : 'off');
  } catch {
    // Storage blocked: the toggle still applies to this session's reads, which return false.
  }
}

export function toggleSound(): boolean {
  const next = !isSoundEnabled();
  setSoundEnabled(next);
  return next;
}

/** Synthesized so the bundle carries no audio asset. */
export function playAlert(): void {
  const scope = globalThis as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor };
  const Ctor = scope.AudioContext ?? scope.webkitAudioContext;
  if (Ctor === undefined) return;
  try {
    const ctx = new Ctor();
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = 880;
    gain.gain.value = 0.06;
    oscillator.connect(gain);
    gain.connect(ctx.destination);
    oscillator.onended = () => {
      void ctx.close();
    };
    oscillator.start();
    oscillator.stop(ctx.currentTime + 0.12);
  } catch {
    // Audio is decoration; a blocked AudioContext must never break the notification path.
  }
}
