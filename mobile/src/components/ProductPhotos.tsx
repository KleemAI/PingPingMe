import { useEffect, useState } from "react";
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import { useTheme } from "@/lib/theme";
import { useStore } from "@/lib/store";
import { prepareProductPhoto } from "@/lib/productPhoto";
import { makeCover, PHOTO_LIMIT, productPhotos, uploadPhotos, type PhotoDraft, type PhotoSource } from "@/shared/productPhotos";
import { AdPictureEditor } from "./p2p/AdPictureEditor";
import { ProductPhotoPreview } from "./ProductPhotoPreview";
import { T, type IconName } from "./ui";

type Asset = ImagePicker.ImagePickerAsset;
type Photo = PhotoDraft<Asset>;
const native = Platform.OS !== "web";

// Three small photo prints for the empty state. No network images or camera access needed.
function PhotoArt() {
  const { dark } = useTheme();
  const borderColor = dark ? "#485472" : "#fff";
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.art}>
      {[
        { angle: "-16deg", x: -50, y: 5, sky: "#ffd5b1", sun: "#fff2cc", far: "#fb9c70", near: "#d95152" },
        { angle: "16deg", x: 50, y: 5, sky: "#c4beff", sun: "#fff2ff", far: "#8977eb", near: "#5447bd" },
        { angle: "-3deg", x: 0, y: -3, sky: "#a3dbff", sun: "#fff", far: "#4caaf4", near: "#1760c7" },
      ].map((print) => (
        <View key={print.sky} style={[styles.print, { borderColor, backgroundColor: print.sky, transform: [
          { translateX: print.x }, { translateY: print.y }, { rotate: print.angle },
        ] }]}>
          <View style={[styles.sun, { backgroundColor: print.sun }]} />
          <View style={[styles.hill, { backgroundColor: print.far }]} />
          <View style={[styles.foreground, { backgroundColor: print.near }]} />
        </View>
      ))}
      <View style={styles.sparkle}><Ionicons name="sparkles" color={dark ? "#c5bcff" : "#8473e7"} size={19} /></View>
      <View style={styles.glint}><Ionicons name="sparkles" color={dark ? "#9bcbff" : "#61a4f4"} size={14} /></View>
    </View>
  );
}

function PickerButton({ icon, label, onPress, disabled, primary, compact }: {
  icon: IconName; label: string; onPress: () => void; disabled: boolean; primary?: boolean; compact?: boolean;
}) {
  const { c } = useTheme();
  const color = primary ? "#fff" : compact ? c.accentStrong : c.text;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [
        styles.choose, compact ? styles.quick : styles.grow,
        { backgroundColor: primary ? c.accent : compact ? c.accentSoft : c.card, opacity: disabled ? 0.5 : pressed ? 0.78 : 1 },
        primary && styles.primary, pressed && styles.pressed,
      ]}>
      <Ionicons name={icon} size={20} color={color} />
      {!compact && <T size={14} weight="600" color={color}>{label}</T>}
    </Pressable>
  );
}

function PhotoAction({ icon, label, color, onPress, disabled }: {
  icon: IconName; label: string; color: string; onPress: () => void; disabled: boolean;
}) {
  const { c } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} disabled={disabled}
      style={({ pressed }) => [styles.action, styles.grow, { backgroundColor: pressed ? c.border : c.card2 }]}>
      <Ionicons name={icon} color={color} size={17} /><T size={13} weight="600" color={color}>{label}</T>
    </Pressable>
  );
}

