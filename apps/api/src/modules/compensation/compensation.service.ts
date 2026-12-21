import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { pinnableCompensationPlan } from './compensation-plan-pin';
import type {
  CompensationBreakdownLine,
  CompensationPhase,
  CompensationPlan,
  CompensationReport,
  RefereeRole,
} from '@myclash/types';
import type {
  CreatePlanDto,
  RoleRateEntryDto,
  TierEntryDto,
  UpdatePlanDto,
  UpsertEventSettingsDto,
} from './dto/compensation.dto';
import { databaseFailed } from '../../common/database-failed';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';

const FINALS_LABEL_RE = /FINAL|^F$|GOLD|BRONZE|3RD/i;

/**
 * Which rate a completed match is paid at, from its PHASE TYPE.
 *
 * This used to infer the phase from `lice_id` presence: a match on a piste was
 * "bracket", a match off one was "pool". That held only while match-scoped
 * assignments came exclusively from the bracket loader. Swiss also stores
 * `scope_type='match'` rows, so a scheduled Swiss bout would have been paid at
 * the BRACKET rate and an unscheduled one at the POOL rate — never at the
 * Swiss rate migration 0164 seeded.
 *
 * Elimination phases still split on the label, because finals share their
 * phase with the earlier rounds.
 */
export function compensationPhaseFor(
  phaseType: string | null | undefined,
  matchNumberLabel: string | null,
): CompensationPhase | null {
  if (phaseType === 'pool') return 'pool';
  if (phaseType === 'swiss') return 'swiss';
  if (phaseType === 'single_elim' || phaseType === 'double_elim') {
    return matchNumberLabel && FINALS_LABEL_RE.test(matchNumberLabel) ? 'finals' : 'bracket';
  }
  return null;
}

/**
 * Clamp a resolved tier amount to the event's optional cap and floor. The floor
 * is applied last, so a referee who worked is guaranteed the minimum even when
 * it exceeds the cap.
 */
export function clampCompensationAmount(
  amount: number,
  cap: number | null,
  floor: number | null,
): number {
  let result = amount;
  if (cap !== null && result > cap) result = cap;
  if (floor !== null && result < floor) result = floor;
  return result;
}

@Injectable()
export class CompensationService {
  constructor(private readonly supabase: SupabaseService) {}

  // ── Plans ──────────────────────────────────────────────────────────────────

  async listPlans(userId: string): Promise<CompensationPlan[]> {
    // Get org IDs the user belongs to for filtering
    const { data: memberships, error: membershipsError } = await this.supabase.service
      .from('organization_members')
      .select('organization_id')
      .eq('user_id', userId);
    if (membershipsError) {
      throw databaseFailed('the read of organization_members', membershipsError);
    }

    const orgIds = (memberships ?? []).map((m: Record<string, string>) => m['organization_id']);

    const { data, error } = await this.supabase.service
      .from('referee_compensation_plans')
      .select(`*, referee_compensation_role_rates(*), referee_compensation_tiers(*)`)
      .or(
        orgIds.length > 0
          ? `built_in.eq.true,public_visibility.eq.true,organization_id.in.(${orgIds.join(',')})`
          : `built_in.eq.true,public_visibility.eq.true`,
      )
      .order('created_at', { ascending: true });

    if (error) throw databaseFailed('the read of referee_compensation_plans', error);
    return (data ?? []).map((r) => this.mapPlan(r as Record<string, unknown>));
  }

  async createPlan(
    dto: CreatePlanDto,
    userId: string,
    organizationId: string,
  ): Promise<CompensationPlan> {
    await this.requireOrgAdmin(userId, organizationId);

    const { data, error } = await this.supabase.service
      .from('referee_compensation_plans')
      .insert({
        organization_id: organizationId,
        name: dto.name.trim(),
        description: dto.description?.trim() ?? null,
        built_in: false,
        public_visibility: dto.publicVisibility ?? false,
      })
      .select('*, referee_compensation_role_rates(*), referee_compensation_tiers(*)')
      .single();

    if (error) throw databaseFailed('the write of referee_compensation_plans', error);
    return this.mapPlan(data as Record<string, unknown>);
  }

