import * as Network from "expo-network";
import { NativeModules } from "react-native";

import { createTcpTransport, type TcpModule } from "./tcpTransport";
import type { Transport } from "./transport";

// The real transport for the app. It only exists in a CADEM development build: inside Expo Go the
// native TCP module is missing, and this returns null so the screens can say so. (Kept apart from
// transport.ts because it imports React Native, which the Node tests cannot load.)
export function getPhoneTransport(): Transport | null {
  if (!NativeModules.TcpSockets) return null;
  // Loaded only now, so Expo Go never evaluates the library.
  // The library sets both `export default` and `module.exports`, so depending on the bundler the API
  // is either the module itself or its `.default`.
  const loaded = require("react-native-tcp-socket");
  const tcp = (loaded?.createServer ? loaded : loaded?.default) as TcpModule | undefined;
  if (!tcp?.createServer || !tcp.createConnection) return null;
  return createTcpTransport(tcp, {
    // Errors are not swallowed here: the Send screen shows the reason.
    getLocalAddress: async () => Network.getIpAddressAsync(),
  });
}
