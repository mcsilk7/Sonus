declare module 'castv2-client' {
  export interface CastMediaDescription {
    contentId: string;
    contentType: string;
    streamType: 'BUFFERED' | 'LIVE';
    duration?: number;
    metadata?: {
      type?: number;
      metadataType?: number;
      title?: string;
      artist?: string;
      albumName?: string;
      images?: Array<{ url: string }>;
    };
  }

  export interface CastPlayerStatus {
    mediaSessionId?: number;
    playerState?: 'IDLE' | 'PLAYING' | 'PAUSED' | 'BUFFERING';
    idleReason?: 'CANCELLED' | 'INTERRUPTED' | 'FINISHED' | 'ERROR';
    currentTime?: number;
    media?: {
      contentId?: string;
      duration?: number;
    };
    volume?: {
      level?: number;
      muted?: boolean;
    };
  }

  export interface CastMediaPlayer {
    load(
      media: CastMediaDescription,
      options: { autoplay?: boolean; currentTime?: number },
      callback: (err: Error | null, status?: CastPlayerStatus) => void
    ): void;
    play(callback?: (err: Error | null, status?: CastPlayerStatus) => void): void;
    pause(callback?: (err: Error | null, status?: CastPlayerStatus) => void): void;
    stop(callback?: (err: Error | null, status?: CastPlayerStatus) => void): void;
    seek(currentTime: number, callback?: (err: Error | null, status?: CastPlayerStatus) => void): void;
    getStatus(callback: (err: Error | null, status?: CastPlayerStatus) => void): void;
    on(event: 'status', listener: (status: CastPlayerStatus) => void): void;
    on(event: string, listener: (...args: unknown[]) => void): void;
    removeAllListeners?(event?: string): void;
  }

  export class DefaultMediaReceiver {}

  export class Client {
    connect(
      host: string | { host: string; port?: number },
      callback: () => void
    ): void;
    launch(
      receiver: typeof DefaultMediaReceiver,
      callback: (err: Error | null, player: CastMediaPlayer) => void
    ): void;
    setVolume(
      volume: { level?: number; muted?: boolean },
      callback?: (err: Error | null) => void
    ): void;
    getVolume(
      callback: (err: Error | null, volume?: { level?: number; muted?: boolean }) => void
    ): void;
    close(): void;
    on(event: string, listener: (...args: unknown[]) => void): void;
  }
}
