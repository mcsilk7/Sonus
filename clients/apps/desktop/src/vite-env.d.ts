/// <reference types="vite/client" />

import type {
  CastMediaPayload,
  ConnectCommandAction,
  ConnectReceiverStatus,
  PendingPairRequest,
  RemotePlaybackState,
} from '@sonus/shared';

export interface DesktopIncomingCommand {
  action: ConnectCommandAction;
  payload?: Record<string, unknown>;
}

export interface SonusDesktopConnectBridge {
  getStatus: () => Promise<ConnectReceiverStatus | null>;
  setDiscoverable: (enabled: boolean) => Promise<ConnectReceiverStatus | null>;
  setAccount: (userId: string | null) => Promise<ConnectReceiverStatus | null>;
  respondToPairRequest: (
    requestId: string,
    allow: boolean
  ) => Promise<ConnectReceiverStatus | null>;
  disconnectController: () => Promise<ConnectReceiverStatus | null>;
  refreshDevices: () => Promise<ConnectReceiverStatus | null>;
  castPlay: (
    deviceId: string,
    media: CastMediaPayload
  ) => Promise<ConnectReceiverStatus | null>;
  castPause: () => Promise<ConnectReceiverStatus | null>;
  castResume: () => Promise<ConnectReceiverStatus | null>;
  castSeek: (positionMs: number) => Promise<ConnectReceiverStatus | null>;
  castSetVolume: (volume: number) => Promise<ConnectReceiverStatus | null>;
  castStop: () => Promise<ConnectReceiverStatus | null>;
  handoffToPhone: (payload: {
    track: unknown;
    queue: unknown[];
    currentIndex: number;
    positionMs: number;
    autoPlay: boolean;
  }) => Promise<boolean>;
  reclaimFromPhone: () => Promise<boolean>;
  sendPhoneCommand: (
    action: ConnectCommandAction,
    payload?: Record<string, unknown>
  ) => Promise<boolean>;
  sendStateUpdate: (state: RemotePlaybackState) => void;
  onStatusChanged: (cb: (status: ConnectReceiverStatus) => void) => () => void;
  onPairRequest: (cb: (request: PendingPairRequest) => void) => () => void;
  onCommand: (cb: (command: DesktopIncomingCommand) => void) => () => void;
  onControllerStateUpdate: (
    cb: (payload: { activeOnController: boolean; state: RemotePlaybackState }) => void
  ) => () => void;
}

export interface SonusDesktopBridge {
  platform: string;
  connect?: SonusDesktopConnectBridge;
}

declare global {
  interface Window {
    sonusDesktop?: SonusDesktopBridge;
  }
}
