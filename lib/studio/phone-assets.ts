import { phoneAssetKind, type PhoneAsset } from "./phone";

export async function phoneAssetDetails(file: File): Promise<PhoneAsset> {
  const extension = file.name.split(".").pop()?.toLowerCase() || "";
  const kind = phoneAssetKind(extension);
  const url = URL.createObjectURL(file);
  try {
    const details = await new Promise<{
      width: number;
      height: number;
      duration: number;
    }>((resolve, reject) => {
      const media =
        kind === "image"
          ? new Image()
          : document.createElement(kind === "audio" ? "audio" : "video");
      const cleanup = () => {
        clearTimeout(timer);
        media.onload = null;
        media.onerror = null;
        if (media instanceof HTMLMediaElement) {
          media.onloadedmetadata = null;
          media.removeAttribute("src");
          media.load();
        }
      };
      const fail = () => {
        cleanup();
        reject(new Error(`Cannot read ${file.name}. Try another format.`));
      };
      const timer = setTimeout(fail, 20000);
      media.onerror = fail;
      if (media instanceof HTMLImageElement)
        media.onload = () => {
          const result = {
            width: media.naturalWidth,
            height: media.naturalHeight,
            duration: 0,
          };
          cleanup();
          resolve(result);
        };
      else {
        media.preload = "metadata";
        media.onloadedmetadata = () => {
          const result = {
            width: media instanceof HTMLVideoElement ? media.videoWidth : 0,
            height: media instanceof HTMLVideoElement ? media.videoHeight : 0,
            duration: media.duration,
          };
          cleanup();
          resolve(result);
        };
      }
      media.src = url;
    });
    return {
      name: file.name.slice(0, 200),
      bytes: file.size,
      extension,
      kind,
      ...details,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}
