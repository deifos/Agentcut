/** Phone-only defaults. Existing jobs without settings keep their original behavior. */
export interface PhoneEditing {
  mode: "social" | "cleanup";
  style: "automatic" | "clean" | "bold";
  resolution: "1080p" | "720p" | "project";
}

export const DEFAULT_PHONE_EDITING: PhoneEditing = {
  mode: "social",
  style: "automatic",
  resolution: "1080p",
};

export function validatePhoneEditing(value: unknown): PhoneEditing {
  const s = value as PhoneEditing;
  if (
    !s ||
    !["social", "cleanup"].includes(s.mode) ||
    !["automatic", "clean", "bold"].includes(s.style) ||
    !["1080p", "720p", "project"].includes(s.resolution)
  )
    throw new Error("Choose a valid editing mode, style, and output size.");
  return { mode: s.mode, style: s.style, resolution: s.resolution };
}

/** Shared browser/helper wire format. Never send the encryption secret to the relay. */
export const PHONE_CHUNK = 8 * 1024 * 1024;
export const PHONE_MAX_BYTES = 1024 * 1024 * 1024;
export const PHONE_TTL = 3 * 24 * 60 * 60 * 1000;
export const PHONE_DEFAULT_PROMPT =
  "Make a clean edit. Remove long pauses and mistakes. Preserve the meaning and the original video format.";
export type PhoneStage =
  | "uploading"
  | "waiting"
  | "receiving"
  | "editing"
  | "rendering"
  | "returning"
  | "done"
  | "error";
export interface PhoneJob {
  id: string;
  bytes: number;
  chunks: number;
  created: number;
  stage: PhoneStage;
  resultBytes?: number;
  resultChunks?: number;
  resultDeleted?: boolean;
}
export interface PhoneConnection {
  id: string;
  token: string;
  secret: string;
}
export interface PhoneManifest {
  version?: 2;
  assets?: PhoneAsset[];
  editing?: PhoneEditing;
  name: string;
  prompt: string;
  bytes: number;
  width: number;
  height: number;
  duration: number;
  extension: string;
}

export interface PhoneAsset {
  name: string;
  bytes: number;
  extension: string;
  kind: "video" | "image" | "audio";
  width: number;
  height: number;
  duration: number;
}
export const PHONE_MAX_ASSETS = 50;
export function phoneAssetKind(extension: string): PhoneAsset["kind"] {
  if (/^(mp4|mov|webm|m4v)$/.test(extension)) return "video";
  if (/^(jpg|jpeg|png|webp|gif|avif)$/.test(extension)) return "image";
  if (/^(mp3|m4a|wav|aac|ogg|flac)$/.test(extension)) return "audio";
  throw new Error(
    "Use MP4, MOV, WebM, JPG, PNG, WebP, GIF, AVIF, MP3, M4A, WAV, AAC, OGG, or FLAC files.",
  );
}

export function phoneSecret() {
  return encodeSecret(crypto.getRandomValues(new Uint8Array(32)));
}
export function encodeSecret(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
export function decodeSecret(value: string) {
  if (!/^[\w-]{43}$/.test(value))
    throw new Error("The connection key is invalid.");
  return Uint8Array.from(
    atob(value.replace(/-/g, "+").replace(/_/g, "/")),
    (c) => c.charCodeAt(0),
  );
}
async function key(secret: string, job: string, direction: string) {
  const root = await crypto.subtle.importKey(
    "raw",
    decodeSecret(secret),
    "HKDF",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new TextEncoder().encode(job),
      info: new TextEncoder().encode(`agentcut-phone/1/${direction}`),
    },
    root,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
export async function sealPhone(
  secret: string,
  job: string,
  object: string,
  data: Uint8Array<ArrayBuffer>,
) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData: new TextEncoder().encode(`${job}/${object}`),
    },
    await key(secret, job, object.split("/")[0]),
    data,
  );
  const out = new Uint8Array(12 + sealed.byteLength);
  out.set(iv);
  out.set(new Uint8Array(sealed), 12);
  return out;
}
export async function openPhone(
  secret: string,
  job: string,
  object: string,
  data: ArrayBuffer,
) {
  if (data.byteLength < 28) throw new Error("The video data is damaged.");
  return new Uint8Array(
    await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: data.slice(0, 12),
        additionalData: new TextEncoder().encode(`${job}/${object}`),
      },
      await key(secret, job, object.split("/")[0]),
      data.slice(12),
    ),
  );
}

