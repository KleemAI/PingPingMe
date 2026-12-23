import { useEffect, useState } from "react";
import { ActivityIndicator, Image, Modal, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { fileUri } from "@/lib/media";
import { useStore } from "@/lib/store";
import { productPhotos, type PhotoSource } from "@/shared/productPhotos";
import { ModalSafeArea } from "./ModalSafeArea";
import { T } from "./ui";

type PhotoProps = { name: string; full?: boolean; backdrop?: boolean };

export function PhotoFrame({ uri, name, full, backdrop }: PhotoProps & { uri: string }) {
  return (
    <>
      {backdrop && <View pointerEvents="none" style={StyleSheet.absoluteFill} accessible={false} importantForAccessibility="no-hide-descendants">
        <Image source={{ uri }} blurRadius={24} resizeMode="cover" resizeMethod="resize" style={[StyleSheet.absoluteFill, { opacity: 0.68, transform: [{ scale: 1.12 }] }]} />
      </View>}
      <Image source={{ uri }} accessibilityLabel={name} resizeMode={full ? "contain" : "cover"} resizeMethod="resize" style={{ width: "100%", height: "100%" }} />
    </>
  );
}

export function ProductImage({ id, name, full, backdrop }: PhotoProps & { id: string }) {
  const { server, token } = useStore();
  const [image, setImage] = useState<{ key: string; uri: string | null }>();
  const key = JSON.stringify([id, server, token]);
  useEffect(() => {
    let live = true;
    fileUri(id, server, token).then((uri) => { if (live) setImage({ key, uri }); });
    return () => { live = false; };
  }, [id, server, token, key]);
  if (image?.key !== key) return <ActivityIndicator color="#888" />;
  if (!image.uri) return <Ionicons name="image-outline" size={24} color="#888" accessibilityLabel="Photo unavailable" />;
  return <PhotoFrame uri={image.uri} name={name} full={full} backdrop={backdrop} />;
}

export function ProductGallery({ product, name, previewOnly = false }: { product: PhotoSource; name: string; previewOnly?: boolean }) {
  const photos = productPhotos(product);
  const [index, setIndex] = useState<number | null>(null);
  const count = photos.length;
  if (!count) return null;
  const current = Math.min(index ?? 0, count - 1);
  const close = () => setIndex(null);
  const arrow = (delta: number) => (
    <Pressable accessibilityRole="button" accessibilityLabel={delta < 0 ? "Previous photo" : "Next photo"}
      onPress={() => setIndex((current + delta + count) % count)} style={{ padding: 14 }}>
      <Ionicons name={delta < 0 ? "chevron-back" : "chevron-forward"} size={26} color="white" />
    </Pressable>
  );
  const cover = (
    <View style={{ width: "100%", height: "100%", alignItems: "center", justifyContent: "center" }}>
      <ProductImage id={photos[0].id} name={name} />
      {count > 1 && <View style={{ position: "absolute", bottom: 4, right: 4, flexDirection: "row", alignItems: "center", gap: 3, backgroundColor: "#000b", paddingHorizontal: 6, paddingVertical: 2, borderRadius: 12 }}>
        <Ionicons name="images-outline" size={13} color="white" /><T size={11} color="white" weight="600">{count}</T>
      </View>}
    </View>
  );
  if (previewOnly) return cover;
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={`View ${name}, ${count} photos`} onPress={() => setIndex(0)} style={{ width: "100%", height: "100%" }}>{cover}</Pressable>
      {index !== null && <Modal visible animationType="fade" onRequestClose={close}>
        <ModalSafeArea style={{ backgroundColor: "#101113" }}>
          <View style={{ flexDirection: "row", alignItems: "center", paddingLeft: 18 }}>
            <T color="white" size={16} weight="600" numberOfLines={1} style={{ flex: 1 }}>{name}</T>
            <Pressable accessibilityRole="button" accessibilityLabel="Close photos" onPress={close} style={{ padding: 16 }}>
              <Ionicons name="close" size={26} color="white" />
            </Pressable>
          </View>
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
            <ProductImage id={photos[current].id} name={`${name}, photo ${current + 1}`} full />
          </View>
          {count > 1 && <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 24, paddingVertical: 12 }}>
            {arrow(-1)}<T color="white" weight="600">{current + 1} / {count}</T>{arrow(1)}
          </View>}
        </ModalSafeArea>
      </Modal>}
    </>
  );
}
