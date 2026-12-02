/**
 * A finding is saved under its fingerprint, and one scan saves all of them in one upsert. Two
 * findings of one fingerprint are a 21000: the whole statement is refused, and so is every scan
 * after it, the paid rankings with it. The double of the database answers that refusal.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AIDataQualityService } from './ai-data-quality.service';
import { mockSupabase, writesTo } from '../../common/testing/supabase-chain';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';

/** Marie: in the directory as a referee, with no roster row, Registration or qualification. */
const MARIE = {
  id: 'gp-marie',
  given_name: 'Marie',
  family_name: 'Durand',
  display_name: 'Marie Durand',
  is_referee: true,
  merged_into_id: null,
  deleted_at: null,
};

const generate = vi.fn().mockResolvedValue({ text: '{}', costEur: 0.001 });

function scanOver(globalPersons: object[]) {
  const supabase = mockSupabase({
    ai_data_quality_scans: { data: { id: 'scan-1' }, error: null },
    ai_data_quality_findings: { rows: [] },
    global_persons: { rows: globalPersons as Array<Record<string, unknown>> },
    clubs: { rows: [] },
    referee_qualifications: { rows: [] },
    persons: { rows: [] },
    registrations: { rows: [] },
  });
  const service = new AIDataQualityService(
    supabase as never,
    {
      getActiveKeyInfo: vi.fn().mockResolvedValue({ id: 'k', provider: 'openai' }),
      generate,
    } as never,
    { isEnabled: vi.fn().mockResolvedValue(false) } as never,
  );
  const saved = () =>
    (writesTo(supabase, 'ai_data_quality_findings')[0]?.row ?? []) as Array<{
      fingerprint: string;
      evidence_json: { gap_code?: string };
    }>;
  return { service, saved };
}

const SCANS: Array<[string, (service: AIDataQualityService) => Promise<{ findingCount: number }>]> =
  [
    ['the AI scan', (service) => service.startScan('22222222-2222-4222-8222-222222222222')],
    ['the deterministic scan', (service) => service.runDeterministicScan(null)],
  ];

describe.each(SCANS)('the fingerprints of %s', (_scan, run) => {
  beforeEach(() => {
    vi.clearAllMocks();
    quietFailedCalls();
  });
  afterEach(() => vi.restoreAllMocks());

  it('are two for one person with two identity gaps, and the scan saves both', async () => {
    const { service, saved } = scanOver([MARIE]);

    await expect(run(service)).resolves.toMatchObject({ findingCount: 2 });

    expect(saved().map((row) => row.evidence_json.gap_code)).toEqual([
      'global_person_no_links',
      'referee_flag_no_qualifications',
    ]);
    expect(new Set(saved().map((row) => row.fingerprint)).size).toBe(2);
  });

  it('are never twice in one save, whatever the finders make', async () => {
    // The database holds no profile twice, and the paged read refuses one it would meet twice
    // (C-M1): a finder that answers each finding twice stands for whatever a finder makes.
    type Finder = (this: unknown, ...args: unknown[]) => unknown[];
    const proto = AIDataQualityService.prototype as unknown as Record<string, Finder>;
    const real = proto['findIdentityGaps']!;
    vi.spyOn(proto, 'findIdentityGaps').mockImplementation(function (this: unknown, ...args) {
      const found = real.apply(this, args);
      return [...found, ...found];
    });
    const { service, saved } = scanOver([MARIE]);

    await run(service);

    const fingerprints = saved().map((row) => row.fingerprint);
    expect(fingerprints.length).toBeGreaterThan(0);
    expect(new Set(fingerprints).size).toBe(fingerprints.length);
  });
});
