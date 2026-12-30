/** Who may read a Match's score corrections: the readers of its cards and protests. */
import 'reflect-metadata';
import { expect, it, vi } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { OrganizationsService } from '../organizations/organizations.service';
import { ScoreCorrectionsController } from './score-corrections.controller';

const OPEN = '11111111-1111-4111-8111-111111111111';
const DRAFT = '22222222-2222-4222-8222-222222222222';
const bout = (id: string, status: string) => ({
  id,
  phases: {
    tournaments: {
      status: 'running',
      events: { id: `e-${id}`, status, organization_id: 'org-a', event_kind: null },
    },
  },
});

it('lists them for a public bout, and answers [] for a hidden one without reading them', async () => {
  const db = mockSupabase({ matches: { rows: [bout(OPEN, 'running'), bout(DRAFT, 'draft')] } });
  const list = vi.fn(async (id: string) => [{ id: `of-${id}` }]);
  const controller = new ScoreCorrectionsController(
    { list } as never,
    { service: db.service } as never,
    {} as never,
    new OrganizationsService({ service: db.service } as never),
  );
  const visitor = { identity: { kind: 'anonymous' }, headers: {}, cookies: {} } as never;

  await expect(controller.list(OPEN, visitor)).resolves.toEqual([{ id: `of-${OPEN}` }]);
  await expect(controller.list(DRAFT, visitor)).resolves.toEqual([]);
  expect(list.mock.calls).toEqual([[OPEN]]);
});
