import { ScrollView } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { Meetings } from "@/components/calls/Meetings";
import { meetingCode } from "@/shared/meetings";

export default function MeetingPage() {
  const { code } = useLocalSearchParams<{code?:string}>();
  return <ScrollView keyboardShouldPersistTaps="handled"><Meetings initial={meetingCode(code??"")}/></ScrollView>;
}
