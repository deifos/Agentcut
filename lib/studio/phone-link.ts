const loopback = (hostname: string) =>
  ["localhost", "127.0.0.1", "::1", "[::1]"].includes(hostname);

/** A phone cannot use the desktop's loopback address. Never move a custom relay's keys to an unrelated site. */
export function phonePageOrigin(
  currentOrigin: string,
  api: string,
  publicOrigin?: string,
) {
  const current = new URL(currentOrigin);
  if (!loopback(current.hostname)) return current.origin;
  if (publicOrigin) {
    const configured = new URL(publicOrigin);
    if (
      configured.protocol === "https:" &&
      !loopback(configured.hostname) &&
      !configured.username &&
      !configured.password
    )
      return configured.origin;
    throw new Error(
      "Set NEXT_PUBLIC_APP_URL to the HTTPS address of the phone site, accessible from your phone.",
    );
  }
  if (new URL(api).origin === "https://share.vladpalacio.com")
    return "https://agentcut.synteq.app";
  throw new Error(
    "For a custom transfer service, set NEXT_PUBLIC_APP_URL to your HTTPS phone site before creating a QR code.",
  );
}
