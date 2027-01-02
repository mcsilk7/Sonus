let seekHandler: ((positionMs: number) => void) | null = null;
let pendingSeekMs: number | null = null;

export function registerAudioSeekHandler(handler: ((positionMs: number) => void) | null): void {
  seekHandler = handler;
}

export function requestImmediateAudioSeek(positionMs: number): void {
  const clamped = Math.max(0, Math.round(positionMs));
  if (seekHandler) {
    seekHandler(clamped);
  } else {
    pendingSeekMs = clamped;
  }
}

export function scheduleSeekAfterTrackLoad(positionMs: number): void {
  pendingSeekMs = Math.max(0, Math.round(positionMs));
}

export function consumePendingSeekAfterLoad(): number | null {
  const value = pendingSeekMs;
  pendingSeekMs = null;
  return value;
}
