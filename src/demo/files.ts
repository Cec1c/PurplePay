// Normalize local images before storing them. No selected file leaves the browser.
export async function localFile(file: File, avatar: boolean) {
  if (
    !(file instanceof File) ||
    !file.size ||
    file.size > (avatar ? 524288 : 5242880)
  )
    throw new Error(avatar ? "头像不能超过 512 KB" : "凭证不能超过 5 MB");
  if (
    !avatar &&
    file.type === "application/pdf" &&
    (await file.slice(0, 5).text()) === "%PDF-"
  ) {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("读取凭证失败"));
      reader.readAsDataURL(file);
    });
  }
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type))
    throw new Error("请选择 PNG、JPEG 或 WebP 图片");
  const image = await createImageBitmap(file);
  try {
    const w = image.width,
      h = image.height,
      side = Math.min(w, h);
    const scale = Math.min(1, 1280 / Math.max(w, h));
    const canvas = document.createElement("canvas");
    canvas.width = avatar ? 160 : Math.max(1, Math.round(w * scale));
    canvas.height = avatar ? 160 : Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("浏览器未能处理图片");
    ctx.imageSmoothingQuality = "high";
    if (avatar)
      ctx.drawImage(
        image,
        (w - side) / 2,
        (h - side) / 2,
        side,
        side,
        0,
        0,
        160,
        160,
      );
    else ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/webp", 0.84);
  } finally {
    image.close();
  }
}
