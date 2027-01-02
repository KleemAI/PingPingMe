import { createContext, forwardRef, useContext, type ComponentRef, type ReactNode } from "react";
import { Text as NativeText, TextInput as NativeInput, type TextProps, type TextInputProps } from "react-native";
import { useFonts, type FontFamilyDefinition } from "expo-font";

const inter: FontFamilyDefinition[] = [{
  fontFamily: "Inter",
  fontDefinitions: [
    { path: require("../../assets/fonts/InterVariable.ttf"), weight: "100 900", style: "normal" },
    { path: require("../../assets/fonts/InterVariable-Italic.ttf"), weight: "100 900", style: "italic" },
  ],
}];

export const FontFamily = createContext<string | undefined>(undefined);
export const useAppFont = () => useContext(FontFamily);

// Let session restoration and navigation start while Expo reads the bundled fonts.
export function TypographyProvider({ children }: { children: ReactNode }) {
  const [loaded] = useFonts(inter);
  return <FontFamily.Provider value={loaded ? inter[0].fontFamily : undefined}>{children}</FontFamily.Provider>;
}

// Caller styles take precedence for code spans and explicitly formatted content.
export const Text = forwardRef<ComponentRef<typeof NativeText>, TextProps>(function Text({ style, ...props }, ref) {
  const fontFamily = useAppFont();
  return <NativeText {...props} ref={ref} style={fontFamily ? [{ fontFamily }, style] : style} />;
});

export const TextInput = forwardRef<ComponentRef<typeof NativeInput>, TextInputProps>(function TextInput({ style, ...props }, ref) {
  const fontFamily = useAppFont();
  return <NativeInput {...props} ref={ref} style={fontFamily ? [{ fontFamily }, style] : style} />;
});