  async updatePlan(planId: string, dto: UpdatePlanDto, userId: string): Promise<CompensationPlan> {
    const plan = await this.getPlanOrThrow(planId);
    if (plan.builtIn) throw new ForbiddenException('Built-in plans cannot be modified');
    if (plan.organizationId) await this.requireOrgAdmin(userId, plan.organizationId);

    const updates: Record<string, unknown> = {};
    if (dto.name !== undefined) updates['name'] = dto.name.trim();
    if (dto.description !== undefined) updates['description'] = dto.description?.trim() ?? null;
    if (dto.publicVisibility !== undefined) updates['public_visibility'] = dto.publicVisibility;

    const { data, error } = await this.supabase.service
      .from('referee_compensation_plans')
      .update(updates)
      .eq('id', planId)
      .select('*, referee_compensation_role_rates(*), referee_compensation_tiers(*)')
      .single();

    if (error) throw databaseFailed('the write of referee_compensation_plans', error);
    return this.mapPlan(data as Record<string, unknown>);
  }

  async deletePlan(planId: string, userId: string): Promise<void> {
    const plan = await this.getPlanOrThrow(planId);
    if (plan.builtIn) throw new ForbiddenException('Built-in plans cannot be deleted');
    if (plan.organizationId) await this.requireOrgAdmin(userId, plan.organizationId);

    const { error } = await this.supabase.service
      .from('referee_compensation_plans')
      .delete()
      .eq('id', planId);

    if (error) throw databaseFailed('the write of referee_compensation_plans', error);
  }

  async upsertRoleRates(
    planId: string,
    rates: RoleRateEntryDto[],
    userId: string,
  ): Promise<CompensationPlan> {
    const plan = await this.getPlanOrThrow(planId);
    if (plan.builtIn) throw new ForbiddenException('Built-in plans cannot be modified');
    if (plan.organizationId) await this.requireOrgAdmin(userId, plan.organizationId);

    await this.supabase.service
      .from('referee_compensation_role_rates')
      .delete()
      .eq('plan_id', planId);

    if (rates.length > 0) {
      const { error } = await this.supabase.service.from('referee_compensation_role_rates').insert(
        rates.map((r) => ({
          plan_id: planId,
          referee_role: r.refereeRole,
          compensation_phase: r.compensationPhase,
          tokens_per_match: r.tokensPerMatch,
        })),
      );
      if (error) throw databaseFailed('the write of referee_compensation_role_rates', error);
    }

    return this.getPlanWithDetails(planId);
  }

  async upsertTiers(
    planId: string,
    tiers: TierEntryDto[],
    userId: string,
  ): Promise<CompensationPlan> {
    const plan = await this.getPlanOrThrow(planId);
    if (plan.builtIn) throw new ForbiddenException('Built-in plans cannot be modified');
    if (plan.organizationId) await this.requireOrgAdmin(userId, plan.organizationId);

    await this.supabase.service.from('referee_compensation_tiers').delete().eq('plan_id', planId);

    if (tiers.length > 0) {
      const { error } = await this.supabase.service.from('referee_compensation_tiers').insert(
        tiers.map((t) => ({
          plan_id: planId,
          min_tokens: t.minTokens,
          max_tokens: t.maxTokens ?? null,
          amount: t.amount,
        })),
      );
      if (error) throw databaseFailed('the write of referee_compensation_tiers', error);
    }

    return this.getPlanWithDetails(planId);
  }

  // ── Event settings ─────────────────────────────────────────────────────────

  async getEventSettings(eventId: string) {
    const { data, error } = await this.supabase.service
      .from('referee_compensation_event_settings')
      .select('*, referee_compensation_plans(name)')
      .eq('event_id', eventId)
      .maybeSingle();

    if (error) throw databaseFailed('the read of referee_compensation_event_settings', error);
    if (!data) return null;

    const r = data as Record<string, unknown>;
    const planRecord = r['referee_compensation_plans'] as Record<string, string> | null;
    return {
      eventId: r['event_id'] as string,
      planId: r['plan_id'] as string,
      planName: planRecord?.['name'] ?? '',
      maxCompensationAmount: r['max_compensation_amount'] as number | null,
      minCompensationAmount: r['min_compensation_amount'] as number | null,
    };
  }

