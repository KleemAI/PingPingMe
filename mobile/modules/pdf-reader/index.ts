import { requireOptionalNativeModule } from "expo";

// Expo Go and older builds have the platform preview and share sheet instead.
export const PdfReader = requireOptionalNativeModule<{
  choose(uri: string): Promise<void>;
}>("PdfReader");
