type SeekHandler = (positionMs: number) => void;

let registeredSeekHandler: SeekHandler | null = null;
let pendingSeekAfterLoadMs: number | null = null;

export function registerAudioSeekHandler(handler: SeekHandler | null): void {
  registeredSeekHandler = handler;
}

export function requestImmediateAudioSeek(positionMs: number): void {
  const clamped = Math.max(0, Math.round(positionMs));
  if (registeredSeekHandler) {
    registeredSeekHandler(clamped);
  } else {
    pendingSeekAfterLoadMs = clamped;
  }
}

export function scheduleSeekAfterTrackLoad(positionMs: number | undefined): void {
  if (positionMs === undefined || !Number.isFinite(positionMs) || positionMs <= 0) {
    pendingSeekAfterLoadMs = null;
    return;
  }
  pendingSeekAfterLoadMs = Math.max(0, Math.round(positionMs));
}

export function consumePendingSeekAfterLoad(): number | null {
  const value = pendingSeekAfterLoadMs;
  pendingSeekAfterLoadMs = null;
  return value;
}
