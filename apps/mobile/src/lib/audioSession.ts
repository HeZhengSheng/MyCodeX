import { AudioModule } from "expo-audio";

type AudioSessionToken = {
  readonly onCancel: () => void;
  readonly onRelease?: () => void;
  released: boolean;
};

let owner: AudioSessionToken | null = null;
let pending = Promise.resolve();

function enqueue<T>(operation: () => T): Promise<T> {
  const result = pending.then(operation);
  pending = result.then(
    () => {},
    () => {},
  );
  return result;
}

export function acquireAudioSession(onCancel: () => void, onRelease?: () => void) {
  const token: AudioSessionToken = { onCancel, onRelease, released: false };
  const previous = owner;
  // Publish the new owner before cancellation so the old player cannot release its session.
  AudioModule.setAudioSessionOwner?.(true);
  owner = token;
  if (previous && !previous.released) previous.onCancel();
  return token;
}

export function isAudioSessionOwner(token: AudioSessionToken): boolean {
  return owner === token && !token.released;
}

export function activateAudioSession(token: AudioSessionToken): Promise<boolean> {
  // Video configures its own native session once the previous owner has finished releasing.
  return enqueue(() => isAudioSessionOwner(token));
}

export function releaseAudioSession(token: AudioSessionToken): Promise<void> {
  token.released = true;
  return enqueue(() => {
    if (owner !== token) return;
    token.onRelease?.();
    if (owner === token) {
      AudioModule.setAudioSessionOwner?.(false);
      owner = null;
    }
  });
}

export function createAudioPlaybackSession(player: { play(): void; pause(): void }) {
  let token: AudioSessionToken | null = null;
  const stopPlayer = () => {
    // The native player may have been disposed during unmount.
    try {
      player.pause();
    } catch {}
  };
  const pause = () => {
    const previous = token;
    token = null;
    stopPlayer();
    if (previous) void releaseAudioSession(previous).catch(() => {});
  };
  const acquire = () => {
    const next = acquireAudioSession(pause, stopPlayer);
    if (!isAudioSessionOwner(next)) {
      stopPlayer();
      return null;
    }
    token = next;
    return next;
  };
  return {
    pause,
    get requested() {
      return token !== null;
    },
    async play(prepare?: () => Promise<void>) {
      const current = token ?? acquire();
      if (!current) return;
      try {
        await prepare?.();
        if (!(await activateAudioSession(current))) return;
        if (token !== current || !isAudioSessionOwner(current)) return;
        player.play();
      } catch (error) {
        if (token === current) pause();
        throw error;
      }
    },
    // A stopped clock is also reported during buffering and seeks. Native
    // pause intent must call pause() separately from playingChange.
    playingChanged(playing: boolean) {
      if (playing && token === null) acquire();
    },
  };
}