  async upsertEventSettings(eventId: string, dto: UpsertEventSettingsDto, userId: string) {
    const organizationId = await this.requireEventOrgAdmin(eventId, userId);
    if (!(await pinnableCompensationPlan(this.supabase, dto.planId, organizationId))) {
      throw new BadRequestException('This compensation plan is not available to this organisation');
    }

    const { data, error } = await this.supabase.service
      .from('referee_compensation_event_settings')
      .upsert({
        event_id: eventId,
        plan_id: dto.planId,
        max_compensation_amount: dto.maxCompensationAmount ?? null,
        min_compensation_amount: dto.minCompensationAmount ?? null,
        updated_at: new Date().toISOString(),
      })
      .select('*, referee_compensation_plans(name)')
      .single();

    if (error) throw databaseFailed('the write of referee_compensation_event_settings', error);
    const r = data as Record<string, unknown>;
    const planRecord = r['referee_compensation_plans'] as Record<string, string> | null;
    return {
      eventId: r['event_id'] as string,
      planId: r['plan_id'] as string,
      planName: planRecord?.['name'] ?? '',
      maxCompensationAmount: r['max_compensation_amount'] as number | null,
      minCompensationAmount: r['min_compensation_amount'] as number | null,
    };
  }

  // ── Compensation report ────────────────────────────────────────────────────

