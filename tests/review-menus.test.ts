/**
 * Review (part 2b): the menus a player meets, as far as they can be pinned without a browser. (The title and course
 * screens were also looked at in headless Chrome at 1280x720: see docs/review/part2b-rest.md.)
 */
import { describe, expect, it } from 'vitest';
import { TITLE_CSS } from '../src/ui/screens/TitleScreen';
import { PHONE_MENUS_CSS } from '../src/ui/touch/phoneMenus';
import { layoutWord } from '../src/ui/art/emblem';
import { isClosedForNow, TRACKS } from '../src/tracks/trackCatalog';
import { MODE_TABS, championshipRoundRange, parText, tourCourses, tourCoursesText } from '../src/ui/art/trackCardInfo';
import { TRACK_CARD_SCENES } from '../src/ui/art/trackCards';
import { SECRET_TOTALS } from '../src/core/SettingsStore';
import { getTrackLayout } from '../src/tracks/layouts';
import { onlineCourses } from '../src/ui/art/netLogic';
import { TRACK_IDS } from '../src/net/protocol/constants';
import { FULL_ITINERARIES } from '../src/game/Championship';

describe('the title screen', () => {
  it('lets the list of courses wrap: even five names at 17 px and .32em tracking are wider than the 1120 px tag', () => {
    const tag = TITLE_CSS.match(/(?:^|\n)\.sw-title__tag \{([^}]*)\}/)?.[1] ?? '';
    expect(tag).toContain('flex-wrap: wrap');
    expect(tag).toMatch(/max-width:/);
    // a diamond stays with its course when the row breaks
    expect(TITLE_CSS).toContain('.sw-title__course');
    // the widest the one-line list could be, in px, if it did not wrap (a conservative 0.62 em glyph plus tracking)
    const names = TRACKS.filter((t) => t.playable).map((t) => t.name);
    const oneLine = (['PHASE II', ...names]).join('').length * (17 * 0.62 + 17 * 0.32);
    // every course but those closed for now
    expect(names.length).toBe(TRACKS.filter((t) => !isClosedForNow(t)).length);
    expect(oneLine).toBeGreaterThan(1120);
  });

  it('shrinks the logo on a portrait phone with "scale", which an entrance animation ending on "transform: none" cannot undo', () => {
    // the logo enters with an animation whose last keyframe is `transform: none` and whose fill mode is `both`
    expect(TITLE_CSS).toMatch(/\.sw-title\.is-in \.sw-title__emblem \{ animation: sw-title-forge[^}]*both/);
    expect(TITLE_CSS).toMatch(/@keyframes sw-title-forge \{[^@]*100% \{[^}]*transform: none/);
    // so the phone rule must not use `transform` (the animation would keep the full-size logo, clipped at both edges)
    const rule = PHONE_MENUS_CSS.match(/\.sw-title__emblem \{([^}]*)\}/)?.[1] ?? '';
    expect(rule).toMatch(/(?:^|[\s;])scale:\s*\.\d+/);
    expect(rule.replace(/transform-origin:[^;]*;?/g, '')).not.toMatch(/transform:/);
  });

  it('keeps the course line, with PHASE II on its left end, clear of the foot of the S on a portrait phone', () => {
    const num = (css: string, re: RegExp): number => Number(css.match(re)?.[1] ?? NaN);
    const emblem = PHONE_MENUS_CSS.match(/\.sw-title__emblem \{([^}]*)\}/)?.[1] ?? '';
    const tag = PHONE_MENUS_CSS.match(/\.sw-title__tag \{([^}]*)\}/)?.[1] ?? '';
    // the emblem as createEmblem(860) sizes it: the letters are 860 px wide, with a 40 unit margin all round them
    const { x0, y0, x1, y1 } = layoutWord().bounds;
    const k = 860 / (x1 - x0);
    const boxHeight = (y1 - y0 + 80) * k;
    const lettersFoot = num(emblem, /scale:\s*(\.\d+)/) * (40 + y1 - y0) * k;
    const badgeTop = boxHeight + num(emblem, /margin-bottom:\s*(-?\d+)px/) + num(tag, /margin-top:\s*(\d+)px/) + num(tag, /padding:\s*(\d+)px/);
    expect(badgeTop - lettersFoot).toBeGreaterThanOrEqual(12);
  });
});

describe('every course has what the menus show', () => {
  it('a card painter, a par time that is the layout\'s, a hidden-route count that is the layout\'s, an online slot', () => {
    for (const t of TRACKS) {
      expect(t.playable || isClosedForNow(t), t.id).toBe(true);
      expect(TRACK_CARD_SCENES[t.id], `${t.id} card`).toBeDefined();
      expect(t.name.trim().length, t.id).toBeGreaterThan(3);
      expect(t.subtitle.length, t.id).toBeGreaterThan(5);
      expect(t.hazards.length, t.id).toBeGreaterThan(5);
      expect(t.highlights.length, `${t.id} highlights`).toBeGreaterThan(0);
      const layout = getTrackLayout(t.id as never);
      // "PAR m:ss" on the card is the race par the medals use
      const [m, s] = t.parTime.split(':').map(Number) as [number, number];
      expect(m * 60 + s, `${t.id} par`).toBe(layout.par.race);
      expect(parText('arcade', t.parTime)).toBe(`PAR ${t.parTime}`);
      expect(parText('slalom', t.parTime)).toBe('TIME TRIAL');
      expect(layout.laps).toBe(t.laps);
      // a course with hidden routes counts them on its card and results screen
      expect(SECRET_TOTALS[t.id as keyof typeof SECRET_TOTALS] ?? 0, `${t.id} secrets`).toBe(layout.secretCount ?? 0);
      expect(onlineCourses().includes(t.id as never), t.id).toBe(t.playable);
      expect(TRACK_IDS).toContain(t.id);
    }
    expect(TRACKS.map((t) => t.index)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(onlineCourses().length).toBe(TRACKS.filter((t) => t.playable).length);
  });

  it('the championship tab names a tour whose courses and round counts are the itinerary\'s', () => {
    expect(MODE_TABS.map((t) => t.mode)).toEqual(['arcade', 'slalom', 'gauntlet', 'championship']);
    expect(tourCourses()).toEqual(['solaris', 'ironvale', 'frostmaw', 'kowloon', 'caldera']);
    expect(tourCoursesText()).toBe('five courses');
    const lengths = Object.values(FULL_ITINERARIES).map((l) => l.length);
    expect(championshipRoundRange()).toBe(`${Math.min(...lengths)}–${Math.max(...lengths)}`);
    const blurb = MODE_TABS[3]!.blurb;
    expect(blurb).toContain('five courses');
    expect(blurb).toContain('Solaris Cove');
    // the bonus course is never claimed by the tour
    expect(tourCourses()).not.toContain('synesthesia');
  });
});
