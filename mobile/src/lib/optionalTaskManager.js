import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

// This must be synchronous so a cold-start notification can register its handler.
// A static import throws in older app binaries without ExpoTaskManager.
/** @type {typeof import("expo-task-manager") | null} */
export const TaskManager = Platform.OS !== "web" && requireOptionalNativeModule("ExpoTaskManager")
  ? require("expo-task-manager")
  : null;