  async computeReport(eventId: string): Promise<CompensationReport> {
    const settings = await this.getEventSettings(eventId);
    if (!settings) throw new NotFoundException('No compensation plan configured for this event');

    const plan = await this.getPlanWithDetails(settings.planId);
    const cap = settings.maxCompensationAmount;
    const floor = settings.minCompensationAmount;

    // Build rate lookup: role → phase → tokensPerMatch
    const rateMap = new Map<string, number>();
    for (const rr of plan.roleRates) {
      rateMap.set(`${rr.refereeRole}:${rr.compensationPhase}`, Number(rr.tokensPerMatch));
    }

    // Tiers sorted ascending
    const tiers = [...plan.tiers].sort((a, b) => Number(a.minTokens) - Number(b.minTokens));

    // Post-0063 keyed on person_id. This read and the bouts' below are paged (ruling 1138):
    // PostgREST cuts a read at 1000 rows and says nothing, which would pay a referee less.
    const assignments = await readEveryRowOfListOrFault<Record<string, unknown>>(
      'the read of referee_assignments',
      [eventId],
      (ids) =>
        this.supabase.service
          .from('referee_assignments')
          .select('id, person_id, scope_type, role, pool_id, lice_id, match_id')
          .in('event_id', ids),
    );
    if (assignments.length === 0) {
      return {
        planId: plan.id,
        planName: plan.name,
        maxCap: cap,
        minFloor: floor,
        referees: [],
        grandTotal: 0,
      };
    }

    // Accumulator: person_id → role → phase → { matchCount, tokensPerMatch }
    const acc = new Map<string, Map<string, Map<CompensationPhase, number>>>();

    const addMatches = (
      personId: string,
      role: string,
      phase: CompensationPhase,
      count: number,
    ) => {
      if (!acc.has(personId)) acc.set(personId, new Map());
      const byRole = acc.get(personId)!;
      if (!byRole.has(role)) byRole.set(role, new Map());
      const byPhase = byRole.get(role)!;
      byPhase.set(phase, (byPhase.get(phase) ?? 0) + count);
    };

    // Pool assignments → count completed matches in pool
    const poolIds = [
      ...new Set(
        assignments
          .filter((a) => a['scope_type'] === 'pool' && a['pool_id'])
          .map((a) => a['pool_id'] as string),
      ),
    ];

    const poolMatchCounts = new Map<string, number>();
    // A failed read of the bouts would pay a referee less, in silence.
    const poolMatches = await readEveryRowOfListOrFault<{ id: string; pool_id: string }>(
      'the read of matches',
      poolIds,
      (ids) =>
        this.supabase.service
          .from('matches')
          .select('id, pool_id')
          .in('pool_id', ids)
          .eq('status', 'completed'),
    );
    for (const { pool_id: pid } of poolMatches) {
      poolMatchCounts.set(pid, (poolMatchCounts.get(pid) ?? 0) + 1);
    }

    // Lice assignments → count completed matches split by label
    const liceIds = [
      ...new Set(
        assignments
          .filter((a) => a['scope_type'] === 'lice' && a['lice_id'])
          .map((a) => a['lice_id'] as string),
      ),
    ];

    type LiceMatchRow = {
      id: string;
      lice_id: string;
      match_number_label: string | null;
      phases: { type: string } | Array<{ type: string }> | null;
    };
    // A lice-scoped assignment covers the whole session, so its matches are
    // bucketed one by one — a session can mix Swiss rounds and bracket rounds.
    const liceMatchesByPhase = new Map<string, Map<CompensationPhase, number>>();
    const liceMatches = await readEveryRowOfListOrFault<LiceMatchRow>(
      'the read of matches',
      liceIds,
      (ids) =>
        this.supabase.service
          .from('matches')
          .select('id, lice_id, match_number_label, phases(type)')
          .in('lice_id', ids)
          .eq('status', 'completed'),
    );
    for (const m of liceMatches) {
      const phaseRel = Array.isArray(m.phases) ? m.phases[0] : m.phases;
      const phase = compensationPhaseFor(phaseRel?.type, m.match_number_label);
      if (!phase) continue;
      const counts = liceMatchesByPhase.get(m.lice_id) ?? new Map<CompensationPhase, number>();
      counts.set(phase, (counts.get(phase) ?? 0) + 1);
      liceMatchesByPhase.set(m.lice_id, counts);
    }

    // Match-level assignments → single match, determine phase by label
    const matchIds = [
      ...new Set(
        assignments
          .filter((a) => a['scope_type'] === 'match' && a['match_id'])
          .map((a) => a['match_id'] as string),
      ),
    ];

    type MatchRow = {
      id: string;
      match_number_label: string | null;
      status: string;
      phases: { type: string } | Array<{ type: string }> | null;
    };
    const matches = await readEveryRowOfListOrFault<MatchRow>(
      'the read of matches',
      matchIds,
      (ids) =>
        this.supabase.service
          .from('matches')
          .select('id, match_number_label, status, phases(type)')
          .in('id', ids),
    );
    const matchRows = new Map(matches.map((m) => [m.id, m]));

    // Process each assignment
    for (const a of assignments) {
      const personId = a['person_id'] as string;
      const role = (a['role'] as string) ?? 'arbitre_table';

      if (a['scope_type'] === 'pool' && a['pool_id']) {
        const count = poolMatchCounts.get(a['pool_id'] as string) ?? 0;
        if (count > 0) addMatches(personId, role, 'pool', count);
      } else if (a['scope_type'] === 'lice' && a['lice_id']) {
        const counts = liceMatchesByPhase.get(a['lice_id'] as string);
        for (const [phase, count] of counts ?? []) {
          if (count > 0) addMatches(personId, role, phase, count);
        }
      } else if (a['scope_type'] === 'match' && a['match_id']) {
        const match = matchRows.get(a['match_id'] as string);
        if (match && match.status === 'completed') {
          const phaseRel = Array.isArray(match.phases) ? match.phases[0] : match.phases;
          const phase = compensationPhaseFor(phaseRel?.type, match.match_number_label);
          if (phase) addMatches(personId, role, phase, 1);
        }
      }
    }

    // Display name for each person we accumulated.
    const personIds = [...acc.keys()];
    const displayNames = new Map<string, string>();
    if (personIds.length > 0) {
      const { data: gpRows, error } = await this.supabase.service
        .from('global_persons')
        .select('id, given_name, family_name')
        .in('id', personIds);
      if (error) throw databaseFailed('the read of global_persons', error);
      for (const gp of (gpRows ?? []) as Array<{
        id: string;
        given_name: string | null;
        family_name: string | null;
      }>) {
        displayNames.set(gp.id, `${gp.given_name ?? ''} ${gp.family_name ?? ''}`.trim());
      }
    }

    // Payments key on person_id (migration 0163). They used to key on the auth
    // uid, which meant an unclaimed referee — nearly every referee at a real
    // event — could never be marked paid: the write landed under an id this
    // lookup did not read.
    const paymentMap = new Map<string, { paid: boolean; paidAt: string | null }>();
    if (personIds.length > 0) {
      const { data: payments, error } = await this.supabase.service
        .from('referee_compensation_payments')
        .select('person_id, paid, paid_at')
        .eq('event_id', eventId)
        .in('person_id', personIds);
      if (error) throw databaseFailed('the read of referee_compensation_payments', error);
      for (const p of (payments ?? []) as Array<Record<string, unknown>>) {
        paymentMap.set(p['person_id'] as string, {
          paid: Boolean(p['paid']),
          paidAt: (p['paid_at'] as string | null) ?? null,
        });
      }
    }

    // Build report. Keyed on person_id; userId surfaces when claimed.
    const referees: ReturnType<typeof this.buildRefereeReport>[] = [];

    for (const [personId, byRole] of acc) {
      const breakdown: CompensationBreakdownLine[] = [];
      let totalTokens = 0;

      for (const [role, byPhase] of byRole) {
        for (const [phase, matchCount] of byPhase) {
          const tokensPerMatch = rateMap.get(`${role}:${phase}`) ?? 0;
          const subtotal = matchCount * tokensPerMatch;
          totalTokens += subtotal;
          breakdown.push({
            phase,
            // `role` may be a custom skill ID (e.g. "custom-abc123") introduced by Task 6's
            // DTO loosening. The rate lookup handles this safely: unknown roles get
            // tokensPerMatch = 0 via the `?? 0` fallback. Cast preserved for type compat.
            role: role as RefereeRole,
            matchCount,
            tokensPerMatch,
            subtotal,
          });
        }
      }

      // Tier amount clamped to the event's floor/cap. Floor last → the minimum
      // is guaranteed for anyone who refereed (every person in `acc` has ≥1
      // counted match); if floor > cap, the floor wins.
      const amountOwed = clampCompensationAmount(this.resolveTier(totalTokens, tiers), cap, floor);

      const payment = paymentMap.get(personId);
      referees.push({
        personId,
        // Blank when no name is known: the page words it (`nameOrUnknown`), never the id.
        displayName: displayNames.get(personId) ?? '',
        totalTokens,
        amountOwed,
        paid: payment?.paid ?? false,
        paidAt: payment?.paidAt ?? null,
        breakdown,
      });
    }

    // By name, those with none last: the duties come in the order of their ids, which a corrected
    // crew changes.
    referees.sort(
      (a, b) =>
        Number(!a.displayName) - Number(!b.displayName) ||
        a.displayName.localeCompare(b.displayName) ||
        (a.personId < b.personId ? -1 : 1),
    );
    const grandTotal = referees.reduce((s, r) => s + r.amountOwed, 0);

    return {
      planId: plan.id,
      planName: plan.name,
      maxCap: cap,
      minFloor: floor,
      referees,
      grandTotal,
    };
  }

