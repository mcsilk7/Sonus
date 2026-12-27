declare module 'castv2-client' {
  export interface CastMediaDescription {
    contentId: string;
    contentType: string;
    streamType: 'BUFFERED' | 'LIVE';
    metadata?: {
      type?: number;
      metadataType?: number;
      title?: string;
      artist?: string;
      albumName?: string;
      images?: Array<{ url: string }>;
    };
  }

  export interface CastMediaPlayer {
    load(
      media: CastMediaDescription,
      options: { autoplay?: boolean; currentTime?: number },
      callback: (err: Error | null, status?: unknown) => void
    ): void;
    play(callback?: (err: Error | null) => void): void;
    pause(callback?: (err: Error | null) => void): void;
    stop(callback?: (err: Error | null) => void): void;
    seek(currentTime: number, callback?: (err: Error | null) => void): void;
    on(event: string, listener: (...args: unknown[]) => void): void;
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
    close(): void;
    on(event: string, listener: (...args: unknown[]) => void): void;
  }
}