export function useProductPhotos(initial?: PhotoSource) {
  const { c, dark } = useTheme();
  const { upload } = useStore();
  const [photos, setPhotos] = useState<Photo[]>(() => productPhotos(initial));
  const [cache] = useState(() => new WeakMap<Asset, string>());
  const [editing, setEditing] = useState<Asset>();
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  const [selected, select] = useState(0);
  const [removed, setRemoved] = useState<{ photo: Photo; index: number }>();
  const [picking, setPicking] = useState(false);
  const remaining = PHOTO_LIMIT - photos.length;
  const current = photos[selected];
  const canCrop = native && current?.asset && current.asset.mimeType !== "image/gif";

  useEffect(() => {
    if (!removed) return;
    const timer = setTimeout(() => setRemoved(undefined), 6000);
    return () => clearTimeout(timer);
  }, [removed]);

  const remove = () => {
    setRemoved({ photo: current, index: selected });
    setPhotos(photos.filter((_, i) => i !== selected));
    select(Math.max(0, Math.min(selected, photos.length - 2)));
    setError("");
  };
  const undo = () => {
    if (!removed) return;
    const restored = [...photos];
    restored.splice(removed.index, 0, removed.photo);
    setPhotos(restored);
    select(removed.index);
    setRemoved(undefined);
    setError("");
  };
  const cover = () => {
    setPhotos(makeCover(photos, selected));
    select(0);
    setRemoved(undefined);
  };
  const pick = async (camera: boolean) => {
    if (picking || !remaining) return;
    setError("");
    // Browsers can close a file chooser without delivering a cancellation event.
    if (native) setPicking(true);
    try {
      if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted)
        return setError("Allow camera access to take a photo.");
      const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], quality: 1, allowsEditing: false };
      const result = camera ? await ImagePicker.launchCameraAsync(opts)
        : await ImagePicker.launchImageLibraryAsync({ ...opts, allowsMultipleSelection: true, orderedSelection: true, selectionLimit: remaining });
      if (result.canceled || !result.assets.length) return;
      if (result.assets.length > remaining) return setError(`Choose up to ${remaining} more ${remaining === 1 ? "photo" : "photos"}.`);
      setPhotos([...photos, ...result.assets.map((asset) => ({ asset }))]);
      select(photos.length);
      setRemoved(undefined);
    } catch {
      setError(camera ? "Couldn’t open the camera." : "Couldn’t open your photos.");
    } finally {
      setPicking(false);
    }
  };
  const save = async () => {
    setError("");
    setRemoved(undefined);
    try {
      return await uploadPhotos(photos, cache, async (asset, edited) => {
        const file = await prepareProductPhoto(asset, edited);
        return upload(file, { raw: true });
      }, setProgress);
    } catch {
      setError("Couldn’t upload a photo. Try again or remove it.");
      return null;
    }
  };

  const picker = (busy: boolean) => {
    const disabled = busy || picking;
    const library = () => pick(false);
    const camera = () => pick(true);
    return (
      <View style={styles.section}>
        {editing && <AdPictureEditor asset={editing} onCancel={() => setEditing(undefined)} onSave={(asset) => {
          setPhotos(photos.map((photo) => photo.asset === editing ? { asset, edited: true } : photo));
          setEditing(undefined);
        }} />}
        <View style={styles.header}>
          <View style={[styles.row, styles.grow]}>
            <T size={16} weight="600">Product photos</T>
            <View style={[styles.count, { backgroundColor: c.accentSoft }]}>
              <T size={12} weight="600" color={c.accentStrong}>{photos.length} / {PHOTO_LIMIT}</T>
            </View>
          </View>
          {!!current && remaining > 0 && <View style={styles.row}>
            {native && <PickerButton compact icon="camera-outline" label="Camera" onPress={camera} disabled={disabled} />}
            <PickerButton compact primary icon="add" label="Add photos" onPress={library} disabled={disabled} />
          </View>}
        </View>
        {!current ? (
          <View style={[styles.empty, {
            backgroundColor: dark ? "#18283e" : "#edf5ff", borderColor: dark ? "#354a66" : "#d8e6fa",
            backgroundImage: dark
              ? "linear-gradient(140deg, #183348 0%, #202b46 55%, #302944 100%)"
              : "linear-gradient(140deg, #e4f2ff 0%, #f0f6ff 51%, #eeeaff 100%)",
          }]}>
            <Pressable accessible={false} disabled={disabled} onPress={library} style={styles.hero}>
              <PhotoArt />
              <T size={16} weight="600">Show your product</T>
              <T size={13} muted style={styles.caption}>Your first photo is the cover. You can change it anytime.</T>
            </Pressable>
            <View style={styles.row}>
              <PickerButton primary icon="images-outline" label="Add photos" disabled={disabled} onPress={library} />
              {native && <PickerButton icon="camera-outline" label="Camera" disabled={disabled} onPress={camera} />}
            </View>
          </View>
        ) : (
          <View style={[styles.card, { backgroundColor: c.card, borderColor: c.border }]}>
            <ProductPhotoPreview photos={photos} selected={selected} select={select} disabled={disabled} />
            <View style={styles.row}>
              {selected !== 0 && <PhotoAction icon="star-outline" color={c.accentStrong} label="Set cover" onPress={cover} disabled={disabled} />}
              {canCrop && <PhotoAction icon="crop-outline" label="Crop" color={c.text} onPress={() => setEditing(current.asset)} disabled={disabled} />}
              <PhotoAction icon="trash-outline" label="Remove" color={c.danger} onPress={remove} disabled={disabled} />
            </View>
          </View>
        )}
        {removed && <View style={[styles.notice, { backgroundColor: c.card2 }]}>
          <T size={13} style={styles.grow}>Photo removed</T>
          <Pressable accessibilityRole="button" accessibilityLabel="Undo" disabled={disabled} onPress={undo} style={styles.action}>
            <Ionicons name="arrow-undo-outline" size={16} color={c.accentStrong} />
            <T size={14} weight="600" color={c.accentStrong}>Undo</T>
          </Pressable>
        </View>}
        {!!progress && <View style={styles.row} accessibilityLiveRegion="polite">
          <ActivityIndicator color={c.accentStrong} /><T size={13} color={c.accentStrong}>{progress}</T>
        </View>}
        {!!error && <View style={styles.row} accessibilityRole="alert">
          <Ionicons name="alert-circle-outline" size={18} color={c.danger} /><T size={13} color={c.danger} style={styles.grow}>{error}</T>
        </View>}
      </View>
    );
  };
  return { picker, save };
}

