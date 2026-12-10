import type { PhoneEditing } from "../../packages/agentcut/src/studio/phone-protocol";

export interface PendingPhoneUpload {
  id: string;
  fingerprint: string;
  prompt: string;
  editing?: PhoneEditing;
  version?: 1 | 2;
}
type UploadFile = Pick<File, "name" | "size" | "lastModified">;
export function phoneUploadFingerprint(
  connection: string,
  files: UploadFile[],
) {
  return JSON.stringify([
    connection,
    ...files.map((f) => [f.name, f.size, f.lastModified]),
  ]);
}
export function resumePhoneUpload(
  pending: PendingPhoneUpload | null,
  connection: string,
  files: UploadFile[],
): PendingPhoneUpload | null {
  if (!pending) return null;
  const file = files[0];
  const legacy =
    files.length === 1 &&
    pending.fingerprint ===
      `${connection}:${file.name}:${file.size}:${file.lastModified}`;
  if (
    !legacy &&
    pending.fingerprint !== phoneUploadFingerprint(connection, files)
  )
    return null;
  return { ...pending, version: pending.version ?? (legacy ? 1 : 2) };
}
