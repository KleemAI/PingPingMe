import { Alert, View } from "react-native";
import { useStore } from "@/lib/store";
import { usePersonalChats } from "@/lib/people";
import { Button } from "./ui";

export function ChatPhoto({ groupId }: { groupId?: string }) {
  const { act, toast } = useStore();
  const { reload } = usePersonalChats();
  const save = async (photo: string | null) => {
    await act(groupId ? "group.photo" : "profile.photo", { groupId, photo }, photo ? "Photo updated" : "Photo removed");
    await reload();
  };
  const choose = async () => {
    try {
      const picker = await import("expo-image-picker");
      const result = await picker.launchImageLibraryAsync({mediaTypes: ["images"], allowsEditing: true, aspect: [1,1]});
      if (result.canceled) return;
      const { ImageManipulator, SaveFormat } = await import("expo-image-manipulator");
      const { width, height, uri } = result.assets[0];
      const side = Math.min(width,height);
      const photo = await ImageManipulator.manipulate(uri).crop({originX: Math.floor((width-side)/2), originY: Math.floor((height-side)/2), width:side, height:side}).resize({width:128,height:128}).renderAsync();
      const output = await photo.saveAsync({format:SaveFormat.JPEG, compress:0.74, base64:true});
      if (output.base64) await save("data:image/jpeg;base64," + output.base64);
    } catch { toast("Could not set photo. Try another image.", "error"); }
  };
  return <View style={{gap:6}}>
    <Button variant="outline" title={groupId ? "Change group photo" : "My profile photo"} onPress={choose} />
    <Button variant="outline" title="Remove photo" onPress={() => Alert.alert("Remove photo?", "Show initials or the group icon instead.", [{text:"Cancel"}, {text:"Remove", onPress:() => void save(null).catch(() => {})}])} />
  </View>;
}
