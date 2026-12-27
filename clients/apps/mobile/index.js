import { registerRootComponent } from 'expo';
import TrackPlayer from 'react-native-track-player';
import { App } from './src/App';
import { playbackService } from './src/player/trackPlayerService';

registerRootComponent(App);
TrackPlayer.registerPlaybackService(() => playbackService);
