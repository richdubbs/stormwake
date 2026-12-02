/**
 * PLACEHOLDER: replaced by the frostmaw agent.
 *
 * The few numbers that registries elsewhere need from the Frostmaw layout without importing the layout itself. No imports
 * except types, so that src/ai/RubberBand.ts and src/core/SettingsStore.ts can read it cheaply.
 */
import type { CoursePace } from '../../../ai/RubberBand';

/**
 * How many hidden finds the course has: must equal `layout.secretCount` (core/SettingsStore.ts SECRET_TOTALS reads it, so
 * the results screen and the track card can say "n / total" without building the layout).
 */
export const SECRET_COUNT = 5;

/** How this course paces the AI field (RubberBand COURSE_PACE). Neutral: the plain band, no trim. */
export const COURSE_PACE_ENTRY: CoursePace = { trimKt: 0, catchShare: 1 };
