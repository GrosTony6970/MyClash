import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { AuthPanel } from './AuthPanel';
import { AuthStepBar, AuthSteps } from './AuthSteps';

const STEPS = [
  { title: 'Your account', detail: 'Email and name' },
  { title: 'Your organization', detail: 'Name and address' },
  { title: 'Open the mail', detail: 'Choose a password' },
];

const items = (current: number) =>
  renderToStaticMarkup(<AuthSteps steps={STEPS} current={current} doneLabel="done" />)
    .split('<li')
    .slice(1);

describe('the steps of a sign-up', () => {
  it('marks the step in hand, and no other', () => {
    const lit = items(2).map((item) => item.includes('aria-current="step"'));
    expect(lit).toEqual([false, true, false]);
  });

  it('says a finished step is done in words, not only with a tick', () => {
    const [first, second, third] = items(2);
    expect(first).toContain('✓');
    expect(first).toContain('(done)');
    for (const open of [second, third]) {
      expect(open).not.toContain('✓');
      expect(open).not.toContain('(done)');
    }
  });

  it('keeps the steps in their order', () => {
    const html = items(1).join('');
    const at = STEPS.map((step) => html.indexOf(step.title));
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(at).not.toContain(-1);
  });

  it('fills the bar up to the step in hand', () => {
    const bar = renderToStaticMarkup(<AuthStepBar total={3} current={2} />);
    expect(bar.match(/bg-strong/g)).toHaveLength(2);
    expect(bar.match(/bg-border/g)).toHaveLength(1);
  });
});

describe('the hero half of the auth panel', () => {
  const panel = (detail?: React.ReactNode) =>
    renderToStaticMarkup(
      <AuthPanel
        eyebrow="Console"
        brandName="MyClash"
        title="A title"
        subtitle="A subtitle"
        brandMark={null}
        heroDetail={detail}
      >
        <p>The form</p>
      </AuthPanel>,
    );

  it('draws the detail after the subtitle, on the hero half', () => {
    const html = panel(<p>The steps</p>);
    expect(html.indexOf('A subtitle')).toBeLessThan(html.indexOf('The steps'));
    expect(html.indexOf('The steps')).toBeLessThan(html.indexOf('The form'));
  });

  // Centred, the headline would jump when a step adds something under it.
  it('holds the headline at the top when there is a detail', () => {
    expect(panel(<p>The steps</p>)).not.toContain('justify-between');
    expect(panel()).toContain('justify-between');
  });

  it('sets its title in the display face', () => {
    expect(/<h1 class="([^"]*)"/.exec(panel())?.[1]).toContain('font-display');
  });
});
