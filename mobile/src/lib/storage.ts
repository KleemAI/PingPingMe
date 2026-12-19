import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";

// The USB test server has its own users. Never load the normal session into
// that server or overwrite it when signing into a simulated seller account.
export const isolatedMarketTest = __DEV__ && process.env.EXPO_PUBLIC_APP_ENV === "p2p-test";
const storageKey = (key: string) => isolatedMarketTest ? `p2p_test_${key}` : key;

// Session token lives in the iOS Keychain / Android Keystore. (Web preview falls back to localStorage.)
export const storage = {
  async get(key: string) {
    key = storageKey(key);
    if (Platform.OS === "web") return globalThis.localStorage?.getItem(key) ?? null;
    return SecureStore.getItemAsync(key);
  },
  async set(key: string, value: string) {
    key = storageKey(key);
    if (Platform.OS === "web") return void globalThis.localStorage?.setItem(key, value);
    return SecureStore.setItemAsync(key, value);
  },
  async remove(key: string) {
    key = storageKey(key);
    if (Platform.OS === "web") return void globalThis.localStorage?.removeItem(key);
    return SecureStore.deleteItemAsync(key);
  },
};
