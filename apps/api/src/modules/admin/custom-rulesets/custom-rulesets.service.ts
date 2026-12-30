import { slugFromName } from '@myclash/types';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  AuthoredTargetsSchema,
  DEFAULT_FORMULA_CONSTANTS,
  DOUBLE_PENALTY_FORMULA_KEYS,
  DoublePenaltySpecSchema,
  doublePenalty,
  previewFormulaScoring,
  FormulaConfigSchema,
  FormulaConstantsSchema,
  FormulaNodeSchema,
  MAX_AUTHORED_TARGET_VALUE,
  TFv1ConfigSchema,
  TiebreakerSchema,
  RulesetRegistry,
  type DoublePenaltySpec,
  type FormulaConfig,
  type FormulaDoublePenalty,
  type FormulaScoringPreview,
  type RankingRule,
  type RulesetMetadata,
  type StandingsColumn,
  type Tiebreaker,
} from '@myclash/rulesets';
import { DECISION_EDITIONS, EDITION_2026_10, type DecisionEdition } from '@myclash/rules';
import { RULESET_VERSION_IN_USE_CODE } from '@myclash/types/rules-change';
import { SupabaseService } from '../../supabase/supabase.service';
import { insertAuditLog } from '../../../common/audit-log';
import { customRulesetOrgVisibilityFilter } from '../../../common/custom-ruleset-visibility';
import { resolveOrganizationNames } from '../../../common/organization-names';
import { isSystemRuleset, normalizeRulesetVersion } from '../../events/ruleset-defaults';
import {
  describeForkLineage,
  RULESET_LINEAGE_COLUMNS,
  type LineageRow,
  type RulesetLineage,
} from '../../events/ruleset-lineage';
import {
  buildRulesetExport,
  scoringRulesetExportDefinitionSchema,
  type RulesetExportEnvelope,
} from '../../../common/ruleset-export';
import type { CreateCustomRulesetDto, UpdateCustomRulesetDto } from './dto/custom-rulesets.dto';
import {
  assertStartsWithoutPoolDraws,
  validateBuiltInFormatTfConfig,
  validateMatchFormatDefaults,
} from './match-format-defaults';
import { isWessexRuleset } from '@myclash/types/effective-rules';
import { databaseFailed, isUniqueViolation } from '../../../common/database-failed';

export interface CustomRulesetRow {
  id: string;
  code: string;
  version: string;
  name: string;
  description: string | null;
  status: 'draft' | 'published' | 'archived';
  score_formula: Record<string, unknown>;
  constants: Record<string, number>;
  tiebreakers: Array<{ variable: string; direction: 'asc' | 'desc' }>;
  match_format_defaults: Record<string, unknown> | null;
  double_penalty_formula: FormulaDoublePenalty | null;
  /**
   * Super-admin overrides for TF v1's TFv1ConfigSchema-shaped defaults
   * (winBonus, targetValues, matchFormat, doublePenaltyFormula).
   * Merged over the static TFv1DefaultConfig by resolveRulesetConfigDefaults.
   * Null for non-system rulesets.
   */
  tf_config: Record<string, unknown> | null;
  /**
   * The grammar half of the ruleset (migration 0143). First-class columns
   * rather than more tf_config JSONB, because tf_config is read only for
   * is_system rows — an org-authored ruleset could not declare any of this.
   */
  targets: Array<{ name: string; value: number }> | null;
  has_afterblow: boolean;
  /** Seeds a tournament's mode; the tournament stays authoritative. */
  afterblow_mode: 'full' | 'deductive' | null;
  /** Decides the button grid — see buildScoringButtons. */
  afterblow_valuation: 'fixed' | 'weighted' | null;
  afterblow_fixed_value: number | null;
  /** False: no draws in its Pools (0373). */
  has_pool_draws: boolean;
  /**
   * The end decision a formula ruleset was published with (migration 0228).
   * Null on a built-in's mirror row and on a coded fork, whose engine names it.
   */
  decision_edition: DecisionEdition | null;
  /** Set on a coded fork (0148): the built-in whose engine it reuses. */
  base_code: string | null;
  is_default: boolean;
  is_system: boolean;
  /** Set when an organizer authored the ruleset; null for platform/system rows. */
  owner_organization_id: string | null;
  /** True once a super-admin approves the submission for platform-wide sharing. */
  public_visibility: boolean;
  /** Non-null while a review is pending. Cleared on approve/reject. */
  submitted_for_review_at: string | null;
  /** Set by super-admin on rejection so the organizer knows why. */
  rejected_reason: string | null;
  created_by_user_id: string | null;
  created_at: string;
  updated_at: string;
}

/** The stateless validate/preview payload the authoring form calls before it
 *  saves or submits — the same checks the publish gates enforce, but reported
 *  rather than thrown, plus the sample scores for a live preview. */
/** What is wrong with a ruleset being written; the form names each in the reader's language. */
export type RulesetProblem = 'no_targets' | 'bad_target' | 'not_finite' | 'bad_formula';

export interface RulesetValidationResult {
  ok: boolean;
  errors: string[];
  preview: FormulaScoringPreview | null;
}

export interface CustomRulesetVersionRow {
  id: string;
  custom_ruleset_id: string;
  version: string;
  name: string;
  description: string | null;
  score_formula: Record<string, unknown>;
  constants: Record<string, number>;
  tiebreakers: Array<{ variable: string; direction: 'asc' | 'desc' }>;
  match_format_defaults: Record<string, unknown> | null;
  double_penalty_formula: FormulaDoublePenalty | null;
  // Grammar columns (migrations 0143/0145). A snapshot must carry these or a
  // tournament pinned to a published version resolves with NO grammar — the
  // resolver reads them off this row (ruleset-resolver.service.ts), so a
  // weighted-afterblow ruleset would resolve as no-afterblow once frozen.
  targets: Array<{ name: string; value: number }> | null;
  has_afterblow: boolean;
  afterblow_mode: 'full' | 'deductive' | null;
  afterblow_valuation: 'fixed' | 'weighted' | null;
  afterblow_fixed_value: number | null;
  has_pool_draws: boolean;
  /** Copied from the row when the snapshot is taken (0228); none for a coded fork. */
  decision_edition: DecisionEdition | null;
  published_at: string;
  published_by_user_id: string | null;
  is_frozen: boolean;
}

/**
 * A lean, org-facing projection of an *adoptable* scoring ruleset for the
 * Discover catalog: platform built-ins and other orgs' approved-public rows.
 * Deliberately not CustomRulesetRow — the catalog needs the owning-org name
 * (never a raw UUID in the UI) and none of the heavy config the Manage table
 * hydrates.
 */
export interface CatalogScoringRulesetSummary {
  id: string;
  code: string;
  version: string;
  name: string;
  description: string | null;
  /** A platform built-in (TF v1, Generic_PointsCap) vs another org's shared row. */
  is_system: boolean;
  /** Set on a coded fork: the built-in it reuses (drives the "forked from" line). */
  base_code: string | null;
  /** Null for built-ins; the sharing org's display name otherwise. */
  owner_organization_name: string | null;
  /** Grammar summary for the card. Null for built-ins (grammar lives in tf_config). */
  targets: Array<{ name: string; value: number }> | null;
  has_afterblow: boolean;
  /**
   * Computed lineage for a coded fork: the base's name + the per-bucket diff
   * that drives the card's lamps. Null when the ruleset reuses nothing. Always
   * SERVER-computed from effective behaviour — a client cannot derive this
   * faithfully from the row, and a lamp that disagrees with the content hash
   * is worse than no lamp (see ruleset-lineage.ts).
   */
  lineage: RulesetLineage | null;
}

/** The raw catalog row as selected: the summary's own fields plus the columns
 *  the lineage projection reads (which the summary does not re-export). */
type CatalogScoringRow = LineageRow & {
  version: string;
  name: string;
  description: string | null;
  is_system: boolean;
  owner_organization_id: string | null;
  public_visibility: boolean;
  has_afterblow: boolean;
};

