import { ScrollView } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { Meetings } from "@/components/calls/Meetings";
import { meetingCode } from "@/shared/meetings";

export default function MeetingPage() {
  const { code, reminder } = useLocalSearchParams<{code?:string; reminder?:string}>();
  const invitation = meetingCode(code ?? "");
  return <ScrollView keyboardShouldPersistTaps="handled"><Meetings key={invitation || reminder} initial={invitation} reminderRef={reminder}/></ScrollView>;
}
