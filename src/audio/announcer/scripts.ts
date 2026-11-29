/**
 * Hand-authored phoneme scripts for the 18 announcer cues (closed vocabulary, no text-to-speech
 * front end). Each entry: phoneme, duration in ms (plosives / affricates: closure only), stress
 * (0/1/2), F0 target(s) in Hz and optional per-segment overrides.
 *
 * Delivery: a hyped stadium bellow. Base pitch is around 110-130 Hz, stressed syllables jump to
 * 190-230 Hz and fall away ("-WAKE!", "GO!"); vowels under primary stress are long; consonants are
 * short and explosive.
 */
import type { AnnouncerCue } from '../../core/types';
import type { SegSpec } from './sequencer';

type Row = readonly [ph: string, dur: number, stress?: 0 | 1 | 2, f0?: number | readonly [number, number], extra?: Partial<SegSpec>];

const seg = (rows: readonly Row[]): SegSpec[] =>
  rows.map(([ph, dur, stress, f0, extra]) => ({ ph, dur, stress: stress ?? 0, f0, ...extra }));

export const ANNOUNCER_SCRIPTS: Readonly<Record<AnnouncerCue, readonly SegSpec[]>> = {
  // STORM-WAKE!
  stormwake: seg([
    ['s', 120], ['t', 45], ['ao', 240, 2, [165, 205]], ['r', 62, 1], ['m', 100, 1, 150],
    ['w', 66, 1, 175], ['ey', 380, 2, [225, 118], { tail: 120 }], ['k', 85],
  ]),
  // CHOOSE your CRAFT!
  chooseCraft: seg([
    ['ch', 45, 2], ['uw', 235, 2, [150, 195]], ['z', 105, 1, 165],
    ['y', 55, 0, 150], ['er', 105, 0, 140],
    ['k', 58], ['r', 66, 1], ['ae', 235, 2, [215, 130]], ['f', 105], ['t', 62],
  ]),
  // YOU'RE OUT OF YOUR MIND!
  outOfMind: seg([
    ['y', 62, 1, 150], ['er', 140, 1, [160, 175]],
    ['aw', 250, 2, [215, 175]], ['t', 52, 0, undefined, { asp: 22 }], ['ah', 78, 0, 140], ['v', 72, 0, 135],
    ['y', 48, 0, 135], ['er', 105, 0, 130],
    ['m', 95, 1, 150], ['ay', 360, 2, [235, 118], { tail: 110 }], ['n', 95, 1], ['d', 52],
  ]),
  // THREE!
  three: seg([['th', 118], ['r', 58, 1], ['iy', 270, 2, [215, 125], { tail: 60 }]]),
  // TWO!
  two: seg([['t', 48, 0, undefined, { burst: 14, asp: 78 }], ['uw', 285, 2, [215, 120], { tail: 70 }]]),
  // ONE!
  one: seg([['w', 70, 1, 190], ['ah', 225, 2, [215, 125]], ['n', 110, 1]]),
  // GO!
  go: seg([['g', 36], ['ow', 470, 2, [225, 112], { tail: 190 }]]),
  // SUPER START!
  superStart: seg([
    ['s', 108], ['uw', 220, 2, [160, 215]], ['p', 58], ['er', 140, 0, [170, 150]],
    ['s', 98], ['t', 46], ['aa', 255, 2, [215, 150]], ['r', 82, 1], ['t', 78],
  ]),
  // O-ver-DRIVE!
  overdrive: seg([
    ['ow', 215, 2, [170, 215]], ['v', 62], ['er', 112, 0, [170, 150]], ['d', 46],
    ['r', 66, 1], ['ay', 340, 2, [220, 118], { tail: 80 }], ['v', 125, 0],
  ]),
  // CHECK-POINT!
  checkpoint: seg([
    ['ch', 48, 2], ['eh', 205, 2, [185, 215]], ['k', 56], ['p', 58, 1], ['oy', 275, 2, [230, 125]],
    ['n', 86, 1], ['t', 62],
  ]),
  // ME-ga AIR!
  megaAir: seg([
    ['m', 86, 1, 150], ['eh', 195, 2, [175, 215]], ['g', 40], ['ah', 100, 0, [150, 135]],
    ['q', 28], ['eh', 240, 2, [225, 150]], ['r', 150, 1, 118, { tail: 40 }],
  ]),
  // SE-cret SHORT-cut!
  secretShortcut: seg([
    ['s', 108], ['iy', 232, 2, [170, 212]], ['k', 56], ['r', 60, 0], ['ah', 90, 0, 150], ['t', 58, 0, undefined, { asp: 22 }],
    ['sh', 125, 1], ['ao', 245, 2, [225, 175]], ['r', 66, 1], ['t', 40, 0, undefined, { rel: 0.3 }],
    ['k', 56], ['ah', 90, 0, 140], ['t', 72],
  ]),
  // EE-jis SMASH!
  aegisSmash: seg([
    ['iy', 250, 2, [165, 218]], ['jh', 62], ['ih', 98, 0, 150], ['s', 175],
    ['m', 70, 1, 160], ['ae', 260, 2, [228, 125], { tail: 40 }], ['sh', 165, 1],
  ]),
  // FI-nal LAP!
  finalLap: seg([
    ['f', 100], ['ay', 245, 2, [185, 215]], ['n', 66, 1], ['ah', 72, 0, 150], ['l', 118, 1],
    ['ae', 258, 2, [228, 125], { tail: 60 }], ['p', 68],
  ]),
  // FIRST PLACE!
  firstPlace: seg([
    ['f', 100], ['er', 225, 2, [170, 212]], ['s', 100], ['t', 42, 0, undefined, { rel: 0.3 }],
    ['p', 60], ['l', 72, 1], ['ey', 305, 2, [232, 120], { tail: 100 }], ['s', 155],
  ]),
  // PHO-to FIN-ish!
  photoFinish: seg([
    ['f', 98], ['ow', 205, 2, [168, 212]], ['t', 52], ['ow', 130, 0, [150, 142]],
    ['f', 98], ['ih', 165, 2, [195, 218]], ['n', 76, 1], ['ih', 85, 0, 130], ['sh', 160, 1],
  ]),
  // NEW TRACK RE-cord!
  newRecord: seg([
    ['n', 82, 1, 160], ['uw', 220, 2, [170, 205]], ['t', 50], ['r', 58, 1], ['ae', 185, 2, [205, 165]],
    ['k', 62, 0, undefined, { rel: 0.5 }], ['r', 58, 1], ['eh', 198, 2, [218, 190]], ['k', 56],
    ['er', 92, 0, [150, 132]], ['d', 58],
  ]),
  // RACE O-ver!
  raceOver: seg([
    ['r', 76, 1, 165], ['ey', 275, 2, [188, 212]], ['s', 112], ['q', 22],
    ['ow', 225, 2, [218, 190]], ['v', 62], ['er', 190, 1, [165, 112], { tail: 60 }],
  ]),
};