/** Export only this result's AES key. A result link must never contain the pairing secret. */
export async function phoneResultKey(secret: string, job: string) {
  const root = await crypto.subtle.importKey(
    "raw",
    decodeSecret(secret),
    "HKDF",
    false,
    ["deriveBits"],
  );
  return encodeSecret(
    new Uint8Array(
      await crypto.subtle.deriveBits(
        {
          name: "HKDF",
          hash: "SHA-256",
          salt: new TextEncoder().encode(job),
          info: new TextEncoder().encode("agentcut-phone/1/result"),
        },
        root,
        256,
      ),
    ),
  );
}

/** Stable per-result capability, separate from both device credentials and the AES key. */
export async function phoneResultToken(secret: string, job: string) {
  const root = await crypto.subtle.importKey(
    "raw",
    decodeSecret(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return encodeSecret(
    new Uint8Array(
      await crypto.subtle.sign(
        "HMAC",
        root,
        new TextEncoder().encode(`agentcut-phone/result-access/1/${job}`),
      ),
    ),
  );
}

export async function openPhoneResult(
  resultKey: string,
  job: string,
  object: string,
  data: ArrayBuffer,
) {
  if (!/^result\/(manifest|0|[1-9]\d*)$/.test(object) || data.byteLength < 28)
    throw new Error("The video data is invalid.");
  const aes = await crypto.subtle.importKey(
    "raw",
    decodeSecret(resultKey),
    "AES-GCM",
    false,
    ["decrypt"],
  );
  return new Uint8Array(
    await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: data.slice(0, 12),
        additionalData: new TextEncoder().encode(`${job}/${object}`),
      },
      aes,
      data.slice(12),
    ),
  );
}
export function validatePhoneManifest(
  value: unknown,
  bytes: number,
): PhoneManifest {
  const m = value as PhoneManifest;
  if (m?.version === 2) {
    if (
      !Array.isArray(m.assets) ||
      !m.assets.length ||
      m.assets.length > PHONE_MAX_ASSETS ||
      !Number.isSafeInteger(bytes) ||
      bytes < 1 ||
      bytes > PHONE_MAX_BYTES ||
      m.bytes !== bytes ||
      typeof m.prompt !== "string" ||
      m.prompt.length > 6000 ||
      typeof m.name !== "string" ||
      m.name.length > 200
    )
      throw new Error("Choose up to 50 assets, totaling no more than 1 GB.");
    for (const a of m.assets) {
      if (
        !a ||
        typeof a.name !== "string" ||
        !a.name.length ||
        a.name.length > 200 ||
        !Number.isSafeInteger(a.bytes) ||
        a.bytes < 1 ||
        phoneAssetKind(a.extension) !== a.kind ||
        ![a.width, a.height].every(
          (n) => Number.isInteger(n) && n >= 0 && n <= 8192,
        ) ||
        (a.kind !== "audio" && (!a.width || !a.height)) ||
        !Number.isFinite(a.duration) ||
        a.duration < 0 ||
        a.duration > 7200 ||
        (a.kind !== "image" && !a.duration)
      )
        throw new Error(
          "An asset has invalid dimensions, size, or duration (maximum two hours).",
        );
    }
    if (m.assets.reduce((sum, a) => sum + a.bytes, 0) !== bytes)
      throw new Error("Asset sizes do not match the transfer.");
    const visual = m.assets.find((a) => a.kind !== "audio");
    // Source images keep their original pixels; only the project canvas is bounded.
    const width = visual?.width || 1920,
      height = visual?.height || 1080;
    const scale = Math.min(1, 7680 / Math.max(width, height));
    return {
      ...m,
      width: Math.max(16, Math.round((width * scale) / 2) * 2),
      height: Math.max(16, Math.round((height * scale) / 2) * 2),
      duration: Math.max(1, ...m.assets.map((a) => a.duration || 5)),
      editing:
        m.editing === undefined ? undefined : validatePhoneEditing(m.editing),
    };
  }
  if (m?.assets !== undefined || m?.version !== undefined)
    throw new Error("Unsupported phone transfer version.");
  if (
    !m ||
    m.bytes !== bytes ||
    typeof m.name !== "string" ||
    m.name.length > 200 ||
    typeof m.prompt !== "string" ||
    m.prompt.length > 6000 ||
    !/^(mp4|mov|webm|m4v)$/.test(m.extension) ||
    ![m.width, m.height].every(
      (n) => Number.isInteger(n) && n > 0 && n <= 8192,
    ) ||
    !Number.isFinite(m.duration) ||
    m.duration <= 0 ||
    m.duration > 7200
  )
    throw new Error(
      "The video details are invalid. Use a video of up to two hours.",
    );
  return m.editing === undefined
    ? m
    : { ...m, editing: validatePhoneEditing(m.editing) };
}
