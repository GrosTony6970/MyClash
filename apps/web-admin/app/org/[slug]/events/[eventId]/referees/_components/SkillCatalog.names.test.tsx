import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import { SkillCatalog, type RefereeSkill } from './SkillCatalog';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const skill = (over: Partial<RefereeSkill>): RefereeSkill => ({
  id: 'own',
  eventId: 'e1',
  name: 'Sabre lead',
  color: 'blue',
  isSystem: false,
  sortOrder: 1,
  ...over,
});

function show(isReadOnly = false) {
  const onEditSkill = vi.fn();
  act(() =>
    root.render(
      <I18nProvider locale="en">
        <SkillCatalog
          skills={[skill({}), skill({ id: 'sys', name: 'Table', eventId: null, isSystem: true })]}
          referees={[
            {
              personId: 'p1',
              userId: null,
              displayName: 'Ana Roy',
              clubLabel: null,
              qualifications: [],
            },
          ]}
          isReadOnly={isReadOnly}
          onEditSkill={onEditSkill}
          onDeleteSkill={vi.fn()}
          onUpsertQualification={vi.fn()}
          onRemoveQualification={vi.fn()}
        />
      </I18nProvider>,
    ),
  );
  return onEditSkill;
}

const buttons = (label: string) =>
  [...container.querySelectorAll('button')].filter((b) => b.textContent?.includes(label));
const click = (el: HTMLElement | undefined) => act(() => el!.click());

describe('SkillCatalog', () => {
  it('opens the same window from the name and from Edit (ruling 1879)', () => {
    const onEditSkill = show();
    click(buttons('Sabre lead')[0]);
    click(buttons('Edit')[0]);
    expect(onEditSkill.mock.calls.map(([s]) => (s as RefereeSkill).id)).toEqual(['own', 'own']);
    expect(container.textContent).not.toContain('Ana Roy');
  });

  it('opens the ratings from "Rate referees", for a built-in skill of an archived Event too', () => {
    show(true);
    expect(buttons('Table')).toEqual([]);
    expect(buttons('Sabre lead')).toEqual([]);
    click(buttons('Rate referees')[1]);
    expect(container.textContent).toContain('Ana Roy');
  });
});
