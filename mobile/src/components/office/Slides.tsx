import { useState } from "react";
import { Image, Modal, Pressable, ScrollView, StatusBar, useWindowDimensions, View } from "react-native";
import { TextInput } from "@/components/Typography";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "@/lib/theme";
import { MAX_SLIDES, moveSlide, newSlide, points, SLIDE_BODY_MAX, SLIDE_TITLE_MAX, THEMES, type Deck, type Slide, type SlideLayout } from "@/lib/slides";
import { T } from "@/components/ui";
import { ModalSafeArea } from "@/components/ModalSafeArea";

/** One slide drawn at `width` (16:9). Everything scales with the width, so a thumbnail looks like the full slide. */
export function SlideView({ slide, width, imageUrl }: { slide: Slide; width: number; imageUrl: (id: string) => string }) {
  const th = THEMES[slide.theme] ?? THEMES[0];
  const h = (width * 9) / 16;
  const pad = width * 0.06;
  const list = points(slide);
  const img = slide.image ? <Image source={{ uri: imageUrl(slide.image) }} resizeMode="contain" style={{ width: "100%", height: "100%" }} /> : null;
  if (slide.layout === "title") {
    return (
      <View style={{ width, height: h, backgroundColor: th.bg, padding: pad, alignItems: "center", justifyContent: "center", gap: width * 0.02, overflow: "hidden" }}>
        {img && <View style={{ width: width * 0.3, height: h * 0.32 }}>{img}</View>}
        <T weight="700" color={th.text} size={width * 0.072} style={{ textAlign: "center", lineHeight: width * 0.085 }} numberOfLines={3}>{slide.title || "Title"}</T>
        {!!list.length && <View style={{ width: width * 0.12, height: Math.max(2, width * 0.006), backgroundColor: th.accent, borderRadius: 2 }} />}
        {!!list.length && <T color={th.text} size={width * 0.036} style={{ textAlign: "center", opacity: 0.9 }} numberOfLines={3}>{list.join(" · ")}</T>}
      </View>
    );
  }
  return (
    <View style={{ width, height: h, backgroundColor: th.bg, padding: pad, overflow: "hidden" }}>
      <T weight="700" color={th.text} size={width * 0.052} numberOfLines={2}>{slide.title || "Title"}</T>
      <View style={{ width: width * 0.08, height: Math.max(2, width * 0.005), backgroundColor: th.accent, borderRadius: 2, marginTop: width * 0.012, marginBottom: width * 0.02 }} />
      <View style={{ flex: 1, flexDirection: "row", gap: pad * 0.6 }}>
        <View style={{ flex: 1, gap: width * 0.008 }}>
          {list.slice(0, 8).map((p, i) => (
            <View key={i} style={{ flexDirection: "row", gap: width * 0.015 }}>
              <T color={th.accent} size={width * 0.034} weight="700">•</T>
              <T color={th.text} size={width * 0.034} style={{ flex: 1 }} numberOfLines={2}>{p}</T>
            </View>
          ))}
        </View>
        {img && <View style={{ width: "40%", height: "100%" }}>{img}</View>}
      </View>
    </View>
  );
}

/**
 * The presentation editor: the slide on top, its title / points / colour / photo below, and a strip of all slides
 * (tap one to edit it, + to add). Every change goes to onChange (which saves it).
 */
