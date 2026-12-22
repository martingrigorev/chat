import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.chat.messenger',
  appName: 'Chat',
  webDir: '../dist',
  bundledWebRuntime: false,
  android: {
    allowMixedContent: true,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
  server: {
    androidScheme: 'https',
    cleartext: true,
  },
  plugins: {
    LocalNotifications: {
      smallIcon: 'ic_stat_chat',
      iconColor: '#3390EC',
    },
    StatusBar: {
      overlaysWebView: false,
      backgroundColor: '#3390EC',
    },
  },
};

export default config;
