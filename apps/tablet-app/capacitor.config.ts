import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.artag.streamdeck',
  appName: 'Artag Stream Deck',
  webDir: 'dist',
  android: {
    allowMixedContent: true,
    backgroundColor: '#090b12',
  },
  server: {
    cleartext: true,
    androidScheme: 'http',
  },
};

export default config;
