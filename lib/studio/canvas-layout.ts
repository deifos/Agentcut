// Where a new canvas card goes once people have arranged the others by hand.
export interface CardPoint {
  x: number;
  y: number;
}

/** The distance between two cards in a row, and between two rows. */
export const CARD_STEP = { x: 220, y: 240 };

/** `start`, or the first spot to its right that no card in `taken` covers. */
export function freeCardSlot(start: CardPoint, taken: CardPoint[]): CardPoint {
  const slot = { ...start };
  for (let tries = 0; tries < 200; tries++) {
    const covered = taken.some(
      (card) => Math.abs(card.x - slot.x) < CARD_STEP.x - 20 && Math.abs(card.y - slot.y) < CARD_STEP.y - 20,
    );
    if (!covered) break;
    slot.x += CARD_STEP.x;
  }
  return slot;
}
