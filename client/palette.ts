// Client-side art palette. Four clearly separated hues — terracotta, berry,
// teal, gold — kept muted/earthy so they sit in the scene, but unmistakable
// from each other at a glance (worms and HUD share these). Wire protocol
// colors in shared/protocol.ts are untouched.
export const WORM_COLORS = ['#C4683F', '#A9446B', '#3E9E96', '#D4A33C'] as const

/** Below this energy, the HUD bar and the worm body blink in warning. */
export const CRITICAL_ENERGY = 25
