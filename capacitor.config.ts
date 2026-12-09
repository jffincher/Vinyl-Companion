import type { CapacitorConfig } from '@capacitor/cli';

const serverUrl =
  process.env.CAPACITOR_SERVER_URL ||
  'https://ais-pre-ztpm2vgmvk2uzf4j3bwaom-16700230179.europe-west2.run.app';

const config: CapacitorConfig = {
  appId: 'com.vinyllens.app',
  appName: 'Vinyl Companion',
  webDir: 'cap-www',
  server: {
    url: serverUrl,
    cleartext: false,
    androidScheme: 'https',
  },
  android: {
    backgroundColor: '#09090b',
    allowMixedContent: false,
  },
};

export default config;