/**
 * The grammar columns a snapshot must copy from the parent and a rollback must
 * restore. One helper so the two directions cannot drift — the exact failure
 * that let 0145's valuation columns be added to one resolver select and missed
 * on the other.
 */
export function grammarColumnsFrom(row: {
  targets: Array<{ name: string; value: number }> | null;
  has_afterblow: boolean;
  afterblow_mode: 'full' | 'deductive' | null;
  afterblow_valuation: 'fixed' | 'weighted' | null;
  afterblow_fixed_value: number | null;
  has_pool_draws: boolean;
}): Record<string, unknown> {
  return {
    targets: row.targets,
    has_afterblow: row.has_afterblow,
    afterblow_mode: row.afterblow_mode,
    afterblow_valuation: row.afterblow_valuation,
    afterblow_fixed_value: row.afterblow_fixed_value,
    has_pool_draws: row.has_pool_draws,
  };
}

/**
 * The version a club ruleset is stored under. "1" and "1.0" are stored as
 * 1.0.0, the form every reader resolves a stored pair by
 * (`normalizeRulesetVersion`): stored as typed, the picker listed a ruleset
 * the door that sets a Tournament's pair then refused as unknown.
 */
function storedVersion(typed: string | undefined): string {
  return normalizeRulesetVersion(typed?.trim() || '1.0.0');
}

/**
 * The end decision a formula ruleset written today runs: the newest edition,
 * the one the shared decision makes now (ruling "Edition day", 2026-10-17: the
 * day it is published fixes it).
 */
export const TODAYS_EDITION: DecisionEdition = DECISION_EDITIONS[DECISION_EDITIONS.length - 1]!;

/**
 * Auto-bump the patch component of a semver-ish string (e.g. '1.0.0' -> '1.0.1',
 * '2.3' -> '2.3.1'). Falls back to suffixing '.1' for non-numeric tails. The
 * operator can override this by passing an explicit `nextVersion` to publish().
 */
export function bumpPatchVersion(version: string): string {
  const trimmed = (version ?? '').trim();
  if (!trimmed) return '1.0.1';
  const parts = trimmed.split('.');
  if (parts.length === 0) return `${trimmed}.1`;
  const tail = parts[parts.length - 1] ?? '';
  const tailNum = Number.parseInt(tail, 10);
  if (Number.isFinite(tailNum) && /^\d+$/.test(tail)) {
    parts[parts.length - 1] = String(tailNum + 1);
    return parts.join('.');
  }
  return `${trimmed}.1`;
}

/**
 * Validate a super-admin `tf_config` patch. We accept any subset of the
 * TFv1ConfigSchema-shaped object (winBonus, targetValues, matchFormat,
 * doublePenaltyFormula). The schema's defaults fill in any missing fields at
 * parse time, but we strip those back out so the stored row reflects only the
 * operator's explicit overrides — keeping the merge inside
 * resolveRulesetConfigDefaults predictable. A key the schema does not know is
 * dropped too: no forfeit rule is stored here (rulings 63 and 68).
 */
export function validateTfConfigPatch(raw: unknown): Record<string, unknown> {
  if (raw === null || raw === undefined) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new BadRequestException('tfConfig must be an object');
  }
  const patch = raw as Record<string, unknown>;
  // Use the full schema's parse so each branch is validated in context, then
  // pick only the keys the caller actually provided. This catches type errors
  // (e.g. winBonus as a string) without smuggling defaults into the patch.
  let parsed: Record<string, unknown>;
  try {
    parsed = TFv1ConfigSchema.parse({ ...patch });
  } catch (err) {
    const issues = (err as { issues?: Array<{ path: Array<string | number>; message: string }> })
      .issues;
    const msg = Array.isArray(issues)
      ? issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')
      : String(err);
    throw new BadRequestException(`Invalid tfConfig: ${msg}`);
  }
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(patch)) {
    // The schema serves club formulas too: TF v1 does not offer to rank per bout (`hasPerBout`).
    if (key in parsed && key !== 'comparePerBout') out[key] = patch[key];
  }
  // The TF parse above reads a legacy key of the match format and lets it through; stored raw, it
  // would override the field the editor shows. The one check of a stored match format refuses it.
  if (out['matchFormat'] !== undefined) validateMatchFormatDefaults(out['matchFormat']);
  refuseUnplayableTargets(out);
  return out;
}

/**
 * The TF parse above reads targets with the READ bound (`MAX_STORED_TARGET_VALUE`, 99), so a stored
 * config written before the bound still parses. A WRITE takes the authoring bound, 1 to 10, as the
 * create and update DTOs and a Tournament's own config do: a target worth more makes a pad button
 * whose exchange the API refuses. The legacy pair is checked too, because a config without
 * `targets` derives them from it (`withDerivedTargets`).
 */
function refuseUnplayableTargets(patch: Record<string, unknown>): void {
  const message = `Invalid tfConfig: each target needs a name and a value between 1 and ${MAX_AUTHORED_TARGET_VALUE}.`;
  if (
    patch['targets'] !== undefined &&
    !AuthoredTargetsSchema.safeParse(patch['targets']).success
  ) {
    throw new BadRequestException(message);
  }
  const pair = patch['targetValues'] as Record<string, unknown> | undefined;
  const values = pair ? [pair['deepTarget'], pair['shallowTarget']] : [];
  if (values.some((value) => typeof value === 'number' && value > MAX_AUTHORED_TARGET_VALUE)) {
    throw new BadRequestException(message);
  }
}

/**
 * Validate a custom ruleset's `double_penalty_formula` — a whitelist KEY or an
 * authored `FormulaNode` AST (the `DoublePenaltySpec` shape), or either under
 * `perBout` — stored in the JSONB column since migration 0146.
 *
 * The old TEXT/whitelist-only validator used `new Function('n', ...)`,
 * justified by a character filter. AGENTS.md hard rule #5 admits no such
 * exemption: no eval, no Function(). This validates and evaluates OUR AST — a
 * Zod-validated tree over a fixed variable domain, run by our own interpreter —
 * so the rule still holds: it forbids EXECUTING input, not authoring formulas.
 *
 * The column is no longer inert. It is the NAMED double-penalty sub-formula a
 * FormulaRuleset's score references through the `doublePenalty` variable
 * (FormulaConfig.doublePenaltyFormula) — so a ruleset with a nonlinear penalty
 * authors it here once instead of inlining it in `scoreFormula`. Optional: a
 * ruleset that does not penalise doubles simply leaves it null.
 */
export function validateDoublePenaltyFormula(raw: unknown): FormulaDoublePenalty {
  if (typeof raw !== 'object' || raw === null || !('perBout' in raw))
    return validatePenaltyRule(raw);
  if (Object.keys(raw).length > 1) {
    throw new BadRequestException('A double-penalty formula per bout holds its rule only');
  }
  return { perBout: validatePenaltyRule(raw.perBout) };
}

function validatePenaltyRule(raw: unknown): DoublePenaltySpec {
  // A whitelist KEY: keep the friendly "allowed values" error rather than a
  // raw Zod union failure.
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) {
      throw new BadRequestException('Double-penalty formula cannot be empty');
    }
    if (!(DOUBLE_PENALTY_FORMULA_KEYS as readonly string[]).includes(trimmed)) {
      throw new BadRequestException(
        `Unsupported double-penalty formula "${trimmed}". Allowed values: ${DOUBLE_PENALTY_FORMULA_KEYS.join(', ')}.`,
      );
    }
    return trimmed as DoublePenaltySpec;
  }

  // An authored AST: Zod-validate the shape, then a finite-output dry-run — the
  // same sanity check as before, on OUR AST rather than constructed code (rule
  // #5). FormulaNodeSchema already rejects Infinity literals and evaluateFormula
  // maps x/0 to x, so a valid AST is finite by construction; the dry-run guards
  // against a future grammar change silently reintroducing a non-finite path.
  let spec: DoublePenaltySpec;
  try {
    spec = DoublePenaltySpecSchema.parse(raw);
  } catch (err) {
    throw new BadRequestException(
      `Invalid double-penalty formula: ${formatDoublePenaltyError(err)}`,
    );
  }
  for (const n of [0, 1, 2, 5, 10, 50]) {
    if (!Number.isFinite(doublePenalty(n, spec))) {
      throw new BadRequestException('Double-penalty formula must produce a finite value');
    }
  }
  return spec;
}