  /** `personId` is a global_persons.id — the id `computeReport` emits. */
  async togglePaid(eventId: string, personId: string, paid: boolean, actorId: string) {
    await this.requireEventOrgAdmin(eventId, actorId);

    const now = paid ? new Date().toISOString() : null;
    // onConflict on the natural key, NOT the default primary key. The PK is a
    // surrogate `id` this call never supplies, so a bare upsert always INSERTS
    // — the first toggle worked and every one after it 400d on
    // UNIQUE (event_id, person_id). Un-marking a referee as paid could
    // therefore never succeed.
    const { error } = await this.supabase.service.from('referee_compensation_payments').upsert(
      {
        event_id: eventId,
        person_id: personId,
        tokens_earned: 0,
        amount_owed: 0,
        paid,
        paid_at: now,
      },
      { onConflict: 'event_id,person_id' },
    );

    if (error) throw databaseFailed('the write of referee_compensation_payments', error);
  }

  // ── Private helpers ────────────────────────────────────────────────────────

  private async getPlanOrThrow(planId: string): Promise<CompensationPlan> {
    const { data, error } = await this.supabase.service
      .from('referee_compensation_plans')
      .select('*, referee_compensation_role_rates(*), referee_compensation_tiers(*)')
      .eq('id', planId)
      .maybeSingle();

    if (error) throw databaseFailed('the read of referee_compensation_plans', error);
    if (!data) throw new NotFoundException(`Compensation plan ${planId} not found`);
    return this.mapPlan(data as Record<string, unknown>);
  }

