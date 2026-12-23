import { Platform } from "react-native";
import { File } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import type { ImagePickerAsset } from "expo-image-picker";
import { browserProductPhoto, PHOTO_QUALITY, photoPlan } from "@/shared/productPhotos";

export async function prepareProductPhoto(asset: ImagePickerAsset, edited: boolean) {
  const { uri, fileSize: size, width, height } = asset;
  const name = asset.fileName ?? "product.jpg";
  const mimeType = asset.mimeType ?? asset.file?.type ?? "image/jpeg";
  const original = { uri, size, mimeType, name, file: asset.file };
  if (edited) return original; // the crop editor has already encoded this image
  if (Platform.OS === "web" && asset.file) {
    const file = await browserProductPhoto(asset.file);
    return { uri, name: file.name, mimeType: file.type, size: file.size, file };
  }
  const plan = photoPlan(width, height, mimeType, size);
  if (!plan || !width || !height) return original;
  const ctx = ImageManipulator.manipulate(uri);
  try {
    if (width !== plan.width || height !== plan.height) ctx.resize({ width: plan.width, height: plan.height });
    const image = await ctx.renderAsync();
    try {
      const png = plan.mime === "image/png";
      const output = await image.saveAsync({ compress: PHOTO_QUALITY, format: png ? SaveFormat.PNG : SaveFormat.JPEG });
      const bytes = new File(output.uri).size;
      if (mimeType === plan.mime && size && bytes >= size) return original;
      return { uri: output.uri, name: name.replace(/\.[^.]*$/, "") + (png ? ".png" : ".jpg"), size: bytes, mimeType: plan.mime };
    } finally { image.release(); }
  } catch {
    return original;
  } finally { ctx.release(); }
}
