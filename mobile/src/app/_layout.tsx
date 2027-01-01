import "@/lib/warmSession";
import { TypographyProvider, useAppFont } from "@/components/Typography";
import { AdChoice } from "@/components/AdChoice";
import { MessageAlerts } from "@/components/MessageAlerts";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { KeyboardAvoidingView, Platform, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { StoreProvider, useStore } from "@/lib/store";
import { useReminderNotifications } from "@/lib/reminders";
import { useTaskEvents } from "@/lib/taskEvents";
import { usePushNotifications } from "@/lib/push";
import { ThemeProvider, useTheme } from "@/lib/theme";
import { Toasts } from "@/components/ui";
import { ConfirmHost } from "@/components/Confirm";
import { PdfProvider } from "@/components/PdfOpen";
import { BusyBar } from "@/components/BusyBar";
import { NewOrderAlert } from "@/components/NewOrderAlert";
import { CallProvider, useCalls } from "@/components/calls/CallProvider";
import { ActiveCall } from "@/components/calls/ActiveCall";
import { IncomingCall } from "@/components/calls/IncomingCall";
import { FullScreenCallGate } from "@/components/calls/FullScreenCallPermission";

function NavigationViewport({ children }: { children: React.ReactNode }) {
  if (Platform.OS !== "android") return children;
  return (
    <SafeAreaView style={{ flex: 1 }} edges={["left", "right", "bottom"]}>
      {/* Descendants measure the usable viewport, so tabs and existing safe-area screens don't add the system bar again. */}
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <SafeAreaProvider>{children}</SafeAreaProvider>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function AppBusyBar() {
  const { incoming, current, minimized } = useCalls();
  return incoming || (current && !minimized) ? null : <BusyBar />;
}

function Root() {
  const fontFamily = useAppFont();
  const { c, dark } = useTheme();
  const { state, token, server, ready } = useStore();
  // reminders for everyone → notifications on this phone at their time, each saying its title out loud
  useReminderNotifications(state?.broadcasts, ready ? !!token : undefined, state?.tasks, { server, token, accountId: state?.me.id });
  // to-dos given to / by you: new, accepted, declined, finished
  useTaskEvents(token ? state?.me.id : undefined, state?.tasks, state?.assignedTasks);
  // new messages → push notifications (installed app only, not Expo Go)
  usePushNotifications();
  return (
    // calls: rings for incoming calls and keeps the call this phone is in (call/[id] is its screen)
    <CallProvider>
    <View style={{ flex: 1, backgroundColor: c.screen }}>
      <StatusBar style={dark ? "light" : "dark"} />
      <AdChoice><NavigationViewport>
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: c.header },
          headerTintColor: c.text,
          headerTitleStyle: { fontFamily, fontWeight: "600" },
          contentStyle: { backgroundColor: c.screen },
          headerBackButtonDisplayMode: "minimal",
        }}>
        <Stack.Screen name="index" options={{ headerShown: false, animation: "none" }} />
        <Stack.Screen name="login" options={{ headerShown: false, animation: "none" }} />
        <Stack.Screen name="claim-username" options={{ headerShown: false, gestureEnabled: false }} />
        <Stack.Screen name="(team)" options={{ headerShown: false, animation: "none" }} />
        <Stack.Screen name="portal" options={{ headerShown: false, animation: "none" }} />
        <Stack.Screen name="p2p" options={{ headerShown: false }} />
        <Stack.Screen name="shop" options={{ headerShown: false, animation: "none" }} />
        <Stack.Screen name="reminders" options={{ title: "Reminders" }} />
        <Stack.Screen name="todo" options={{ title: "To-Do" }} />
        <Stack.Screen name="meeting" options={{ title: "Join meeting" }} />
        <Stack.Screen name="call-test" options={{ title: "Call test" }} />
        <Stack.Screen name="call/[id]" options={{ headerShown: false, presentation: "fullScreenModal", gestureEnabled: false, animation: "fade" }} />
        <Stack.Screen name="devices" options={{ title: "Linked devices" }} />
        <Stack.Screen name="people/index" options={{ title: "Chats" }} />
        <Stack.Screen name="people/[id]" options={{ title: "Chat" }} />
        <Stack.Screen name="people/new-group" options={{ title: "New group" }} />
        <Stack.Screen name="people/group/[id]" options={{ title: "Group" }} />
        <Stack.Screen name="people/group/info" options={{ title: "Group info" }} />
        <Stack.Screen name="people/new-community" options={{ title: "New community" }} />
        <Stack.Screen name="people/community/[id]" options={{ title: "Community" }} />
        <Stack.Screen name="people/blocked" options={{ title: "Blocked contacts" }} />
        <Stack.Screen name="task/[id]" options={{ title: "New Task" }} />
        <Stack.Screen name="task/batch" options={{ title: "Add in Batch Mode" }} />
        <Stack.Screen name="task/note" options={{ title: "Note" }} />
        <Stack.Screen name="office/index" options={{ title: "Office" }} />
        <Stack.Screen name="office/[id]" options={{ title: "Spreadsheet" }} />
        <Stack.Screen name="scanner" options={{ title: "Scanner" }} />
      </Stack>
      </NavigationViewport></AdChoice>
      <Toasts />
      {state && token && <MessageAlerts key={state.me.id} />}
      <NewOrderAlert />
      <IncomingCall />
      <ActiveCall />
      <ConfirmHost />
      <AppBusyBar />
    </View>
    </CallProvider>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <FullScreenCallGate>
          <StoreProvider>
            <TypographyProvider>
              <PdfProvider><Root /></PdfProvider>
            </TypographyProvider>
          </StoreProvider>
        </FullScreenCallGate>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