  private async getPlanWithDetails(planId: string): Promise<CompensationPlan> {
    return this.getPlanOrThrow(planId);
  }

  private mapPlan(r: Record<string, unknown>): CompensationPlan {
    const rates = (
      (r['referee_compensation_role_rates'] as Array<Record<string, unknown>>) ?? []
    ).map((rr) => ({
      id: rr['id'] as string,
      refereeRole: rr['referee_role'] as RefereeRole,
      compensationPhase: rr['compensation_phase'] as CompensationPhase,
      tokensPerMatch: Number(rr['tokens_per_match']),
    }));
    const tiers = ((r['referee_compensation_tiers'] as Array<Record<string, unknown>>) ?? []).map(
      (t) => ({
        id: t['id'] as string,
        minTokens: Number(t['min_tokens']),
        maxTokens: t['max_tokens'] != null ? Number(t['max_tokens']) : null,
        amount: Number(t['amount']),
      }),
    );
    return {
      id: r['id'] as string,
      organizationId: (r['organization_id'] as string | null) ?? null,
      name: r['name'] as string,
      description: (r['description'] as string | null) ?? null,
      builtIn: Boolean(r['built_in']),
      publicVisibility: Boolean(r['public_visibility']),
      createdAt: r['created_at'] as string,
      roleRates: rates,
      tiers,
    };
  }

  private resolveTier(
    totalTokens: number,
    tiers: Array<{ minTokens: number; maxTokens: number | null; amount: number }>,
  ): number {
    for (const tier of tiers) {
      const aboveMin = totalTokens >= Number(tier.minTokens);
      const belowMax = tier.maxTokens === null || totalTokens <= Number(tier.maxTokens);
      if (aboveMin && belowMax) return Number(tier.amount);
    }
    return 0;
  }

  /** A failed read is not a verdict: it throws, here and in `requireEventOrgAdmin`. */
  private async requireOrgAdmin(userId: string, organizationId: string): Promise<void> {
    const { data, error } = await this.supabase.service
      .from('organization_members')
      .select('role')
      .eq('user_id', userId)
      .eq('organization_id', organizationId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of organization_members', error);

    if (!data || !['admin', 'owner'].includes((data as Record<string, string>)['role'] ?? '')) {
      throw new ForbiddenException('Admin access required');
    }
  }

  /** An admin of the Event's organisation: every compensation read and write of an Event (ruling 63). */
  async requireEventOrgAdmin(eventId: string, userId: string): Promise<string> {
    const { data: event, error } = await this.supabase.service
      .from('events')
      .select('organization_id')
      .eq('id', eventId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of events', error);

    if (!event) throw new NotFoundException('Event not found');
    const organizationId = (event as Record<string, string>)['organization_id'] ?? '';
    await this.requireOrgAdmin(userId, organizationId);
    return organizationId;
  }

  // Used in buildRefereeReport type inference
  private buildRefereeReport(
    personId: string,
    displayName: string,
    totalTokens: number,
    amountOwed: number,
    paid: boolean,
    paidAt: string | null,
    breakdown: CompensationBreakdownLine[],
  ) {
    return { personId, displayName, totalTokens, amountOwed, paid, paidAt, breakdown };
  }
}
