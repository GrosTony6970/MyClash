import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { boutDisplayHref } from './display-href';

describe('boutDisplayHref', () => {
  it("is the bout's own TV address", () => {
    expect(boutDisplayHref('spring-open', 'm-42')).toBe('/e/spring-open/match/m-42/display');
  });
});

/**
 * The single-bout TV reads its bout on the server, and the browser harness runs
 * no API: no stubbed browser story can open it. So its wiring is pinned as
 * text. The mechanism (told once, no page load) has its browser stories on the
 * piste TV and on the organiser's popup, which share the scoreboard.
 */
describe('the single-bout TV moves to the next bout without a page load', () => {
  const view = readFileSync(join(__dirname, 'display-view.tsx'), 'utf8');

  it('goes to the next bout by the router, never by a page load', () => {
    expect(view).toContain('router.replace(boutDisplayHref(eventSlug, nextMatchId))');
    expect(view).not.toContain('window.location');
  });

  it('hands the scoreboard that move unless the screen brings its own', () => {
    expect(view).toContain('onBoutOver={onBoutOver ?? toNextBout}');
  });
});

/**
 * The presentation of a final (ruling 1824) is a part that each screen hands to the scoreboard. A
 * screen that hands `null` type-checks and shows a 0–0 scoreboard while the referee speaks. The piste
 * TV is drawn by the same view.
 */
describe('the public TVs present the Fighters of a final', () => {
  const read = (...path: string[]) => readFileSync(join(__dirname, ...path), 'utf8');

  it('the view hands the scoreboard the presentation, and the screen says whether it was on', () => {
    const view = read('display-view.tsx');
    expect(view).toContain("import { PresentationShow } from '@myclash/ui/presentation';");
    expect(view).toContain('presentation={PresentationShow}');
    expect(view).toContain('joinsLive={joinsLive}');
  });

  it('the piste TV gives the word, from what it had on the screen', () => {
    const piste = join('..', '..', '..', 'lice', '[liceName]', 'display');
    expect(read(piste, 'lice-display-client.tsx')).toContain('joinsLive={joinsLive}');
    expect(read(piste, 'use-piste-screen.ts')).toContain('joinsLive: screen.joinsLive');
  });
});

/**
 * Only the piste TV keeps a bout its piste no longer names, so only it tells
 * the scoreboard to read its bout again. The two screens that follow a bout's
 * own address take no bout off the screen, and send no such word.
 */
describe('who tells the scoreboard to read its bout again', () => {
  const read = (...path: string[]) => readFileSync(join(__dirname, ...path), 'utf8');

  it('the view hands the word on, and the piste TV gives it', () => {
    expect(read('display-view.tsx')).toContain('rereadSignal={rereadSignal}');
    const piste = read(
      '..',
      '..',
      '..',
      'lice',
      '[liceName]',
      'display',
      'lice-display-client.tsx',
    );
    expect(piste).toContain('rereadSignal={rereadSignal}');
    expect(piste).toContain('onBoutOver={cardDone}');
    expect(piste).toContain('matchId={shown}');
  });

  it('the single-bout TV and the organiser popup do not', () => {
    const popup = join(__dirname, ...Array(7).fill('..'), 'web-admin', 'app', 'display');
    expect(read('page.tsx')).not.toContain('rereadSignal');
    expect(readFileSync(join(popup, '[matchId]', 'page.tsx'), 'utf8')).not.toContain(
      'rereadSignal',
    );
  });
});
