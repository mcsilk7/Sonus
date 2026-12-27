import { AppRegistry } from 'react-native';
import TrackPlayer from 'react-native-track-player';
import { App } from './src/App';
import { playbackService } from './src/player/trackPlayerService';

AppRegistry.registerComponent('SonusMobile', () => App);
TrackPlayer.registerPlaybackService(() => playbackService);
