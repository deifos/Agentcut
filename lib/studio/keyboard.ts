/** Keys a focused slider moves with. */
const SLIDER_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);

/** Whether the focused control handles this key itself, so the studio's shortcuts must leave it alone. */
export function ownsKey(event: Pick<KeyboardEvent, "target" | "key">) {
  const element = event.target as HTMLElement | null;
  if (!element?.tagName) return false;
  if (element.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName)) return true;
  // Radix controls are buttons and spans, not inputs.
  const role = element.getAttribute("role");
  if (role === "checkbox" || role === "switch") return true;
  return role === "slider" && element.dataset.slot === "slider-thumb" && SLIDER_KEYS.has(event.key);
}