function formatDoublePenaltyError(err: unknown): string {
  const issues = (err as { issues?: Array<{ path: Array<string | number>; message: string }> })
    .issues;
  return Array.isArray(issues)
    ? issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')
    : String(err);
}

/**
 * For `is_system: true` rows, the editable `tiebreakers` array is empty
 * because the real ranking rules live on the coded ruleset's
 * `rankingChain`. We surface them as a sibling field along with the
 * ruleset's audit-friendly metadata so the admin UI can render a
 * read-only "system ruleset details" panel.
 */
export interface CustomRulesetRowHydrated extends CustomRulesetRow {
  systemRankingChain?: RankingRule[];
  systemStandingsColumns?: StandingsColumn[];
  systemMetadata?: RulesetMetadata;
  /** Computed fork lineage (base name + bucket diff), null when nothing is
   *  reused. Same field, same shape and same computation as the catalog's — the
   *  Manage table, the edit page and a Discover card must never disagree. */
  lineage?: RulesetLineage | null;
}

// Zod's `z.array(TiebreakerSchema).max(16)` — but we don't pull zod here. Use
// the FormulaConfigSchema's array shape via a manual length check below.
const MAX_TIEBREAKERS = 16;

const slugify = (name: string) => slugFromName(name, 60);

/** The refusal of a change to a version a tournament or a bout uses; the club's page words it by its code. */
const rulesetVersionInUse = (change: 'edited' | 'rolled back' | 'unpublished') =>
  new ConflictException({
    message:
      `This version is in use by a tournament or a bout and cannot be ${change}. ` +
      'Publish a new version, or change a copy of it.',
    code: RULESET_VERSION_IN_USE_CODE,
  });

/**
 * Map authored grammar onto its columns.
 *
 * `hasAfterblow: false` forces the mode to NULL rather than leaving a stale one
 * behind: a mode without the concept is meaningless and would seed a tournament
 * with a setting the ruleset's own grammar cannot produce.
 */
export function grammarColumns(dto: {
  targets?: Array<{ name: string; value: number }>;
  hasAfterblow?: boolean;
  afterblowMode?: 'full' | 'deductive';
  afterblowValuation?: 'fixed' | 'weighted';
  afterblowFixedValue?: number;
  hasPoolDraws?: boolean;
}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (dto.targets !== undefined) out['targets'] = dto.targets;
  if (dto.hasPoolDraws !== undefined) out['has_pool_draws'] = dto.hasPoolDraws;
  if (dto.hasAfterblow !== undefined) {
    out['has_afterblow'] = dto.hasAfterblow;
    // Turning afterblow off clears everything that only means something while
    // it is on, rather than leaving a stale rule behind for the next reader.
    if (!dto.hasAfterblow) {
      out['afterblow_mode'] = null;
      out['afterblow_valuation'] = null;
      out['afterblow_fixed_value'] = null;
    }
  }
  if (dto.hasAfterblow === false) return out;
  if (dto.afterblowMode !== undefined) out['afterblow_mode'] = dto.afterblowMode;
  if (dto.afterblowValuation !== undefined) {
    out['afterblow_valuation'] = dto.afterblowValuation;
  }
  if (dto.afterblowFixedValue !== undefined) {
    out['afterblow_fixed_value'] = dto.afterblowFixedValue;
  }
  return out;
}

/** The match format a create stores, refused when it records a draw on a ruleset with none. */
function createdMatchFormat(dto: CreateCustomRulesetDto): Record<string, unknown> | null {
  const format = validateMatchFormatDefaults(dto.matchFormatDefaults);
  if (dto.hasPoolDraws === false) assertStartsWithoutPoolDraws(format);
  return format;
}

/**
 * An edit that leaves a ruleset with no draws a match format that records one, whichever it sends. A
 * built-in's draws and a fork's are their engine's: neither takes the setting.
 */
function refuseDrawsWithNone(existing: CustomRulesetRow, dto: UpdateCustomRulesetDto): void {
  if (existing.is_system || existing.base_code) {
    if (dto.hasPoolDraws === undefined) return;
    throw new BadRequestException('Only a club formula ruleset sets whether its pools have draws');
  }
  const sent = dto.hasPoolDraws !== undefined || dto.matchFormatDefaults !== undefined;
  if (!sent || (dto.hasPoolDraws ?? existing.has_pool_draws) !== false) return;
  const format =
    dto.matchFormatDefaults === undefined
      ? existing.match_format_defaults
      : dto.matchFormatDefaults;
  assertStartsWithoutPoolDraws(format);
}

@Injectable()
export class CustomRulesetsService {
  private readonly logger = new Logger(CustomRulesetsService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly registry: RulesetRegistry,
  ) {}

  async list(): Promise<CustomRulesetRow[]> {
    const { data, error } = await this.supabase.service
      .from('custom_rulesets')
      .select('*')
      .order('is_default', { ascending: false })
      .order('is_system', { ascending: false })
      .order('name', { ascending: true });
    if (error) throw databaseFailed('the read of custom_rulesets', error);
    return (data ?? []) as CustomRulesetRow[];
  }

  async getById(id: string): Promise<CustomRulesetRowHydrated> {
    const { data, error } = await this.supabase.service
      .from('custom_rulesets')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (error) throw databaseFailed('the read of custom_rulesets', error);
    if (!data) throw new NotFoundException(`Custom ruleset ${id} not found`);
    return this.hydrateSystemRow(data as CustomRulesetRow);
  }

  /**
   * For `is_system: true` rows, look up the coded ruleset in the registry
   * and attach its `rankingChain`, `standingsColumns`, and `metadata` so
   * the admin UI can render the real tie-breakers (currently hidden
   * because the DB row's `tiebreakers` array is empty for system rows).
   */
  private hydrateSystemRow(row: CustomRulesetRow): CustomRulesetRowHydrated {
    if (!row.is_system) return row;
    // The mirror row keeps the version it was seeded with; the engine it shows
    // is the built-in's latest, the one a new fork of it gets.
    const latest = this.registry.latestVersionOf(row.code);
    const coded = latest ? this.registry.get(row.code, latest) : null;
    if (!coded) return row;
    return {
      ...row,
      systemRankingChain: coded.rankingChain ?? [],
      systemStandingsColumns: coded.standingsColumns ?? [],
      systemMetadata: coded.metadata ?? {},
    };
  }

