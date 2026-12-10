// One-off (2026-12-10, full-sweep audit): fixturesAndFittings/
// curtains_and_curtain_rails asks each room's Included/Excluded/None gate
// TWICE — once as its own standalone RADIO row, and again embedded as
// parts[0] of a separate MULTIPART "follow-up" row (same title/partKey),
// whose other parts (asking price + a photo/comment) are not wired to
// either copy of the gate at all — so the price/photo ask shows even for
// a room marked "None" (no curtains there). All 7 of these standalone-gate
// rows additionally collide at order=1 with each other (and with the
// follow-up for "Hall, Stairs and Landing", which happens to also sit at
// order=1), so their relative reading order is unstable between loads
// (task.service.ts's questions query has no secondary sort key).
//
// Fix, per room: delete the embedded gate part from the follow-up's
// `parts` (its own standalone RADIO sibling is the single source of truth
// now), wire the follow-up's QuestionTemplate.dependsOn to that sibling's
// (new, unique) `order` with showOnValues ['included', 'excluded'] — the
// same cross-question skip mechanism built for central heating's "no
// heating system" branch — and give every row in this task a unique,
// sequential `order` so the gate always reads immediately before its own
// follow-up.
//
// Matched by content (parts[0].title for the follow-up, title+type RADIO
// for the gate), not row id, so this is safe to run on any environment;
// idempotent via parts.length (a follow-up with its embedded gate part
// already removed is left alone).
export const CURTAIN_ROOM_RULES: Array<{
  gateTitle: string;
  gateFinalOrder: number;
  followupFinalOrder: number;
}> = [
  { gateTitle: 'Hall, Stairs and Landing', gateFinalOrder: 1, followupFinalOrder: 2 },
  { gateTitle: 'Living Room', gateFinalOrder: 3, followupFinalOrder: 4 },
  { gateTitle: 'Dining Room', gateFinalOrder: 5, followupFinalOrder: 6 },
  { gateTitle: 'Kitchen', gateFinalOrder: 7, followupFinalOrder: 8 },
  { gateTitle: 'Bedroom 1', gateFinalOrder: 9, followupFinalOrder: 10 },
  { gateTitle: 'Bedroom 2', gateFinalOrder: 11, followupFinalOrder: 12 },
  { gateTitle: 'Bedroom 3', gateFinalOrder: 13, followupFinalOrder: 14 },
];

// "Other Rooms" (repeatable, free-text item entry) isn't part of the
// gate/follow-up pattern above, but its order needs to move out of the way
// of the renumbering - the wholesale-duplicate second copy of it is
// handled separately (see EXACT_DUPLICATE_RULES in
// duplicate-question-rules.ts).
export const CURTAIN_OTHER_ROOMS_FINAL_ORDER = 15;