export function SlidesEditor({ deck, onChange, imageUrl, pickPhoto, busyPhoto, jump }: {
  deck: Deck; onChange: (d: Deck) => void; imageUrl: (id: string) => string;
  /** asks for a photo, uploads it and gives its file id (null: cancelled) */
  pickPhoto: () => Promise<string | null>;
  busyPhoto: boolean;
  /** show this slide (Find moves to the slide of the current match; `n` changes each time) */
  jump?: { slide: number; n: number };
}) {
  const { c } = useTheme();
  const { width } = useWindowDimensions();
  const [at, setAt] = useState(jump?.slide ?? 0);
  const [lastJump, setLastJump] = useState(jump?.n);
  if (lastJump !== jump?.n) {
    setLastJump(jump?.n);
    if (jump) setAt(jump.slide);
  }
  const i = Math.min(at, deck.slides.length - 1);
  const s = deck.slides[i];
  const set = (patch: Partial<Slide>) => onChange({ ...deck, slides: deck.slides.map((x, n) => (n === i ? { ...x, ...patch } : x)) });
  const add = () => {
    if (deck.slides.length >= MAX_SLIDES) return;
    const slides = [...deck.slides];
    slides.splice(i + 1, 0, newSlide("content", s.theme));
    onChange({ ...deck, slides });
    setAt(i + 1);
  };
  const duplicate = () => {
    if (deck.slides.length >= MAX_SLIDES) return;
    const slides = [...deck.slides];
    slides.splice(i + 1, 0, { ...newSlide(s.layout, s.theme), title: s.title, body: s.body, image: s.image });
    onChange({ ...deck, slides });
    setAt(i + 1);
  };
  const remove = () => {
    if (deck.slides.length <= 1) { onChange({ ...deck, slides: [newSlide("title", s.theme)] }); return; }
    onChange({ ...deck, slides: deck.slides.filter((_, n) => n !== i) });
    setAt(Math.max(0, i - 1));
  };
  const move = (to: number) => { if (to < 0 || to >= deck.slides.length) return; onChange(moveSlide(deck, i, to)); setAt(to); };

  const field = { borderWidth: 1, borderColor: c.border, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, color: c.text, backgroundColor: c.card, fontSize: 15 };

  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ padding: 14, gap: 12, paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
        <View style={{ borderRadius: 12, overflow: "hidden", borderWidth: 1, borderColor: c.border, alignSelf: "center" }}>
          <SlideView slide={s} width={width - 30} imageUrl={imageUrl} />
        </View>
        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
          <Tool icon="chevron-back" label="Move" onPress={() => move(i - 1)} disabled={i === 0} />
          <Tool icon="chevron-forward" label="Move" onPress={() => move(i + 1)} disabled={i === deck.slides.length - 1} />
          <Tool icon="copy-outline" label="Duplicate" onPress={duplicate} disabled={deck.slides.length >= MAX_SLIDES} />
          <Tool icon={s.image ? "image" : "image-outline"} label={busyPhoto ? "Adding…" : s.image ? "Remove photo" : "Photo"} disabled={busyPhoto}
            onPress={async () => { if (s.image) set({ image: undefined }); else { const id = await pickPhoto(); if (id) set({ image: id }); } }} />
          <Tool icon="trash-outline" label="Delete" onPress={remove} danger />
        </View>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <LayoutChip selected={s.layout === "title"} onSelect={() => set({ layout: "title" })} l="title" label="Title slide" />
          <LayoutChip selected={s.layout === "content"} onSelect={() => set({ layout: "content" })} l="content" label="Title & points" />
        </View>
        <TextInput value={s.title} onChangeText={(t) => set({ title: t })} placeholder="Title" placeholderTextColor={c.muted} maxLength={SLIDE_TITLE_MAX} style={[field, { fontSize: 17, fontWeight: "600" }]} />
        <TextInput value={s.body} onChangeText={(t) => set({ body: t })} multiline placeholder={s.layout === "title" ? "Subtitle (optional)" : "One point per line"} placeholderTextColor={c.muted} maxLength={SLIDE_BODY_MAX}
          style={[field, { minHeight: 110, textAlignVertical: "top" }]} />
        <View style={{ gap: 6 }}>
          <T size={12.5} muted weight="600">COLOUR</T>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
            {THEMES.map((th, n) => (
              <Pressable key={th.name} onPress={() => set({ theme: n })} accessibilityLabel={th.name}
                style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: th.bg, borderWidth: s.theme === n ? 3 : 1, borderColor: s.theme === n ? c.accent : c.border, alignItems: "center", justifyContent: "center" }}>
                <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: th.accent }} />
              </Pressable>
            ))}
          </View>
        </View>
      </ScrollView>
      <View style={{ borderTopWidth: 1, borderColor: c.border, backgroundColor: c.card }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ padding: 10, gap: 8, alignItems: "center" }}>
          {deck.slides.map((x, n) => (
            <Pressable key={x.id} onPress={() => setAt(n)} accessibilityLabel={`Slide ${n + 1}`} style={{ borderRadius: 6, borderWidth: 2, borderColor: n === i ? c.accent : "transparent" }}>
              <View pointerEvents="none" style={{ borderRadius: 4, overflow: "hidden" }}><SlideView slide={x} width={96} imageUrl={imageUrl} /></View>
              <T size={10.5} muted style={{ textAlign: "center" }}>{n + 1}</T>
            </Pressable>
          ))}
          {deck.slides.length < MAX_SLIDES && (
            <Pressable onPress={add} accessibilityLabel="Add slide" style={{ width: 96, height: 54, borderRadius: 6, borderWidth: 1.5, borderStyle: "dashed", borderColor: c.muted, alignItems: "center", justifyContent: "center", marginBottom: 14 }}>
              <Ionicons name="add" size={24} color={c.muted} />
            </Pressable>
          )}
        </ScrollView>
      </View>
    </View>
  );
}