  async create(dto: CreateCustomRulesetDto, actorUserId: string): Promise<CustomRulesetRow> {
    const config = this.validateConfig({
      scoreFormula: dto.scoreFormula,
      constants: dto.constants,
      tiebreakers: dto.tiebreakers,
    });

    const baseSlug = slugify(dto.name);
    if (!baseSlug)
      throw new BadRequestException('Name must contain at least one alphanumeric character');
    const code = `custom_${baseSlug}-${Date.now().toString(36)}`;

    const doublePenaltyFormula = dto.doublePenaltyFormula
      ? validateDoublePenaltyFormula(dto.doublePenaltyFormula)
      : null;

    const { data, error } = await this.supabase.service
      .from('custom_rulesets')
      .insert({
        code,
        version: storedVersion(dto.version),
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        status: 'draft',
        score_formula: config.scoreFormula,
        constants: config.constants,
        tiebreakers: config.tiebreakers,
        match_format_defaults: createdMatchFormat(dto),
        double_penalty_formula: doublePenaltyFormula,
        // A draft is scored as its draft (ruling 6); publishing it sets the edition of its day.
        decision_edition: TODAYS_EDITION,
        is_default: false,
        is_system: false,
        ...grammarColumns(dto),
        created_by_user_id: actorUserId,
      })
      .select('*')
      .single();
    if (error || !data) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(`Ruleset code "${code}" already exists`);
      }
      throw databaseFailed('the write of custom_rulesets', error ?? {});
    }

    await this.writeAuditLog(actorUserId, 'custom_ruleset.create', (data as CustomRulesetRow).id, {
      code,
    });
    return data as CustomRulesetRow;
  }

  async update(
    id: string,
    dto: UpdateCustomRulesetDto,
    actorUserId: string,
  ): Promise<CustomRulesetRow> {
    const existing = await this.getById(id);

    // Frozen version (a Tournament pins this code@version, or a bout holds a copy naming it):
    // reject the edit. Each app words what its reader can do then: a super admin publishes a new
    // version, a club clones the ruleset.
    // Only relevant for non-system rulesets — system rows live in the version
    // snapshot table separately (see Round 6 + Round 7 design notes).
    if (!existing.is_system && (await this.isCurrentVersionFrozen(existing))) {
      throw rulesetVersionInUse('edited');
    }

    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (dto.name !== undefined) updates['name'] = dto.name.trim();
    if (dto.description !== undefined) updates['description'] = dto.description?.trim() || null;
    if (dto.version !== undefined) updates['version'] = storedVersion(dto.version);

    // The effective double-penalty spec (validated) — reused for the finite
    // dry-run below and the stored column.
    const effectiveDoublePenalty =
      dto.doublePenaltyFormula !== undefined
        ? dto.doublePenaltyFormula
          ? validateDoublePenaltyFormula(dto.doublePenaltyFormula)
          : null
        : (existing.double_penalty_formula ?? null);

    // For system rulesets, the parent row's score_formula / constants /
    // tiebreakers are empty placeholders (the real values live in the code
    // plugin). Skip the FormulaConfig validation path entirely for them — the
    // operator edits TF v1 via `tfConfig` instead.
    if (
      !existing.is_system &&
      (dto.scoreFormula !== undefined ||
        dto.constants !== undefined ||
        dto.tiebreakers !== undefined)
    ) {
      const config = this.validateConfig({
        scoreFormula: dto.scoreFormula ?? existing.score_formula,
        constants: dto.constants ?? existing.constants,
        tiebreakers: dto.tiebreakers ?? existing.tiebreakers,
      });
      // Re-run the finite dry-run the publish gates enforce. An org ruleset is
      // edited in place WHILE published, and validateConfig is only a shape
      // check — a literal/constant like 1e308 is finite but overflows at score
      // time. Without this, update() re-opens the exact breakage createForOrg
      // rejects. (A coded fork's empty score_formula already throws above.)
      config.doublePenaltyFormula = effectiveDoublePenalty;
      this.assertFormulaFinite(config);
      if (dto.scoreFormula !== undefined) updates['score_formula'] = config.scoreFormula;
      if (dto.constants !== undefined) updates['constants'] = config.constants;
      if (dto.tiebreakers !== undefined) updates['tiebreakers'] = config.tiebreakers;
    }

    if (dto.matchFormatDefaults !== undefined) {
      updates['match_format_defaults'] = validateMatchFormatDefaults(dto.matchFormatDefaults);
    }
    refuseDrawsWithNone(existing, dto);
    if (dto.doublePenaltyFormula !== undefined) {
      updates['double_penalty_formula'] = effectiveDoublePenalty;
    }
    Object.assign(updates, grammarColumns(dto));
    if (dto.tfConfig !== undefined) {
      // Validate against TFv1ConfigSchema.partial() — accept any subset of the
      // schema's fields. Meaningful for TF v1 and its forks; every other built-in
      // keeps only its match format there (ruling 139).
      updates['tf_config'] =
        existing.code === 'Generic_PointsCap' || isWessexRuleset(existing.code)
          ? validateBuiltInFormatTfConfig(existing.code, dto.tfConfig)
          : validateTfConfigPatch(dto.tfConfig);
    }

    const { data, error } = await this.supabase.service
      .from('custom_rulesets')
      .update(updates)
      .eq('id', id)
      .select('*')
      .single();
    if (error || !data) throw databaseFailed('the write of custom_rulesets', error ?? {});

    await this.writeAuditLog(actorUserId, 'custom_ruleset.update', id, {
      fields: Object.keys(updates),
    });
    return data as CustomRulesetRow;
  }

  /**
   * Copy a ruleset into a new draft.
   *
   * This was the only write path that could produce a row `create`,
   * `createForOrg` and `update` would all have rejected: it copied the source
   * columns straight into the INSERT without running `validateConfig`. Both
   * checks below close that gap, and they close it at different levels.
   *
   * The `is_system` guard is the specific case. System rows carry EMPTY
   * `score_formula` / `constants` / `tiebreakers` placeholders — migration 0038
   * seeds them and says so: "their formula/constants/tiebreakers fields are
   * nominal — the runtime always prefers the in-code plugin for these codes".
   * That holds only while `is_system` is true. Cloning flipped it to false and
   * turned the placeholders load-bearing: the resolver stops short-circuiting
   * to the registry, builds a FormulaRuleset from `{}`, and standings blow up
   * with "Cannot read properties of undefined" while match scoring silently
   * carries on under Generic_PointsCap's semantics. The clone also dropped
   * `tf_config`, which is where every one of TF v1's real tunables lives, so
   * there was nothing to salvage either.
   *
   * `validateConfig` is the general invariant: a clone must satisfy what every
   * other writer satisfies, whatever the source row. It also catches a
   * corrupt non-system source, which the guard alone would let through.
   *
   * Cloning a built-in is still supported — through the org flow
   * (`/org/:slug/rulesets/scoring/new?cloneFrom=<id>`), which pre-fills the
   * form from the built-in and requires the operator to author a score
   * formula before `createForOrg` will accept it.
   *
   * The copy is a new draft, not the source's version: it takes today's end
   * decision, and its own publish day's later (0228).
   */
  async clone(id: string, actorUserId: string): Promise<CustomRulesetRow> {
    const src = await this.getById(id);
    if (src.is_system) {
      throw new ForbiddenException(
        'System rulesets cannot be cloned directly — their scoring lives in code, not in the row. ' +
          'Create a ruleset for your organisation from this one instead.',
      );
    }
    const config = this.validateConfig({
      scoreFormula: src.score_formula,
      constants: src.constants,
      tiebreakers: src.tiebreakers,
    });
    const baseSlug = slugify(`${src.name}-copy`);
    const code = `custom_${baseSlug}-${Date.now().toString(36)}`;
    const { data, error } = await this.supabase.service
      .from('custom_rulesets')
      .insert({
        code,
        version: '1.0.0',
        name: `${src.name} (copy)`,
        description: src.description,
        status: 'draft',
        score_formula: config.scoreFormula,
        constants: config.constants,
        tiebreakers: config.tiebreakers,
        match_format_defaults: src.match_format_defaults,
        double_penalty_formula: src.double_penalty_formula,
        decision_edition: TODAYS_EDITION,
        is_default: false,
        is_system: false,
        // Carry the source's grammar. Dropping it here would repeat the bug
        // that made cloning TF_v1 produce a ruleset with nothing in it.
        ...grammarColumnsFrom(src),
        created_by_user_id: actorUserId,
      })
      .select('*')
      .single();
    if (error || !data) throw databaseFailed('the write of custom_rulesets', error ?? {});

    await this.writeAuditLog(actorUserId, 'custom_ruleset.clone', (data as CustomRulesetRow).id, {
      sourceId: id,
      code,
    });
    return data as CustomRulesetRow;
  }

  async remove(id: string, actorUserId: string): Promise<{ archived: boolean }> {
    const existing = await this.getById(id);
    if (existing.is_system) throw new ForbiddenException('System rulesets cannot be deleted');
    if (existing.is_default)
      throw new BadRequestException(
        'Cannot delete the default ruleset. Set another ruleset as default first.',
      );

    // Delist ≠ delete: a ruleset any tournament pins, or any bout carries, must
    // resolve forever, so a hard delete would 400 that tournament's standings, and
    // the scorer would refuse every correction of its bouts. Soft-archive instead —
    // the row leaves every picker/list but stays resolvable. Only an
    // unreferenced ruleset is truly deleted.
    if (await this.isReferencedByAnyTournamentOrBout(existing.code)) {
      await this.updateStatus(id, 'archived', actorUserId);
      return { archived: true };
    }

    const { error } = await this.supabase.service.from('custom_rulesets').delete().eq('id', id);
    if (error) throw databaseFailed('the write of custom_rulesets', error);

    await this.writeAuditLog(actorUserId, 'custom_ruleset.delete', id, { code: existing.code });
    return { archived: false };
  }

  async publish(id: string, actorUserId: string, nextVersion?: string): Promise<CustomRulesetRow> {
    const existing = await this.getById(id);
    if (existing.is_system) throw new ForbiddenException('System rulesets are always published');

    // Publish-time dry-run: reject empty grammar, an unresolvable coded base, or
    // a formula that can score non-finite — better to fail loudly here than at
    // standings-render time. Correctly skips a coded fork's (empty) formula.
    this.dryRunRuleset(existing);

    // Snapshot the current row payload as an immutable version, then auto-bump
    // the parent row's version (patch) so subsequent edits target a fresh slot.
    // Caller can override the next version string via `nextVersion` (e.g. for
    // a minor/major bump).
    await this.snapshotVersion(await this.withTodaysEdition(existing), actorUserId);

    const bumped = storedVersion(nextVersion?.trim() || bumpPatchVersion(existing.version));

    const { error: bumpError } = await this.supabase.service
      .from('custom_rulesets')
      .update({ version: bumped, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (bumpError) throw databaseFailed('the write of custom_rulesets', bumpError);

    await this.writeAuditLog(actorUserId, 'custom_ruleset.version.snapshot', id, {
      version: existing.version,
      nextVersion: bumped,
    });

    return this.updateStatus(id, 'published', actorUserId);
  }

  /**
   * The row as its version is published: a formula takes the end decision of
   * the day (ruling "Edition day"), unless a Tournament or a bout already scores
   * with that version (the edit guard's rule), which then keeps the one it is
   * scored under, as the edit guard keeps its formula. A coded fork holds none:
   * its base engine names it.
   */
  private async withTodaysEdition(row: CustomRulesetRow): Promise<CustomRulesetRow> {
    if (row.base_code || row.decision_edition === TODAYS_EDITION) return row;
    if (await this.isCurrentVersionFrozen(row)) return row;
    const { error } = await this.supabase.service
      .from('custom_rulesets')
      .update({ decision_edition: TODAYS_EDITION })
      .eq('id', row.id);
    if (error) throw databaseFailed('the write of custom_rulesets', error);
    return { ...row, decision_edition: TODAYS_EDITION };
  }

  /**
   * Insert a snapshot row into custom_ruleset_versions capturing the parent
   * row's current payload, its end decision included. Called from publish()
   * and never directly from the controller.
   */
  private async snapshotVersion(existing: CustomRulesetRow, actorUserId: string): Promise<void> {
    const { error } = await this.supabase.service.from('custom_ruleset_versions').insert({
      custom_ruleset_id: existing.id,
      version: existing.version,
      name: existing.name,
      description: existing.description,
      score_formula: existing.score_formula,
      constants: existing.constants,
      tiebreakers: existing.tiebreakers,
      match_format_defaults: existing.match_format_defaults,
      double_penalty_formula: existing.double_penalty_formula,
      ...grammarColumnsFrom(existing),
      decision_edition: existing.decision_edition,
      published_by_user_id: actorUserId === 'unknown' ? null : actorUserId,
    });
    if (error) {
      // A unique-constraint hit means we've already snapshotted this version
      // (e.g. publish → unpublish → publish without changes). That's harmless;
      // skip silently.
      if (!isUniqueViolation(error)) {
        throw databaseFailed('the write of custom_ruleset_versions', error);
      }
    }
  }

  /**
   * True if the current (code, version) pair on the parent row is pinned by a
   * Tournament or held by a bout, in which case further edits would silently
   * change scoring for them. A bout keeps the copy of its rules it was stamped
   * with when its Tournament moves to another ruleset: counting Tournaments
   * alone, the row was editable again while bouts fought under it still scored
   * with it, and a correction of one was then decided by the edited formula. A
   * bout not started holds the copies it held before too (ruling M "Draft lock",
   * 0232): a Start pressed with no network may put it back on one. A count that
   * fails is an error: read as 0, the edit went through.
   */
  private async isCurrentVersionFrozen(row: CustomRulesetRow): Promise<boolean> {
    const pinned = await this.supabase.service
      .from('tournaments')
      .select('id', { count: 'exact', head: true })
      .eq('ruleset_code', row.code)
      .eq('ruleset_version', row.version);
    if (pinned.error)
      throw new Error(
        `The tournaments of ruleset ${row.code}@${row.version} were not counted: ${pinned.error.message}`,
      );
    if ((pinned.count ?? 0) > 0) return true;
    // A POST call, as the house reads an rpc.
    const held = await this.supabase.service.rpc('ruleset_pair_held_by_a_bout', {
      p_code: row.code,
      p_version: row.version,
    });
    if (held.error)
      throw new Error(
        `The bouts of ruleset ${row.code}@${row.version} were not counted: ${held.error.message}`,
      );
    // An answer that is not a yes or a no is not a no: read as one, the edit went through.
    if (typeof held.data !== 'boolean')
      throw new Error(
        `The bouts of ruleset ${row.code}@${row.version} were not counted: no answer`,
      );
    return held.data;
  }

  /**
   * True if any tournament pins this ruleset by code (ANY version) — broader
   * than isCurrentVersionFrozen. A hard delete removes the parent row, which the
   * resolver's snapshot path needs to bridge (code, version) → snapshot via the
   * parent id; so deleting orphans every pinned version, not just the current
   * one. Delete callers use this to soft-archive instead.
   */
  /**
   * Does a Tournament pin this code, or a copy of a bout's rules name it (0229)? Every bout holds a
   * copy (0232), and a copy is never deleted while its Tournament lives: a bout keeps the ruleset
   * it was stamped with when its Tournament moves to another one. Deleted, a correction of a
   * finished bout could not be scored, and an archive carrying the copy could not be restored (its
   * pair would not resolve). A count that fails is an error: read as 0, the ruleset was deleted.
   */
  private async isReferencedByAnyTournamentOrBout(code: string): Promise<boolean> {
    for (const table of ['tournaments', 'match_rules'] as const) {
      const { count, error } = await this.supabase.service
        .from(table)
        .select('id', { count: 'exact', head: true })
        .eq('ruleset_code', code);
      if (error)
        throw new Error(`The ${table} of ruleset ${code} were not counted: ${error.message}`);
      if ((count ?? 0) > 0) return true;
    }
    return false;
  }

  /** History of published snapshots, most recent first. */
  async listVersions(id: string): Promise<CustomRulesetVersionRow[]> {
    await this.getById(id); // 404 if missing
    const { data, error } = await this.supabase.service
      .from('custom_ruleset_versions')
      .select('*')
      .eq('custom_ruleset_id', id)
      .order('published_at', { ascending: false });
    if (error) throw databaseFailed('the read of custom_ruleset_versions', error);
    return (data ?? []) as CustomRulesetVersionRow[];
  }

  /**
   * Restore a prior snapshot onto the parent row as a fresh draft. The
   * parent row's `version` is unchanged — the operator will assign the next
   * version string when they next publish. The restored payload becomes
   * editable again (status flips to draft).
   */
  async rollback(id: string, versionId: string, actorUserId: string): Promise<CustomRulesetRow> {
    const existing = await this.getById(id);
    if (existing.is_system) {
      throw new ForbiddenException('System rulesets cannot be rolled back');
    }
    // Rollback rewrites the parent row and drops it to draft. A Tournament or a bout
    // on the current version would be scored by other rules — refuse and steer the
    // operator to publish a new version. Mirrors update()'s guard.
    if (await this.isCurrentVersionFrozen(existing)) {
      throw rulesetVersionInUse('rolled back');
    }

    const { data: snap, error: snapErr } = await this.supabase.service
      .from('custom_ruleset_versions')
      .select('*')
      .eq('id', versionId)
      .eq('custom_ruleset_id', id)
      .maybeSingle();
    if (snapErr) throw databaseFailed('the read of custom_ruleset_versions', snapErr);
    if (!snap) throw new NotFoundException(`Version ${versionId} not found for ruleset ${id}`);
    const snapshot = snap as CustomRulesetVersionRow;

    const { data, error } = await this.supabase.service
      .from('custom_rulesets')
      .update({
        name: snapshot.name,
        description: snapshot.description,
        score_formula: snapshot.score_formula,
        constants: snapshot.constants,
        tiebreakers: snapshot.tiebreakers,
        match_format_defaults: snapshot.match_format_defaults,
        double_penalty_formula: snapshot.double_penalty_formula,
        ...grammarColumnsFrom(snapshot),
        status: 'draft',
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select('*')
      .single();
    if (error || !data) throw databaseFailed('the write of custom_rulesets', error ?? {});

    await this.writeAuditLog(actorUserId, 'custom_ruleset.rollback', id, {
      restoredVersion: snapshot.version,
      versionId,
    });
    return data as CustomRulesetRow;
  }

  async unpublish(id: string, actorUserId: string): Promise<CustomRulesetRow> {
    const existing = await this.getById(id);
    if (existing.is_system) throw new ForbiddenException('System rulesets cannot be unpublished');
    if (existing.is_default) {
      throw new BadRequestException(
        'Cannot unpublish the default ruleset. Set another ruleset as default first.',
      );
    }
    // A tournament pinning this version resolves it via the parent row (an org
    // row created for immediate use may carry no version snapshot). Dropped to
    // draft it still resolves (ruling 6), but it leaves the pickers while pinned
    // and reads as editable — publish a new version to make changes instead.
    // Mirrors update()'s freeze guard.
    if (await this.isCurrentVersionFrozen(existing)) {
      throw rulesetVersionInUse('unpublished');
    }
    return this.updateStatus(id, 'draft', actorUserId);
  }

  async setDefault(id: string, actorUserId: string): Promise<CustomRulesetRow> {
    const target = await this.getById(id);
    if (target.status !== 'published') {
      throw new BadRequestException('Only published rulesets can be set as the default');
    }

    // Two-step: clear the existing default, set the new one. The DB unique
    // index over (is_default) WHERE is_default=true enforces correctness even
    // if a concurrent writer races.
    const { error: clearError } = await this.supabase.service
      .from('custom_rulesets')
      .update({ is_default: false, updated_at: new Date().toISOString() })
      .eq('is_default', true);
    if (clearError) throw databaseFailed('the write of custom_rulesets', clearError);

    const { data, error } = await this.supabase.service
      .from('custom_rulesets')
      .update({ is_default: true, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('*')
      .single();
    if (error || !data) throw databaseFailed('the write of custom_rulesets', error ?? {});

    await this.writeAuditLog(actorUserId, 'custom_ruleset.set_default', id, { code: target.code });
    return data as CustomRulesetRow;
  }

  // ── Organizer-side authoring (Round 2) ───────────────────────────────────

  /**
   * List scoring rulesets visible to a given organisation:
   *   - system rulesets (TF_v1, etc.) — always visible.
   *   - rulesets owned by this org — drafts, pending, approved.
   *   - other orgs' rulesets that a super-admin approved for public sharing.
   *
   * Authorisation is org-scoped: caller must hold an admin role in the org.
   * No-op for super-admins (they should use `list()` for the unscoped view).
   */
  async listForOrg(orgId: string, _actorUserId: string): Promise<CustomRulesetRowHydrated[]> {
    void _actorUserId; // role check happens at the controller via PlatformRoleGuard or org-role assertion
    const { data, error } = await this.supabase.service
      .from('custom_rulesets')
      .select('*')
      .or(customRulesetOrgVisibilityFilter(orgId))
      // Archived rulesets stay resolvable for tournaments that pin them but must
      // not reappear in the Manage list (delist ≠ delete).
      .neq('status', 'archived')
      .order('is_system', { ascending: false })
      .order('owner_organization_id', { ascending: true })
      .order('name', { ascending: true });
    if (error) throw databaseFailed('the read of custom_rulesets', error);
    // Hydrate system rows with the coded rankingChain + metadata (incl. the
    // score formula) so the org-facing ruleset view can render the read-only
    // "System ruleset details" panel — the org list is the only org-visible
    // source for built-ins (the owner-gated detail endpoint can't return them).
    const rows = ((data ?? []) as CustomRulesetRow[]).map((r) => this.hydrateSystemRow(r));
    // Lineage is computed here rather than on the client because only the server
    // can project a base's EFFECTIVE behaviour; this list is what the Manage
    // table and the edit page both read, so both get the identical lamps.
    const lineage = await describeForkLineage(
      this.supabase,
      this.registry,
      rows as unknown as LineageRow[],
    );
    return rows.map((r) => ({ ...r, lineage: lineage.get(r.id) ?? null }));
  }

  /**
   * The Discover catalog for an org: every scoring ruleset it can *adopt* but
   * does not own — platform built-ins plus other orgs' approved-public rows.
   * The org's own rows are excluded (they live in the Manage tab). Owning-org
   * names are batch-resolved so a shared ruleset is attributed by name, never a
   * raw UUID.
   */
  async listCatalogForOrg(orgId: string): Promise<CatalogScoringRulesetSummary[]> {
    const { data, error } = await this.supabase.service
      .from('custom_rulesets')
      // RULESET_LINEAGE_COLUMNS feeds the computed lamps and also supplies the
      // grammar columns (`targets`, `has_afterblow`) the summary itself exposes
      // — hence no separate mention of them here. Everything else it adds stays
      // internal to the computation and is NOT re-exported on the summary.
      .select(
        'id, code, version, name, description, is_system, base_code, owner_organization_id, public_visibility, ' +
          RULESET_LINEAGE_COLUMNS,
      )
      // Built-ins (any org can adopt) OR another org's approved-public row. The
      // and(...) branch excludes this org's own public rows — those are shown in
      // Manage, not Discover.
      .or(`is_system.eq.true,and(public_visibility.eq.true,owner_organization_id.neq.${orgId})`)
      // An archived shared ruleset leaves the Discover catalog for other orgs too
      // — it can no longer be adopted, only resolved for tournaments already
      // pinned to it (delist ≠ delete).
      .neq('status', 'archived')
      .order('is_system', { ascending: false })
      .order('name', { ascending: true });
    if (error) throw databaseFailed('the read of custom_rulesets', error);
    // `unknown` hop: the select is assembled from RULESET_LINEAGE_COLUMNS, and
    // the typed client can only infer columns from a string literal.
    const rows = (data ?? []) as unknown as CatalogScoringRow[];
    const [names, lineage] = await Promise.all([
      resolveOrganizationNames(
        this.supabase,
        rows.map((r) => r.owner_organization_id),
      ),
      describeForkLineage(this.supabase, this.registry, rows),
    ]);
    return rows.map((r) => ({
      id: r.id,
      code: r.code,
      version: r.version,
      name: r.name,
      description: r.description,
      is_system: r.is_system,
      base_code: r.base_code,
      owner_organization_name: r.owner_organization_id
        ? (names.get(r.owner_organization_id) ?? null)
        : null,
      targets: r.targets,
      has_afterblow: r.has_afterblow,
      lineage: lineage.get(r.id) ?? null,
    }));
  }

  /**
   * Create a scoring ruleset on an organization's behalf. The row is stamped
   * with `owner_organization_id` and is **immediately usable** on that org's
   * tournaments — no review required. The "submit for review" action is a
   * separate step (`submitForReview` below).
   *
   * Born published, it takes the end decision of today; an import keeps the
   * one its file was published with (`importForOrg`).
   */
  async createForOrg(
    orgId: string,
    dto: CreateCustomRulesetDto,
    actorUserId: string,
    decisionEdition: DecisionEdition = TODAYS_EDITION,
  ): Promise<CustomRulesetRow> {
    const config = this.validateConfig({
      scoreFormula: dto.scoreFormula,
      constants: dto.constants,
      tiebreakers: dto.tiebreakers,
    });

    const baseSlug = slugify(dto.name);
    if (!baseSlug)
      throw new BadRequestException('Name must contain at least one alphanumeric character');
    const code = `custom_${baseSlug}-${Date.now().toString(36)}`;

    const doublePenaltyFormula = dto.doublePenaltyFormula
      ? validateDoublePenaltyFormula(dto.doublePenaltyFormula)
      : null;

    // Org rows are born status:'published' (usable immediately), so create IS
    // the publish gate — dry-run before inserting.
    this.assertGrammarNonEmpty(dto.targets);
    this.assertFormulaFinite({ ...config, doublePenaltyFormula });

    const { data, error } = await this.supabase.service
      .from('custom_rulesets')
      .insert({
        code,
        version: storedVersion(dto.version),
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        status: 'published', // org-scoped rulesets are usable immediately
        score_formula: config.scoreFormula,
        constants: config.constants,
        tiebreakers: config.tiebreakers,
        match_format_defaults: createdMatchFormat(dto),
        double_penalty_formula: doublePenaltyFormula,
        decision_edition: decisionEdition,
        is_default: false,
        is_system: false,
        ...grammarColumns(dto),
        owner_organization_id: orgId,
        public_visibility: false,
        created_by_user_id: actorUserId,
      })
      .select('*')
      .single();
    if (error || !data) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(`Ruleset code "${code}" already exists`);
      }
      throw databaseFailed('the write of custom_rulesets', error ?? {});
    }

    await this.writeAuditLog(
      actorUserId,
      'custom_ruleset.create_for_org',
      (data as CustomRulesetRow).id,
      {
        code,
        orgId,
      },
    );
    return data as CustomRulesetRow;
  }

  /**
   * Assert the row exists AND is owned by `orgId`. Used by the org-scoped
   * controller before edit/delete/submit actions.
   */
  async assertOrgOwns(id: string, orgId: string): Promise<CustomRulesetRow> {
    const existing = await this.getById(id);
    if (existing.owner_organization_id !== orgId) {
      throw new ForbiddenException(`Ruleset ${id} does not belong to organisation ${orgId}`);
    }
    return existing;
  }

  /**
   * Mark a row as submitted for super-admin review. Org-admin only;
   * controller checks org ownership before calling this.
   */
  async submitForReview(id: string, actorUserId: string): Promise<CustomRulesetRow> {
    // A broken ruleset must not enter the public-catalog review queue.
    this.dryRunRuleset(await this.getById(id));

    const { data, error } = await this.supabase.service
      .from('custom_rulesets')
      .update({
        submitted_for_review_at: new Date().toISOString(),
        rejected_reason: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select('*')
      .single();
    if (error || !data) throw databaseFailed('the write of custom_rulesets', error ?? {});

    await this.writeAuditLog(actorUserId, 'custom_ruleset.submit_for_review', id, {});
    return data as CustomRulesetRow;
  }

  /**
   * Serialise an org-owned scoring ruleset to a portable, self-contained
   * envelope (see common/ruleset-export.ts). Only the org's OWN formula
   * rulesets export: a coded fork (base_code) reuses a named engine that must
   * already exist on the target, so it carries no portable definition, and
   * system rows are engine code, not authored data.
   */
  async exportForOrg(id: string, orgId: string): Promise<RulesetExportEnvelope> {
    const row = await this.assertOrgOwns(id, orgId);
    if (row.base_code) {
      throw new BadRequestException(
        'A coded fork reuses a built-in engine and cannot be exported. Recreate it with "Customise this format" on the target platform instead.',
      );
    }
    if (row.is_system) {
      throw new BadRequestException('Built-in rulesets cannot be exported.');
    }
    return buildRulesetExport('scoring', {
      name: row.name,
      version: row.version,
      description: row.description,
      scoreFormula: row.score_formula,
      constants: row.constants,
      tiebreakers: row.tiebreakers,
      doublePenaltyFormula: row.double_penalty_formula,
      matchFormatDefaults: row.match_format_defaults,
      targets: row.targets,
      hasAfterblow: row.has_afterblow,
      afterblowMode: row.afterblow_mode,
      afterblowValuation: row.afterblow_valuation,
      afterblowFixedValue: row.afterblow_fixed_value,
      hasPoolDraws: row.has_pool_draws,
      decisionEdition: row.decision_edition,
    });
  }

  /**
   * Create a new org-owned scoring ruleset from a portable envelope. The
   * definition is re-validated and inserted through createForOrg (fresh code,
   * owner = this org, unshared, born published); the file's identity and
   * integrity hash are never trusted — createForOrg re-runs every publish gate.
   */
  async importForOrg(
    orgId: string,
    envelope: RulesetExportEnvelope,
    actorUserId: string,
  ): Promise<CustomRulesetRow> {
    if (envelope.type !== 'scoring') {
      throw new BadRequestException(
        `This file is a ${envelope.type} ruleset, not a scoring ruleset.`,
      );
    }
    const parsed = scoringRulesetExportDefinitionSchema.safeParse(envelope.definition);
    if (!parsed.success) {
      throw new BadRequestException(
        `Invalid scoring ruleset definition: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
      );
    }
    const def = parsed.data;
    const dto = {
      name: def.name,
      version: def.version,
      description: def.description ?? undefined,
      scoreFormula: def.scoreFormula,
      constants: def.constants ?? {},
      tiebreakers: def.tiebreakers ?? [],
      matchFormatDefaults: def.matchFormatDefaults ?? undefined,
      doublePenaltyFormula: (def.doublePenaltyFormula ?? null) as FormulaDoublePenalty | null,
      targets: def.targets ?? undefined,
      hasAfterblow: def.hasAfterblow ?? undefined,
      afterblowMode: def.afterblowMode ?? undefined,
      afterblowValuation: def.afterblowValuation ?? undefined,
      afterblowFixedValue: def.afterblowFixedValue ?? undefined,
      hasPoolDraws: def.hasPoolDraws ?? undefined,
    } as CreateCustomRulesetDto;
    // A file exported before 0228 names no edition: every formula ruleset was decided by 2026-10.
    return this.createForOrg(orgId, dto, actorUserId, def.decisionEdition ?? EDITION_2026_10);
  }

  /**
   * Super-admin approves a submission for platform-wide sharing.
   * Flips `public_visibility=true`, clears the review state.
   */
  async approveForPublic(id: string, actorUserId: string): Promise<CustomRulesetRow> {
    const existing = await this.getById(id);
    if (!existing.submitted_for_review_at) {
      throw new BadRequestException('No pending submission to approve');
    }
    // Re-run the dry-run at the catalog gate: approving shares it platform-wide.
    this.dryRunRuleset(existing);
    const { data, error } = await this.supabase.service
      .from('custom_rulesets')
      .update({
        public_visibility: true,
        submitted_for_review_at: null,
        rejected_reason: null,
        status: 'published',
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select('*')
      .single();
    if (error || !data) throw databaseFailed('the write of custom_rulesets', error ?? {});

    await this.writeAuditLog(actorUserId, 'custom_ruleset.approve_public', id, {});
    return data as CustomRulesetRow;
  }

  /**
   * Super-admin rejects a submission. Captures the reason so the org can
   * see it and fix the issue. The row remains org-private; the org can
   * resubmit after editing.
   */
  async rejectSubmission(
    id: string,
    reason: string,
    actorUserId: string,
  ): Promise<CustomRulesetRow> {
    const existing = await this.getById(id);
    if (!existing.submitted_for_review_at) {
      throw new BadRequestException('No pending submission to reject');
    }
    const trimmed = reason.trim();
    if (!trimmed) throw new BadRequestException('A rejection reason is required');
    const { data, error } = await this.supabase.service
      .from('custom_rulesets')
      .update({
        submitted_for_review_at: null,
        rejected_reason: trimmed,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select('*')
      .single();
    if (error || !data) throw databaseFailed('the write of custom_rulesets', error ?? {});

    await this.writeAuditLog(actorUserId, 'custom_ruleset.reject_submission', id, {
      reason: trimmed,
    });
    return data as CustomRulesetRow;
  }

  /**
   * Delete an org-owned ruleset. The caller (controller) verified ownership
   * via assertOrgOwns first. System rows are protected by their own guard
   * in `remove()`; org-owned rows are freely deletable by their org admin.
   */
  async deleteForOrg(id: string, actorUserId: string): Promise<{ archived: boolean }> {
    const existing = await this.getById(id);
    // Delist ≠ delete: preserve resolution for any tournament pinning this
    // ruleset, or bout carrying it, by soft-archiving instead (see remove()).
    if (await this.isReferencedByAnyTournamentOrBout(existing.code)) {
      await this.updateStatus(id, 'archived', actorUserId);
      return { archived: true };
    }
    const { error } = await this.supabase.service.from('custom_rulesets').delete().eq('id', id);
    if (error) throw databaseFailed('the write of custom_rulesets', error);
    await this.writeAuditLog(actorUserId, 'custom_ruleset.delete_for_org', id, {});
    return { archived: false };
  }

  private async updateStatus(
    id: string,
    status: 'draft' | 'published' | 'archived',
    actorUserId: string,
  ): Promise<CustomRulesetRow> {
    const { data, error } = await this.supabase.service
      .from('custom_rulesets')
      .update({ status, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('*')
      .single();
    if (error || !data) throw databaseFailed('the write of custom_rulesets', error ?? {});

    await this.writeAuditLog(actorUserId, `custom_ruleset.status.${status}`, id, {});
    return data as CustomRulesetRow;
  }

  private validateConfig(raw: {
    scoreFormula: unknown;
    constants: unknown;
    tiebreakers: unknown;
  }): FormulaConfig {
    let scoreFormula;
    try {
      scoreFormula = FormulaNodeSchema.parse(raw.scoreFormula);
    } catch (err) {
      throw new BadRequestException(`Invalid score formula: ${this.formatZodError(err)}`);
    }

    let constants;
    try {
      constants = FormulaConstantsSchema.parse({
        ...DEFAULT_FORMULA_CONSTANTS,
        ...(raw.constants ?? {}),
      });
    } catch (err) {
      throw new BadRequestException(`Invalid constants: ${this.formatZodError(err)}`);
    }

    const rawTb = Array.isArray(raw.tiebreakers) ? raw.tiebreakers : [];
    if (rawTb.length > MAX_TIEBREAKERS) {
      throw new BadRequestException(`At most ${MAX_TIEBREAKERS} tiebreakers allowed`);
    }
    let tiebreakers: Tiebreaker[];
    try {
      tiebreakers = rawTb.map((tb) => TiebreakerSchema.parse(tb));
    } catch (err) {
      throw new BadRequestException(`Invalid tiebreakers: ${this.formatZodError(err)}`);
    }

    return FormulaConfigSchema.parse({ scoreFormula, constants, tiebreakers });
  }

  /** A ruleset with no scoring targets can't produce a scoring pad — reject it
   *  rather than silently falling back to the federal 2-target default. */
  private assertGrammarNonEmpty(
    targets: Array<{ name: string; value: number }> | null | undefined,
  ): void {
    if (!Array.isArray(targets) || targets.length === 0) {
      throw new BadRequestException(
        'This ruleset has no scoring targets, so it cannot produce a scoring pad. Add at least one target before publishing.',
      );
    }
  }

  /** Dry-run the score formula over sample fighters; reject if it can score to a
   *  non-finite value (overflow the Zod .finite() shape-check can't see). */
  private assertFormulaFinite(config: FormulaConfig): void {
    if (previewFormulaScoring(config).hasNonFinite) {
      throw new BadRequestException(
        'The scoring formula can produce a non-finite score (e.g. overflow from a very large constant). Adjust the formula or its constants.',
      );
    }
  }

  /**
   * Publish-time dry-run of a stored ruleset row: reject anything that can't
   * produce valid standings. Empty grammar and (for a formula ruleset) a
   * non-finite score are rejected; a coded fork reuses its base's tested engine
   * so we only confirm the base still resolves (and skip the formula dry-run —
   * its score_formula is empty by construction). System rows are engine code,
   * not authored here, so they pass through.
   */
  private dryRunRuleset(row: CustomRulesetRow): void {
    if (row.is_system) return;
    this.assertGrammarNonEmpty(row.targets);

    const baseCode = row.base_code;
    if (baseCode) {
      const raw = row as unknown as Record<string, unknown>;
      const baseVersion = (raw['base_version'] as string | null) ?? '1.0.0';
      if (!isSystemRuleset(this.registry, baseCode, baseVersion)) {
        throw new BadRequestException(
          `This format is based on "${baseCode}", which is no longer available.`,
        );
      }
      return;
    }

    const config = this.validateConfig({
      scoreFormula: row.score_formula,
      constants: row.constants,
      tiebreakers: row.tiebreakers,
    });
    if (row.double_penalty_formula != null) {
      config.doublePenaltyFormula = row.double_penalty_formula;
    }
    this.assertFormulaFinite(config);
  }

  /**
   * Stateless validate + preview for the authoring form (formula rulesets): the
   * same checks the publish gates enforce, but REPORTED rather than thrown, plus
   * the sample scores for a live preview. Keeps the evaluator server-side.
   */
  validateAndPreview(input: {
    scoreFormula?: unknown;
    constants?: unknown;
    tiebreakers?: unknown;
    doublePenaltyFormula?: unknown;
    targets?: Array<{ name: string; value: number }> | null;
  }): RulesetValidationResult {
    const errors: RulesetProblem[] = [];
    const targets = input.targets ?? [];
    if (targets.length === 0) {
      errors.push('no_targets');
    } else if (!AuthoredTargetsSchema.safeParse(targets).success) {
      // Mirror the strict bound the create/update DTOs enforce, so the preview
      // never green-lights a target (blank name, out-of-range value) that Save
      // would then 400 on.
      errors.push('bad_target');
    }
    let preview: FormulaScoringPreview | null = null;
    try {
      const config = this.validateConfig({
        scoreFormula: input.scoreFormula,
        constants: input.constants,
        tiebreakers: input.tiebreakers,
      });
      if (input.doublePenaltyFormula != null) {
        config.doublePenaltyFormula = validateDoublePenaltyFormula(input.doublePenaltyFormula);
      }
      preview = previewFormulaScoring(config);
      if (preview.hasNonFinite) {
        errors.push('not_finite');
      }
    } catch {
      errors.push('bad_formula');
    }
    return { ok: errors.length === 0, errors, preview };
  }

  private formatZodError(err: unknown): string {
    const issues = (err as { issues?: Array<{ path: Array<string | number>; message: string }> })
      .issues;
    if (Array.isArray(issues)) {
      return issues
        .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
        .join('; ');
    }
    return String(err);
  }

  private async writeAuditLog(
    actorUserId: string,
    action: string,
    entityId: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const { error } = await insertAuditLog(this.supabase.service, {
      actorUserId,
      action,
      entityType: 'custom_ruleset',
      entityId,
      payload,
    });
    if (error) {
      this.logger.warn(`Could not write audit log for ${action} on custom_ruleset:${entityId}`);
    }
  }
}
