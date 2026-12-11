import { SafeAreaProvider, SafeAreaView, type SafeAreaViewProps } from "react-native-safe-area-context";

/** An RN Modal has its own window. Measure that window instead of using the navigation view's insets. */
export function ModalSafeArea({ children, style, ...props }: SafeAreaViewProps) {
  return (
    <SafeAreaProvider>
      <SafeAreaView {...props} style={[{ flex: 1 }, style]}>{children}</SafeAreaView>
    </SafeAreaProvider>
  );
}
