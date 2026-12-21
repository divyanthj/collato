// Keep phone photos comfortably within the API's 3 MB multipart limit.
export async function prepareCaptureImage(file) {
  if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) throw new Error("Please choose JPG, PNG, WebP or GIF photos.");
  if (file.size > 25 * 1024 * 1024) throw new Error("That photo is too large. Please choose one under 25 MB.");
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error("We couldn’t open that photo. Please choose another.")); image.src = url; });
    const ratio = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
    const context = canvas.getContext("2d");
    context.fillStyle = "#ffffff"; context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    let blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.82));
    if (!blob) throw new Error("We couldn’t prepare that photo. Please try another.");
    if (blob.size > 430 * 1024) blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.55));
    if (!blob || blob.size > 470 * 1024) throw new Error("That photo is too detailed to send. Please crop it or use a smaller photo.");
    return new File([blob], `${file.name.replace(/\.[^.]+$/, "")}.jpg`, { type: "image/jpeg" });
  } finally { URL.revokeObjectURL(url); }
}