/** Full-screen show: tap the right side for the next slide, the left side to go back. */
export function SlidesPlayer({ deck, open, onClose, imageUrl }: { deck: Deck; open: boolean; onClose: () => void; imageUrl: (id: string) => string }) {
  const { width, height } = useWindowDimensions();
  const [n, setN] = useState(0);
  const [viewport, setViewport] = useState<{ width: number; height: number } | null>(null);
  const w = Math.min(viewport?.width ?? width, ((viewport?.height ?? height) * 16) / 9);
  const i = Math.min(n, deck.slides.length - 1);
  return (
    <Modal visible={open} animationType="fade" onRequestClose={onClose} supportedOrientations={["portrait", "landscape"]} onShow={() => setN(0)}>
      <StatusBar hidden />
      <ModalSafeArea style={{ backgroundColor: "#000" }}>
      <View onLayout={({ nativeEvent: { layout } }) => setViewport({ width: layout.width, height: layout.height })}
        style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
        <SlideView slide={deck.slides[i]} width={w} imageUrl={imageUrl} />
        <Pressable style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: "40%" }} onPress={() => setN(Math.max(0, i - 1))} accessibilityLabel="Previous slide" />
        <Pressable style={{ position: "absolute", right: 0, top: 0, bottom: 0, width: "60%" }} onPress={() => (i < deck.slides.length - 1 ? setN(i + 1) : onClose())} accessibilityLabel="Next slide" />
        <Pressable onPress={onClose} hitSlop={12} accessibilityLabel="Stop the show" style={{ position: "absolute", top: 18, right: 18, backgroundColor: "rgba(0,0,0,.5)", borderRadius: 20, padding: 6 }}>
          <Ionicons name="close" size={24} color="#fff" />
        </Pressable>
        <View style={{ position: "absolute", bottom: 16, backgroundColor: "rgba(0,0,0,.5)", borderRadius: 12, paddingHorizontal: 10, paddingVertical: 3 }}>
          <T size={12.5} color="#fff">{i + 1} / {deck.slides.length}</T>
        </View>
      </View>
      </ModalSafeArea>
    </Modal>
  );
}

const Tool = ({ icon, label, onPress, disabled, danger }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; disabled?: boolean; danger?: boolean }) => {
  const { c } = useTheme();
  return (
  <Pressable onPress={onPress} disabled={disabled} accessibilityLabel={label} style={({ pressed }) => ({ alignItems: "center", gap: 2, paddingVertical: 6, paddingHorizontal: 8, borderRadius: 10, opacity: disabled ? 0.35 : 1, backgroundColor: pressed ? c.border : "transparent" })}>
    <Ionicons name={icon} size={20} color={danger ? "#e11d48" : c.text} />
    <T size={11} muted>{label}</T>
  </Pressable>
  );
};
const LayoutChip = ({ l, label, selected, onSelect }: { selected: boolean; onSelect: () => void; l: SlideLayout; label: string }) => {
  const { c } = useTheme();
  return (
  <Pressable onPress={onSelect} style={{ paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: selected ? c.accent : c.border, backgroundColor: selected ? c.accentSoft : "transparent" }}>
    <T size={13} weight={selected ? "700" : "500"} color={selected ? c.accentStrong : c.text}>{label}</T>
  </Pressable>
  );
};
