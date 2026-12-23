import { useEffect, useLayoutEffect, useRef, useState, type ComponentRef } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { ImagePickerAsset } from "expo-image-picker";
import { useTheme } from "@/lib/theme";
import type { PhotoDraft } from "@/shared/productPhotos";
import { ModalSafeArea } from "./ModalSafeArea";
import { PhotoFrame, ProductImage } from "./ProductGallery";
import { T } from "./ui";

type Photo = PhotoDraft<ImagePickerAsset>;
type Props = { photos: Photo[]; selected: number; select: (index: number) => void; disabled: boolean };
const THUMB = 58;
const GAP = 7;

function Picture({ photo, index, full, backdrop }: { photo: Photo; index: number; full?: boolean; backdrop?: boolean }) {
  const props = { name: `Photo ${index + 1}`, full, backdrop };
  return photo.asset ? <PhotoFrame uri={photo.asset.uri} {...props} /> : <ProductImage id={photo.id} {...props} />;
}

function Thumbnails({ photos, selected, select, disabled, expanded }: Props & { expanded: boolean }) {
  const { c } = useTheme();
  const strip = useRef<ComponentRef<typeof ScrollView>>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (width) strip.current?.scrollTo({ x: Math.max(0, selected * (THUMB + GAP) - (width - THUMB) / 2), animated: true });
  }, [selected, width, photos.length]);
  if (photos.length < 2) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} ref={strip} keyboardShouldPersistTaps="handled" style={styles.strip}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)} contentContainerStyle={{ gap: GAP }}>
      {photos.map((photo, i) => (
        <Pressable key={photo.id ?? i} accessibilityRole="button" accessibilityState={{ selected: selected === i }}
          accessibilityLabel={`View photo ${i + 1}${i === 0 ? ", cover" : ""}`} disabled={disabled} onPress={() => select(i)}
          style={[styles.thumb, { borderColor: selected === i ? (expanded ? "#fff" : c.accentStrong) : "transparent" }]}>
          <View style={[styles.thumbImage, { backgroundColor: c.card2 }]}>
            <Picture photo={photo} index={i} />
            {i === 0 && <View style={styles.star}><Ionicons name="star" size={10} color="#fff" /></View>}
          </View>
        </Pressable>
      ))}
    </ScrollView>
  );
}

/** Keep thumbnail taps and page swipes in sync. Only decode the current photo and its neighbors at preview size. */
function Pages({ photos, selected, select, disabled, expand }: Props & { expand?: () => void }) {
  const pager = useRef<ComponentRef<typeof ScrollView>>(null);
  const page = useRef({ index: 0, width: 0 });
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    // Only reposition for thumbnail taps or a resize. Let the user's swipe finish on its own.
    if (!width || (page.current.index === selected && page.current.width === width)) return;
    page.current = { index: selected, width };
    pager.current?.scrollTo({ x: selected * width, animated: false });
  }, [selected, width]);

  return (
    <View style={expand ? styles.preview : styles.grow} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {width > 0 && <ScrollView horizontal pagingEnabled ref={pager} showsHorizontalScrollIndicator={false} scrollEnabled={!disabled && photos.length > 1}
        keyboardShouldPersistTaps="handled" bounces={false} scrollEventThrottle={32} onScroll={({ nativeEvent }) => {
          if (disabled) return;
          const next = Math.max(0, Math.min(photos.length - 1, Math.round(nativeEvent.contentOffset.x / width)));
          if (page.current.index === next) return;
          page.current = { index: next, width };
          select(next);
        }}>
        {photos.map((photo, index) => (
          <Pressable key={photo.id ?? index} style={[styles.frame, { width }]} disabled={!expand || disabled} onPress={expand}
            accessibilityRole={expand ? "button" : "image"} accessibilityLabel={expand ? `Expand photo ${index + 1}` : `Photo ${index + 1}`}
            accessibilityElementsHidden={index !== selected} importantForAccessibility={index === selected ? "auto" : "no-hide-descendants"}>
            {Math.abs(index - selected) <= 1 && <Picture photo={photo} index={index} full backdrop={!!expand} />}
          </Pressable>
        ))}
      </ScrollView>}
      {expand && <View pointerEvents="none" style={styles.overlay}>
        <View style={styles.badge}>
          {selected === 0 && <Ionicons name="star" color="#ffdc83" size={13} />}
          <T color="#fff" weight="600" size={12}>{selected === 0 ? "Cover" : `${selected + 1} of ${photos.length}`}</T>
        </View>
        <View style={styles.expand}><Ionicons name="expand-outline" size={18} color="#fff" /></View>
      </View>}
    </View>
  );
}

export function ProductPhotoPreview(props: Props) {
  const [expanded, setExpanded] = useState(false);
  const close = () => setExpanded(false);
  return (
    <>
      <Pages {...props} disabled={props.disabled || expanded} expand={() => setExpanded(true)} />
      <Thumbnails {...props} expanded={false} />
      {expanded && <Modal visible animationType="fade" onRequestClose={close}>
        <ModalSafeArea style={styles.fullscreen}>
          <View style={styles.top}>
            <T size={15} color="#fff" weight="600">{props.selected + 1} of {props.photos.length}{props.selected === 0 ? "   ·   Cover" : ""}</T>
            <Pressable accessibilityRole="button" accessibilityLabel="Close preview" onPress={close} style={styles.close}>
              <Ionicons name="close" color="#fff" size={24} />
            </Pressable>
          </View>
          <Pages {...props} />
          <View style={styles.bottom}><Thumbnails {...props} expanded /></View>
        </ModalSafeArea>
      </Modal>}
    </>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1 },
  preview: { width: "100%", aspectRatio: 1.36, maxHeight: 340, backgroundColor: "#1b2335", borderRadius: 18, overflow: "hidden" },
  frame: { height: "100%", alignItems: "center", justifyContent: "center", overflow: "hidden" },
  overlay: { position: "absolute", left: 12, top: 12, right: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  badge: { flexDirection: "row", gap: 5, alignItems: "center", backgroundColor: "#101827b8", borderRadius: 18, paddingVertical: 6, paddingHorizontal: 11 },
  expand: { backgroundColor: "#1018279e", padding: 8, borderRadius: 18 },
  strip: { flexGrow: 0, height: THUMB },
  thumb: { width: THUMB, height: THUMB, borderRadius: 15, borderWidth: 2, padding: 2 },
  thumbImage: { flex: 1, borderRadius: 11, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  star: { position: "absolute", left: 3, bottom: 3, backgroundColor: "#101827bc", padding: 4, borderRadius: 10 },
  fullscreen: { backgroundColor: "#0c1019" },
  top: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 14, paddingLeft: 20 },
  close: { width: 44, height: 44, borderRadius: 22, backgroundColor: "#ffffff1f", alignItems: "center", justifyContent: "center" },
  bottom: { alignSelf: "center", maxWidth: "100%", padding: 16 },
});
