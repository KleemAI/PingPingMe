import { KeyboardAvoidingView, Platform, View, type KeyboardAvoidingViewProps } from "react-native";

/** Android's navigation viewport handles the keyboard for the entire screen. */
export function ScreenKeyboardAvoidingView(props: KeyboardAvoidingViewProps) {
  if (Platform.OS === "android") return <View style={props.style}>{props.children}</View>;
  return <KeyboardAvoidingView {...props} />;
}