const styles = StyleSheet.create({
  section: { gap: 10 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  row: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  grow: { flex: 1 },
  count: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 14 },
  empty: { padding: 15, gap: 16, borderWidth: 1, borderRadius: 23 },
  hero: { alignItems: "center", gap: 4 },
  caption: { textAlign: "center", maxWidth: 240, lineHeight: 18 },
  art: { width: 212, height: 92, alignItems: "center", justifyContent: "center", marginBottom: 4 },
  print: { width: 69, height: 66, borderWidth: 4, borderRadius: 16, position: "absolute", overflow: "hidden", boxShadow: "0 5px 10px rgba(28,56,116,0.18)" },
  sun: { position: "absolute", width: 14, height: 14, top: 9, left: 10, borderRadius: 8 },
  hill: { position: "absolute", width: 64, height: 64, transform: [{ rotate: "45deg" }], left: 12, top: 26, borderRadius: 10 },
  foreground: { position: "absolute", width: 63, height: 63, transform: [{ rotate: "40deg" }], left: -18, top: 38, borderRadius: 11 },
  sparkle: { position: "absolute", top: 1, right: 7 },
  glint: { position: "absolute", left: 3, bottom: 17 },
  choose: { minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, borderRadius: 16, paddingHorizontal: 8 },
  primary: { boxShadow: "0 4px 10px rgba(23,105,210,0.18)" },
  pressed: { transform: [{ scale: 0.97 }] },
  quick: { width: 44, minHeight: 44, borderRadius: 22 },
  card: { padding: 9, gap: 10, borderWidth: 1, borderRadius: 26 },
  action: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, minHeight: 44, paddingHorizontal: 5, borderRadius: 14 },
  notice: { flexDirection: "row", alignItems: "center", borderRadius: 14, paddingHorizontal: 12 },
});
