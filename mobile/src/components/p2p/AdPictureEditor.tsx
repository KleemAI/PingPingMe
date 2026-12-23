import { useRef, useState } from "react";
import { Image, Modal, Pressable, StyleSheet, View, type GestureResponderEvent } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { ImagePickerAsset } from "expo-image-picker";
import { useTheme } from "@/lib/theme";
import { PHOTO_EDGE, PHOTO_QUALITY } from "@/shared/productPhotos";
import { ModalSafeArea } from "../ModalSafeArea";
import { Button, T } from "../ui";

const clamp = (v: number, max: number) => Math.max(0, Math.min(v, max));
const touch = ({ nativeEvent: { touches, pageX, pageY } }: GestureResponderEvent) => {
  const [a, b] = touches;
  return b ? { x: (a.pageX + b.pageX) / 2, y: (a.pageY + b.pageY) / 2,
    distance: Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY) } : { x: pageX, y: pageY, distance: 0 };
};

export function AdPictureEditor({ asset, onCancel, onSave }: {
  asset: ImagePickerAsset; onCancel: () => void; onSave: (photo: ImagePickerAsset) => void;
}) {
  const { c } = useTheme();
  const [stage, setStage] = useState({ width: 0, height: 0 });
  const frame = Math.max(1, Math.min(stage.width, stage.height, 600) - 32);
  const left = (stage.width - frame) / 2;
  const top = (stage.height - frame) / 2;
  const [rotation, setRotation] = useState(0);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState({ x: 0.5, y: 0.5, zoom: 1 });
  const gesture = useRef({ ...view, start: { x: 0, y: 0, distance: 0 }, offsetX: 0, offsetY: 0 });
  const width = rotation % 180 ? asset.height : asset.width;
  const height = rotation % 180 ? asset.width : asset.height;
  const side = Math.max(1, Math.round(Math.min(width, height) / view.zoom));
  const scale = frame / side;
  // The preview and saved picture share the same square in rotated image pixels.
  const area = {
    originX: clamp(Math.round(view.x * width - side / 2), width - side),
    originY: clamp(Math.round(view.y * height - side / 2), height - side),
    width: side, height: side,
  };
  const start = (event: GestureResponderEvent) => {
    const point = touch(event);
    const { pageX, pageY, locationX, locationY } = event.nativeEvent;
    gesture.current = { x: area.originX + side / 2, y: area.originY + side / 2,
      zoom: view.zoom, start: point,
      offsetX: point.x - pageX + locationX - stage.width / 2,
      offsetY: point.y - pageY + locationY - stage.height / 2 };
  };
  const move = (event: GestureResponderEvent) => {
    const point = touch(event);
    const { x, y, zoom, start: initial, offsetX, offsetY } = gesture.current;
    if (!!point.distance !== !!initial.distance) return start(event);
    const ratio = initial.distance ? point.distance / initial.distance : 1;
    // Keep the pixel between the fingers under the pinch as the zoom changes.
    const next = Math.max(1, Math.min(5, zoom * ratio));
    const before = Math.min(width, height) / (frame * zoom);
    const after = Math.min(width, height) / (frame * next);
    setView({
      x: (x + offsetX * before - (offsetX + point.x - initial.x) * after) / width,
      y: (y + offsetY * before - (offsetY + point.y - initial.y) * after) / height,
      zoom: next,
    });
  };
  const save = async () => {
    setSaving(true);
    try {
      const { ImageManipulator, SaveFormat } = await import("expo-image-manipulator");
      const editor = ImageManipulator.manipulate(asset.uri);
      try {
        if (rotation) editor.rotate(rotation);
        editor.crop(area);
        if (side > PHOTO_EDGE) editor.resize({ width: PHOTO_EDGE, height: PHOTO_EDGE });
        const result = await editor.renderAsync();
        try {
          const png = asset.mimeType === "image/png";
          const output = await result.saveAsync({ format: png ? SaveFormat.PNG : SaveFormat.JPEG, compress: PHOTO_QUALITY });
          onSave({ ...output, fileName: `listing-${Date.now()}.${png ? "png" : "jpg"}`, mimeType: png ? "image/png" : "image/jpeg" });
        } finally { result.release(); }
      } finally { editor.release(); }
    } catch {
      setFailed(true);
      setSaving(false);
    }
  };
  const tool = (icon: "remove" | "add" | "refresh-outline", label: string, press: () => void) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={press} disabled={saving}
      style={{ width: 46, height: 46, borderRadius: 23, backgroundColor: c.card2, alignItems: "center", justifyContent: "center" }}>
      <Ionicons name={icon} color={c.text} size={23} />
    </Pressable>
  );
  return (
    <Modal visible animationType="slide" onRequestClose={() => { if (!saving) onCancel(); }}>
      <ModalSafeArea style={{ flex: 1, backgroundColor: c.screen }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 12 }}>
          <Button title="Cancel" variant="ghost" onPress={onCancel} disabled={saving} />
          <Button title={saving ? "Saving…" : "Save"} onPress={save} disabled={saving || !width || !height} />
        </View>
        <View onLayout={({ nativeEvent: { layout } }) => setStage({ width: layout.width, height: layout.height })}
          onStartShouldSetResponder={() => !saving} onResponderGrant={start} onResponderMove={move}
          style={{ flex: 1, overflow: "hidden", backgroundColor: "#101214" }}>
          {stage.width > 0 && <>
            <Image source={{ uri: asset.uri }} resizeMode="stretch" pointerEvents="none"
              style={{ position: "absolute", width: asset.width * scale, height: asset.height * scale,
                left: left + ((width - asset.width) / 2 - area.originX) * scale,
                top: top + ((height - asset.height) / 2 - area.originY) * scale, transform: [{ rotate: rotation + "deg" }] }} />
            <View pointerEvents="none" style={[StyleSheet.absoluteFill, {
              borderColor: "rgba(0,0,0,0.64)", borderLeftWidth: left, borderRightWidth: left,
              borderTopWidth: top, borderBottomWidth: top,
            }]} />
            <View pointerEvents="none" style={{ position: "absolute", left, top, width: frame, height: frame, borderWidth: 1, borderColor: "#fff" }}>
              {(["33.33%", "66.67%"] as const).map(position => (
                <View key={position} style={StyleSheet.absoluteFill}>
                  <View style={{ position: "absolute", left: position, height: "100%", width: 1, backgroundColor: "#ffffff66" }} />
                  <View style={{ position: "absolute", top: position, width: "100%", height: 1, backgroundColor: "#ffffff66" }} />
                </View>
              ))}
            </View>
          </>}
        </View>
        <View style={{ alignItems: "center", gap: 10, paddingVertical: 12 }}>
          <T size={14} color={failed ? c.danger : c.muted}>{failed ? "Couldn't save this picture. Try again." : "Drag to position · Pinch to zoom"}</T>
          <View style={{ flexDirection: "row", gap: 16 }}>
            {tool("remove", "Zoom out", () => setView({ ...view, zoom: Math.max(1, view.zoom - 0.25) }))}
            {tool("add", "Zoom in", () => setView({ ...view, zoom: Math.min(5, view.zoom + 0.25) }))}
            {tool("refresh-outline", "Rotate picture", () => {
              setRotation((rotation + 90) % 360);
              setView({ ...view, x: 1 - view.y, y: view.x });
            })}
          </View>
        </View>
      </ModalSafeArea>
    </Modal>
  );
}
