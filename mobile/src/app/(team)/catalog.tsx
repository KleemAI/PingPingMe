import { useState } from "react";
import { FlatList, View } from "react-native";
import { useTeam } from "@/lib/store";
import { screenSurface, useTheme } from "@/lib/theme";
import { ProductGallery } from "@/components/ProductGallery";
import { rupees } from "@/lib/format";
import type { Product } from "@/lib/types";
import { useProductPhotos } from "@/components/ProductPhotos";
import { Button, Chips, Empty, Input, Pill, Select, Sheet, T } from "@/components/ui";

type F = "pending" | "live" | "hidden";

/** Team: review reseller proposals (set the customer price) and show / hide products. */
export default function Catalog() {
  const { c } = useTheme();
  const { db, act } = useTeam();
  const products = db.products ?? [];
  const [f, setF] = useState<F>(products.some((p) => p.status === "pending") ? "pending" : "live");
  const [edit, setEdit] = useState<Product | "new" | null>(null);
  const [review, setReview] = useState<Product | null>(null);
  const live = (p: Product) => p.status === "approved" && p.active;
  const list = products.filter((p) => (f === "pending" ? p.status === "pending" : f === "live" ? live(p) : !live(p) && p.status !== "pending"));
  const reseller = (id?: string) => db.resellers.find((r) => r.id === id)?.name;
  const payload = (p: Product) => ({ id: p.id, name: p.name, description: p.description, category: p.category, kind: p.kind, price: p.price ?? "", unit: p.unit });

  return (
    <View style={{ flex: 1, ...screenSurface(c, c.screen) }}>
      <Chips<F> value={f} onChange={setF} items={[
        { id: "pending", label: "Reseller proposals", count: products.filter((p) => p.status === "pending").length },
        { id: "live", label: "Live", count: products.filter(live).length },
        { id: "hidden", label: "Hidden / rejected", count: products.filter((p) => !live(p) && p.status !== "pending").length },
      ]} />
      <FlatList
        data={list}
        keyExtractor={(p) => p.id}
        contentContainerStyle={{ paddingBottom: 40 }}
        ListHeaderComponent={<View style={{ paddingHorizontal: 14, paddingBottom: 12, gap: 8 }}>
          <Button title="Add product" icon="add" onPress={() => setEdit("new")} />
          <T muted size={12.5}>Customers never see a reseller or their price.</T>
        </View>}
        ListEmptyComponent={<Empty icon="bag-handle-outline" title="Nothing here" />}
        renderItem={({ item: p }) => (
          <View style={{ flexDirection: "row", gap: 12, alignItems: "center", paddingHorizontal: 16, paddingVertical: 16, backgroundColor: c.card, borderBottomWidth: 1, borderColor: c.border }}>
            <View style={{ width: 48, height: 48, borderRadius: 10, backgroundColor: c.card2, overflow: "hidden" }}>
              {p.image && <ProductGallery product={p} name={p.name} />}
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <T size={16} weight="600" numberOfLines={2}>{p.name}</T>
              <T muted size={12.5} numberOfLines={2}>{p.category} · {p.price ? `${rupees(p.price)} / ${p.unit}` : "Ask for price"}{p.resellerId ? ` · from ${reseller(p.resellerId) ?? "reseller"}${p.resellerPrice ? ` at ${rupees(p.resellerPrice)}` : ""}` : ""}</T>
              {p.status === "rejected" && <Pill tone="red" label="Rejected" />}
            </View>
            {p.status === "pending"
              ? <Button small title="Review" onPress={() => setReview(p)} />
              : p.status === "approved" && <View style={{ gap: 6 }}>
                <Button small title="Edit" onPress={() => setEdit(p)} />
                <Button small variant="outline" title={p.active ? "Hide" : "Show"} onPress={() => act("product.save", { ...payload(p), active: !p.active }, p.active ? "Hidden from customers" : "Visible to customers")} />
              </View>}
          </View>
        )}
      />
      {edit && <ProductSheet product={edit === "new" ? undefined : edit} onClose={() => setEdit(null)} />}
      {review && <ReviewSheet product={review} reseller={reseller(review.resellerId)} onClose={() => setReview(null)} />}
    </View>
  );
}

function ProductSheet({ product, onClose }: { product?: Product; onClose: () => void }) {
  const { db, act } = useTeam();
  const photos = useProductPhotos(product);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({
    name: product?.name ?? "", description: product?.description ?? "", category: product?.category ?? db.settings.categories[0],
    kind: product?.kind ?? "product", price: product?.price ? String(product.price) : "", unit: product?.unit ?? "piece",
  });
  const set = (key: keyof typeof f) => (value: string) => setF((prev) => ({ ...prev, [key]: value }));
  const save = async () => {
    setBusy(true);
    try {
      const images = await photos.save();
      if (!images) return;
      await act("product.save", { id: product?.id, ...f, images }, product ? "Saved" : "Added to the catalog");
      onClose();
    } finally { setBusy(false); }
  };
  return (
    <Sheet open onClose={onClose} title={product ? "Edit product" : "Add product or service"}>
      <Input label="Name" value={f.name} onChangeText={set("name")} maxLength={200} />
      <Input label="Description" multiline value={f.description} onChangeText={set("description")} maxLength={2000} />
      <Select label="Category" value={f.category} onChange={set("category")} options={db.settings.categories.map((x) => ({ value: x, label: x }))} />
      <Select label="Type" value={f.kind} onChange={set("kind")} options={[{ value: "product", label: "Product" }, { value: "service", label: "Service" }]} />
      <Input label="Customer price (₹)" value={f.price} onChangeText={set("price")} keyboardType="decimal-pad" hint="Leave empty for “Ask for price”." />
      <Input label="Per" value={f.unit} onChangeText={set("unit")} maxLength={30} />
      {photos.picker(busy)}
      <Button title={product ? "Save" : "Add product"} onPress={save} disabled={busy || !f.name.trim()} />
    </Sheet>
  );
}

function ReviewSheet({ product, reseller, onClose }: { product: Product; reseller?: string; onClose: () => void }) {
  const { act } = useTeam();
  const [price, setPrice] = useState(product.resellerPrice ? String(Math.round(product.resellerPrice * 1.1)) : "");
  const [note, setNote] = useState("");
  return (
    <Sheet open onClose={onClose} title={`Review: ${product.name}`}>
      <T size={13.5}>From {reseller ?? "a reseller"}{product.resellerPrice ? ` at ${rupees(product.resellerPrice)} / ${product.unit}` : " without a price"}.</T>
      {!!product.description && <T muted size={13}>{product.description}</T>}
      <Input label="Customer price (₹)" value={price} onChangeText={setPrice} keyboardType="decimal-pad" hint="Suggested: reseller price + 10%. Empty = “Ask for price”." />
      <Button title="Approve & publish" onPress={async () => { await act("product.review", { id: product.id, approve: true, price }, "Live for customers"); onClose(); }} />
      <Input label="Or reject — reason (the reseller sees it)" value={note} onChangeText={setNote} maxLength={1000} />
      <Button variant="outline" title="Reject" disabled={!note.trim()} onPress={async () => { await act("product.review", { id: product.id, approve: false, note }, "Rejected"); onClose(); }} />
    </Sheet>
  );
}
