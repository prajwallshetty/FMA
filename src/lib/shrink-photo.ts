// Phones take photos of 3 to 10 MB, more than one request may carry. They are
// made smaller in the browser first, so nobody has to know what a megabyte is.
// The server checks and shrinks every picture again (lib/uploads.ts).
const MAX_SIDE = 2000;
const SMALL_ENOUGH = 400 * 1024;

async function shrink(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size <= SMALL_ENOUGH) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#fff"; // JPEG has no transparency
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file; // The server says what is wrong with it.
  }
}

/** Replaces the chosen photos with smaller copies. The form cannot be sent until that is done. */
export async function shrinkChosenPhotos(input: HTMLInputElement) {
  const files = [...(input.files ?? [])];
  if (!files.some((f) => f.type.startsWith("image/") && f.size > SMALL_ENOUGH)) return;
  input.setCustomValidity("Your photo is being prepared. Try again in a moment.");
  try {
    const smaller = new DataTransfer();
    for (const file of files) smaller.items.add(await shrink(file));
    // Something else may have been chosen in the meantime.
    if (files.length === input.files?.length && files.every((f, i) => f === input.files![i])) input.files = smaller.files;
  } finally {
    input.setCustomValidity("");
  }
}
