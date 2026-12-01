import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LeaguesService } from '../leagues/leagues.service';
import { MailService } from '../mail/mail.service';
import { mailedLink, signInDoor } from '../mail/mailed-link';
import { RESERVED_SLUGS } from '../organizations/dto/signup.dto';
import { classifyGoTrueFailure } from '../supabase/gotrue-failure';
import { SupabaseService } from '../supabase/supabase.service';
import { insertAuditLog, maskEmail } from '../../common/audit-log';
import {
  authServerReason,
  databaseReason,
  logReason,
  OwnWordsError,
} from '../../common/log-reason';
import { databaseFailed } from '../../common/database-failed';
import { UserDirectoryService } from '../user-directory/user-directory.service';
import { deleteInstructorPhotosOf } from '../workshops/workshop-instructor-photo';
import type {
  CreateOrganizationDto,
  ListOrgsQueryDto,
  ReassignOwnerDto,
} from './dto/admin-organizations.dto';
import { generateTemporaryPassword } from '../../common/temp-password';

const PROTECTED_ORG_SLUG = 'myclash-hq';

/**
 * A failure that is already answered: a refusal we named (any `HttpException`), or a fault in our
 * own words (`databaseFailed`'s `OwnWordsError`, a 500). The catch-alls below pass it on as it is,
 * so a fault never turns back into a 400 "Failed to …" (plan call 10).
 */
function answeredAlready(err: unknown): boolean {
  return err instanceof HttpException || err instanceof OwnWordsError;
}

/**
 * One step of an owner assignment's undo (ruling 1169). `newOwner` marks the new owner's own
 * write; `run` answers whether the membership is back as it was.
 */
interface OwnerUndo {
  newOwner: boolean;
  run: () => Promise<boolean>;
}

/**
 * A GoTrue answer that judges the request: a 4xx such as a 404 (no such account) or a 422 (an
 * address it refuses), which keeps its 4xx. A 429 or a 408 is GoTrue declining to answer, a 5xx or
 * no answer at all (status 0) its own trouble: those are faults, a 500 in our words.
 */
function goTrueRefused(status: number): boolean {
  return status >= 400 && status < 500 && classifyGoTrueFailure(status) === 'invalid';
}

interface AuthUserDisplay {
  email?: string;
  displayName?: string;
  username: string;
}

/** Shape returned for each org in the list view. */
export interface OrgListItem {
  id: string;
  name: string;
  slug: string;
  status: 'active' | 'suspended';
  owner_email: string | null;
  owner_name: string | null;
  owner_username: string | null;
  member_count: number;
  event_count: number;
  created_at: string;
  last_activity: string | null;
  is_protected: boolean;
}

/** Shape returned for the org detail view. */
export interface OrgDetail extends OrgListItem {
  members: Array<{
    user_id: string;
    email: string;
    display_name: string | null;
    username: string;
    role: string;
    joined_at: string;
  }>;
  recent_audit_log: Array<{
    id: string;
    actor_user_id: string;
    /** Resolved actor display name / email so the operator never reads a raw UUID. */
    actorName: string | null;
    actorEmail: string | null;
    action: string;
    entity_type: string;
    entity_id: string;
    created_at: string;
  }>;
}

export interface CreateOrganizationResult {
  organization: {
    id: string;
    name: string;
    slug: string;
    status: 'active' | 'suspended';
  };
  /** Owner details. Null when the org was created without an owner. */
  owner: {
    userId: string;
    email: string;
    created: boolean;
    temporaryPassword?: string;
  } | null;
  /** Membership info. Null when no owner was assigned at creation. */
  membership: {
    role: 'owner';
  } | null;
  magicLinkSent: boolean;
}

export interface AssignOwnerResult {
  ownerUserId: string;
  ownerCreated: boolean;
  magicLinkSent: boolean;
  /** 'org.owner_assigned' when there was no prior owner; 'org.owner_reassigned' otherwise. */
  action: 'org.owner_assigned' | 'org.owner_reassigned';
}

/**
 * Internal shape returned by `bootstrapOwnerAccount` — resolves an owner
 * identity from either an existing userId or an email (creating an auth
 * user when needed). Used by both org creation and assign-owner.
 */
interface BootstrappedOwner {
  userId: string;
  email: string;
  displayName: string;
  created: boolean;
  temporaryPassword?: string;
}

@Injectable()
export class AdminOrganizationsService {
  private readonly logger = new Logger(AdminOrganizationsService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly userDirectory: UserDirectoryService,
    private readonly leagues: LeaguesService,
    private readonly mail?: MailService,
    private readonly config?: ConfigService,
  ) {}

  // ── List ────────────────────────────────────────────────────────────────

  async createOrganizationWithOwner(
    dto: CreateOrganizationDto,
    actorUserId: string,
  ): Promise<CreateOrganizationResult> {
    const slug = dto.slug.trim().toLowerCase();
    const hasUserId = !!dto.ownerUserId;
    const hasEmail = !!dto.ownerEmail;
    if (hasUserId && hasEmail) {
      throw new BadRequestException(
        'Provide at most one of ownerUserId or ownerEmail (or omit both to create an org without an owner)',
      );
    }
    const hasOwnerInput = hasUserId || hasEmail;

    await this.ensureSlugAvailable(slug);

    let owner: BootstrappedOwner | null = null;
    let createdOrgId: string | undefined;

    if (hasOwnerInput) {
      owner = await this.bootstrapOwnerAccount(dto);
    }

    try {
      const { data: org, error: orgError } = await this.supabase.service
        .from('organizations')
        .insert({
          name: dto.name.trim(),
          slug,
          status: 'active',
          created_by_user_id: owner?.userId ?? actorUserId,
        })
        .select('id, name, slug, status')
        .single();

      // The slug is the table's only unique column: a 23505 is the slug taken since the check.
      if (orgError?.code === '23505') {
        throw new ConflictException(`The slug "${slug}" is already taken`);
      }
      if (orgError || !org) throw databaseFailed('the write of organizations', orgError ?? {});

      const organization = org as CreateOrganizationResult['organization'];
      createdOrgId = organization.id;

      if (owner) {
        const { error: memberError } = await this.supabase.service
          .from('organization_members')
          .insert({
            organization_id: organization.id,
            user_id: owner.userId,
            role: 'owner',
          });

        if (memberError) throw databaseFailed('the write of organization_members', memberError);
      }

      await this.writeAuditLog(
        actorUserId,
        owner ? 'org.create_with_owner' : 'org.create_without_owner',
        'organization',
        organization.id,
        {
          slug,
          owner_user_id: owner?.userId ?? null,
          owner_created: owner?.created ?? false,
        },
      );

      let magicLinkSent = false;
      if (owner) {
        magicLinkSent = await this.trySendOwnerMagicLink(
          owner.email,
          owner.displayName,
          organization.slug,
        );

        if (owner.created && owner.temporaryPassword) {
          await this.trySendOwnerWelcomePassword(
            owner.email,
            owner.displayName,
            organization.name,
            organization.slug,
            owner.temporaryPassword,
          );
        }
      }

      return {
        organization,
        owner: owner
          ? {
              userId: owner.userId,
              email: owner.email,
              created: owner.created,
              ...(owner.created && owner.temporaryPassword
                ? { temporaryPassword: owner.temporaryPassword }
                : {}),
            }
          : null,
        membership: owner ? { role: 'owner' } : null,
        magicLinkSent,
      };
    } catch (err) {
      await this.cleanUpAfter(
        `organization ${slug} not cleaned up`,
        createdOrgId,
        owner?.created ? owner.userId : undefined,
      );
      // A failure is never a 400 "Failed to create": the writes' own through databaseFailed (a
      // fault a 500, a refusal the 400 database_refused), any other in our words, logged by its
      // kind only.
      if (answeredAlready(err)) throw err;
      this.logger.error(`organization ${slug} not created: ${logReason(err)}`);
      throw new OwnWordsError('the creation of an organization failed');
    }
  }

  async listOrganizations(query: ListOrgsQueryDto): Promise<OrgListItem[]> {
    try {
      let q = this.supabase.service.from('organizations').select(`
          id, name, slug, status, created_at,
          organization_members!inner(user_id, role),
          events(id)
        `);

      if (query.status) q = q.eq('status', query.status) as typeof q;
      if (query.q) q = q.ilike('name', `%${query.q}%`) as typeof q;
      if (query.excludePlatform) q = q.eq('is_platform', false) as typeof q;

      const { data, error } = await q;
      if (error) throw databaseFailed('the read of organizations', error);

      const rows = (data ?? []) as Array<Record<string, unknown>>;
      const userIds = new Set<string>();
      for (const org of rows) {
        const members =
          (org['organization_members'] as Array<{ user_id: string; role: string }>) ?? [];
        for (const member of members) userIds.add(member.user_id);
      }
      const usersById = await this.getAuthUserDisplayMap(userIds);

      // Flatten into OrgListItem shape
      return rows.map((org) => {
        const members =
          (org['organization_members'] as Array<{ user_id: string; role: string }>) ?? [];
        const ownerMember = members.find((m) => m.role === 'owner');
        const ownerUser = ownerMember ? usersById.get(ownerMember.user_id) : null;
        return {
          id: org['id'] as string,
          name: org['name'] as string,
          slug: org['slug'] as string,
          status: org['status'] as 'active' | 'suspended',
          owner_email: ownerUser?.email ?? (ownerMember ? `user:${ownerMember.user_id}` : null),
          owner_name: ownerUser?.displayName ?? null,
          owner_username:
            ownerUser?.username ?? (ownerMember ? `user:${ownerMember.user_id}` : null),
          member_count: members.length,
          event_count: ((org['events'] as unknown[]) ?? []).length,
          created_at: org['created_at'] as string,
          last_activity: null,
          is_protected: org['slug'] === PROTECTED_ORG_SLUG,
        };
      });
    } catch (err) {
      // A failure is a 500, never an empty list: the read's own through databaseFailed, any
      // other in our words, logged by its kind only.
      if (answeredAlready(err)) throw err;
      this.logger.error(`organizations not listed: ${logReason(err)}`);
      throw new OwnWordsError('the list of organizations failed');
    }
  }

  // ── Detail ───────────────────────────────────────────────────────────────

  async getOrganization(id: string): Promise<OrgDetail> {
    try {
      const { data: org, error } = await this.supabase.service
        .from('organizations')
        .select(
          `
          id, name, slug, status, created_at,
          organization_members(user_id, role, created_at),
          events(id)
        `,
        )
        .eq('id', id)
        .maybeSingle();

      if (error) throw databaseFailed('the read of organizations', error);
      if (!org) throw new NotFoundException(`Organization ${id} not found`);

      const members =
        ((org as Record<string, unknown>)['organization_members'] as Array<{
          user_id: string;
          role: string;
          created_at: string;
        }>) ?? [];
      const usersById = await this.getAuthUserDisplayMap(
        new Set(members.map((member) => member.user_id)),
      );
      const ownerMember = members.find((member) => member.role === 'owner');
      const ownerUser = ownerMember ? usersById.get(ownerMember.user_id) : null;

      // Recent audit log entries. A failed read is a fault, never "no recent activity".
      const { data: logs, error: logsError } = await this.supabase.service
        .from('audit_log')
        .select('id, actor_user_id, action, entity_type, entity_id, created_at')
        .eq('entity_type', 'organization')
        .eq('entity_id', id)
        .order('created_at', { ascending: false })
        .limit(20);
      if (logsError) throw databaseFailed('the read of audit_log', logsError);
      const rawLogs = (logs ?? []) as Array<
        Omit<OrgDetail['recent_audit_log'][number], 'actorName' | 'actorEmail'>
      >;
      const actorMap = await this.userDirectory.resolveUsers(
        rawLogs.map((l) => l.actor_user_id).filter((x): x is string => Boolean(x)),
      );
      const auditLog: OrgDetail['recent_audit_log'] = rawLogs.map((l) => {
        const actor = l.actor_user_id ? actorMap.get(l.actor_user_id) : null;
        return { ...l, actorName: actor?.name ?? null, actorEmail: actor?.email ?? null };
      });

      const o = org as Record<string, unknown>;
      return {
        id: o['id'] as string,
        name: o['name'] as string,
        slug: o['slug'] as string,
        status: o['status'] as 'active' | 'suspended',
        owner_email: ownerUser?.email ?? (ownerMember ? `user:${ownerMember.user_id}` : null),
        owner_name: ownerUser?.displayName ?? null,
        owner_username: ownerUser?.username ?? (ownerMember ? `user:${ownerMember.user_id}` : null),
        member_count: members.length,
        event_count: ((o['events'] as unknown[]) ?? []).length,
        created_at: o['created_at'] as string,
        last_activity: null,
        is_protected: o['slug'] === PROTECTED_ORG_SLUG,
        members: members.map((m) => ({
          user_id: m.user_id,
          email: usersById.get(m.user_id)?.email ?? `user:${m.user_id}`,
          display_name: usersById.get(m.user_id)?.displayName ?? null,
          username: usersById.get(m.user_id)?.username ?? `user:${m.user_id}`,
          role: m.role,
          joined_at: m.created_at,
        })),
        recent_audit_log: auditLog,
      };
    } catch (err) {
      // A missing organisation is the 404 above. A failure is a 500, never "not found": the
      // read's own through databaseFailed, any other in our words, logged by its kind only.
      if (answeredAlready(err)) throw err;
      this.logger.error(`organization ${id} not read: ${logReason(err)}`);
      throw new OwnWordsError('the detail of an organization failed');
    }
  }

  // ── Update basics ────────────────────────────────────────────────────────

  async updateOrganization(
    id: string,
    dto: { name?: string; slug?: string },
    actorUserId: string,
  ): Promise<{ id: string; name: string; slug: string }> {
    const patch: { name?: string; slug?: string } = {};
    if (dto.name !== undefined) patch.name = dto.name.trim();
    if (dto.slug !== undefined) {
      const slug = dto.slug.trim().toLowerCase();
      const { data: existing, error: slugError } = await this.supabase.service
        .from('organizations')
        .select('id')
        .eq('slug', slug)
        .neq('id', id)
        .maybeSingle();
      if (slugError) throw databaseFailed('the read of organizations', slugError);
      if (existing) throw new BadRequestException(`Slug "${slug}" is already in use`);
      patch.slug = slug;
    }
    if (Object.keys(patch).length === 0) {
      const { data, error } = await this.supabase.service
        .from('organizations')
        .select('id, name, slug')
        .eq('id', id)
        .maybeSingle();
      if (error) throw databaseFailed('the read of organizations', error);
      if (!data) throw new NotFoundException(`Organization ${id} not found`);
      return data as { id: string; name: string; slug: string };
    }
    const { data, error } = await this.supabase.service
      .from('organizations')
      .update(patch)
      .eq('id', id)
      .select('id, name, slug')
      .single();
    // The slug is the table's only unique column: a 23505 is the slug taken since the check.
    if (error?.code === '23505' && patch.slug) {
      throw new BadRequestException(`Slug "${patch.slug}" is already in use`);
    }
    if (error || !data) throw databaseFailed('the write of organizations', error ?? {});
    await this.writeAuditLog(actorUserId, 'org.update', 'organization', id, patch);
    return data as { id: string; name: string; slug: string };
  }

  // ── Suspend ──────────────────────────────────────────────────────────────

  async suspendOrganization(id: string, actorUserId: string): Promise<void> {
    await this.ensureOrganizationCanBeSuspended(id);
    await this.updateStatus(id, 'suspended', actorUserId, 'org.suspend');
  }

  // ── Reactivate ───────────────────────────────────────────────────────────

  async reactivateOrganization(id: string, actorUserId: string): Promise<void> {
    await this.updateStatus(id, 'active', actorUserId, 'org.reactivate');
  }

  async approveOrganization(id: string, actorUserId: string): Promise<void> {
    await this.updateStatus(id, 'active', actorUserId, 'org.approve');
  }

  // ── Delete (hard) ────────────────────────────────────────────────────────

  async deleteOrganization(id: string, actorUserId: string): Promise<void> {
    try {
      await this.ensureOrganizationCanBeDeleted(id);

      // Read before the delete: the cascade takes the club's Events and the League results that
      // name the Leagues they fed (ruling 233).
      const leagueIds = await this.leagues.leaguesHoldingResultsOf('organization', id);
      // The cascade takes the Workshops' instructor lines too; their photos go first.
      await deleteInstructorPhotosOf(this.supabase.service, { organizationId: id });

      // Log before deletion
      await this.writeAuditLog(actorUserId, 'org.delete', 'organization', id, { hard: true });

      const { error } = await this.supabase.service.from('organizations').delete().eq('id', id);

      if (error) throw databaseFailed('the write of organizations', error);
      this.logger.log(`Organization ${id} hard-deleted by ${actorUserId}`);
      await this.leagues.rerankAfterDelete(leagueIds, `organization ${id}`);
    } catch (err) {
      // A failure is never a 400 "Failed to delete": the database's own through databaseFailed,
      // any other in our words, logged by its kind only.
      if (answeredAlready(err)) throw err;
      this.logger.error(`organization ${id} not deleted: ${logReason(err)}`);
      throw new OwnWordsError('the delete of an organization failed');
    }
  }

  // ── Reassign / assign ownership ──────────────────────────────────────────

  /**
   * Assigns an owner to an org. Handles three cases uniformly:
   *   - Org has no current owner → first-time assignment.
   *   - Org has a current owner, new owner is an existing member → promote.
   *   - Org has a current owner, new owner is a brand-new user → create
   *     account then promote.
   *
   * The DTO accepts `ownerUserId` (existing user), `ownerEmail` +
   * `ownerDisplayName` (new account), or `newOwnerUserId` (deprecated
   * alias for `ownerUserId`).
   */
  async reassignOwner(
    orgId: string,
    dto: ReassignOwnerDto,
    actorUserId: string,
  ): Promise<AssignOwnerResult> {
    // Accept deprecated alias for backwards compat with older clients.
    const resolved: { ownerUserId?: string; ownerEmail?: string; ownerDisplayName?: string } = {
      ownerUserId: dto.ownerUserId ?? dto.newOwnerUserId,
      ownerEmail: dto.ownerEmail,
      ownerDisplayName: dto.ownerDisplayName,
    };

    if (!resolved.ownerUserId && !resolved.ownerEmail) {
      throw new BadRequestException('Provide ownerUserId or ownerEmail');
    }
    if (resolved.ownerUserId && resolved.ownerEmail) {
      throw new BadRequestException('Provide at most one of ownerUserId or ownerEmail');
    }

    // What a failure puts back, newest last, and the account this call made (removed too).
    const undo: OwnerUndo[] = [];
    let createdUserId: string | undefined;
    try {
      // Verify the org exists, and read the name and slug the owner's emails carry. One read,
      // before any write: a failure after the ownership changed would answer a 500 for a change
      // that was saved.
      const { data: org, error: orgError } = await this.supabase.service
        .from('organizations')
        .select('id, name, slug')
        .eq('id', orgId)
        .maybeSingle();
      if (orgError) throw databaseFailed('the read of organizations', orgError);
      if (!org) {
        throw new NotFoundException(`Organization ${orgId} not found`);
      }
      const { name: orgName, slug: orgSlug } = org as { name: string; slug: string };

      const owner = await this.bootstrapOwnerAccount(resolved);
      if (owner.created) createdUserId = owner.userId;

      // Find current owner(s) — may be zero.
      const { data: currentOwners, error: ownersError } = await this.supabase.service
        .from('organization_members')
        .select('user_id')
        .eq('organization_id', orgId)
        .eq('role', 'owner');
      if (ownersError) throw databaseFailed('the read of organization_members', ownersError);
      const hadPriorOwner = (currentOwners ?? []).length > 0;

      // The new owner first, then the old ones step down (ruling 1169): a failure between the two
      // never leaves the organisation with no owner, and the catch puts back what was written.
      await this.writeNewOwner(orgId, owner.userId, undo);
      for (const cur of currentOwners ?? []) {
        const curUserId = (cur as { user_id: string }).user_id;
        if (curUserId === owner.userId) continue;
        // Its undo before it: a step-down that landed and lost its answer reads as failed, and
        // with no undo the catch removed the new owner, the last one left.
        undo.push({ newOwner: false, run: () => this.putMemberBack(orgId, curUserId, 'owner') });
        const { error: demoteError } = await this.setMemberRole(orgId, curUserId, {
          role: 'admin',
        });
        if (demoteError) throw databaseFailed('the write of organization_members', demoteError);
      }

      const action: AssignOwnerResult['action'] = hadPriorOwner
        ? 'org.owner_reassigned'
        : 'org.owner_assigned';

      await this.writeAuditLog(actorUserId, action, 'organization', orgId, {
        new_owner_user_id: owner.userId,
        owner_created: owner.created,
      });

      // Send a magic link so the new owner can sign in. If the account
      // was just created, also send the welcome-password email.
      const magicLinkSent = await this.trySendOwnerMagicLink(
        owner.email,
        owner.displayName,
        orgSlug,
      );
      if (owner.created && owner.temporaryPassword) {
        await this.trySendOwnerWelcomePassword(
          owner.email,
          owner.displayName,
          orgName,
          orgSlug,
          owner.temporaryPassword,
        );
      }

      this.logger.log(
        `Org ${orgId} ${hadPriorOwner ? 'reassigned' : 'assigned'} owner ${owner.userId} by ${actorUserId}`,
      );

      return {
        ownerUserId: owner.userId,
        ownerCreated: owner.created,
        magicLinkSent,
        action,
      };
    } catch (err) {
      // Put back what was written, newest first, then remove an account this call made. Each
      // undo logs its own failure in our words and never replaces the first failure. Once an old
      // owner could not be put back, the new owner is kept: two owners after a double failure,
      // never none.
      let ownerNotBack = false;
      let newOwnerKept = false;
      for (const step of undo.reverse()) {
        if (step.newOwner && ownerNotBack) {
          this.logger.error(`organization ${orgId} new owner kept: an old owner is not back`);
          newOwnerKept = true;
          continue;
        }
        let back = false;
        try {
          back = await step.run();
        } catch (undoErr) {
          this.logger.error(`organization ${orgId} owner change not undone: ${logReason(undoErr)}`);
        }
        if (!step.newOwner && !back) ownerNotBack = true;
      }
      // A kept new owner keeps the account it signs in with, even one this call made.
      await this.cleanUpAfter(
        `organization ${orgId} owner not cleaned up`,
        undefined,
        newOwnerKept ? undefined : createdUserId,
      );
      // A failure is never a 400 "Failed to assign": the database's own through databaseFailed,
      // any other in our words, logged by its kind only.
      if (answeredAlready(err)) throw err;
      this.logger.error(`organization ${orgId} owner not assigned: ${logReason(err)}`);
      throw new OwnWordsError('the owner assignment of an organization failed');
    }
  }

  /**
   * Makes `userId` the organisation's owner: promotes a member, or adds one. Pushes the undo of
   * what it wrote (the old role back, or the new membership removed) for the caller's catch.
   */
  private async writeNewOwner(orgId: string, userId: string, undo: OwnerUndo[]): Promise<void> {
    const { data: member, error: memberError } = await this.supabase.service
      .from('organization_members')
      .select('user_id, role')
      .eq('organization_id', orgId)
      .eq('user_id', userId)
      .maybeSingle();
    if (memberError) throw databaseFailed('the read of organization_members', memberError);
    const role = (member as { role: string } | null)?.role;
    if (role === 'owner') return;
    if (role !== undefined) {
      const { error } = await this.setMemberRole(orgId, userId, { role: 'owner' });
      if (error) throw databaseFailed('the write of organization_members', error);
      undo.push({ newOwner: true, run: () => this.putMemberBack(orgId, userId, role) });
      return;
    }
    const { error } = await this.supabase.service
      .from('organization_members')
      .insert({ organization_id: orgId, user_id: userId, role: 'owner' });
    if (error) throw databaseFailed('the write of organization_members', error);
    undo.push({ newOwner: true, run: () => this.putMemberBack(orgId, userId, null) });
  }

  /** Sets the role of one membership. */
  private setMemberRole(orgId: string, userId: string, change: { role: string }) {
    return this.supabase.service
      .from('organization_members')
      .update(change)
      .eq('organization_id', orgId)
      .eq('user_id', userId);
  }

  /**
   * One membership back as it was (`null`: removed). Answers whether it is back; a failure is
   * logged, never thrown. A role is back only when the update CONFIRMS a row: PostgREST answers an
   * update that matched nothing with no error, and counting that as "back" could undo the new
   * owner too and leave none. A removal that finds no row is fine: the row is already gone.
   */
  private async putMemberBack(
    orgId: string,
    userId: string,
    role: string | null,
  ): Promise<boolean> {
    const notBack = (reason: string) => {
      this.logger.error(`organization ${orgId} membership of ${userId} not put back: ${reason}`);
      return false;
    };
    if (role === null) {
      const { error } = await this.supabase.service
        .from('organization_members')
        .delete()
        .eq('organization_id', orgId)
        .eq('user_id', userId);
      return error ? notBack(databaseReason(error)) : true;
    }
    const { data, error } = await this.setMemberRole(orgId, userId, { role }).select('user_id');
    if (error) return notBack(databaseReason(error));
    return (data ?? []).length > 0 ? true : notBack('no membership matched');
  }

  /**
   * The clean-up of a failed change, guarded: a throw in it is logged, never the answer, and a
   * throw in the organisation's removal still lets the account's removal run.
   */
  private async cleanUpAfter(context: string, orgId?: string, newUserId?: string): Promise<void> {
    const steps = [
      () => this.cleanupFailedCreate(orgId, undefined),
      () => this.cleanupFailedCreate(undefined, newUserId),
    ];
    for (const step of steps) {
      try {
        await step();
      } catch (err) {
        this.logger.error(`${context}: ${logReason(err)}`);
      }
    }
  }

  /**
   * Resolves the owner identity from either an existing userId or an
   * email (creating an auth user when needed). Returns a normalized
   * {@link BootstrappedOwner} for the caller to persist as a member.
   *
   * Caller is expected to gate "neither input present" — this helper
   * throws if both are missing, but the error message assumes the caller
   * already validated DTO shape.
   */
  private async bootstrapOwnerAccount(input: {
    ownerUserId?: string;
    ownerEmail?: string;
    ownerDisplayName?: string;
  }): Promise<BootstrappedOwner> {
    if (input.ownerUserId) {
      const response = await this.supabase.getAuthAdminUser(input.ownerUserId);
      if (!response.ok && !goTrueRefused(response.status)) {
        this.logger.error(`account not read: ${this.formatGoTrueDetail(response)}`);
        throw new OwnWordsError('the read of an account failed');
      }
      if (!response.ok || !response.data?.id) {
        throw new BadRequestException(`User ${input.ownerUserId} not found`);
      }
      const email = (response.data.email ?? '').toLowerCase();
      const metaName = response.data.user_metadata?.['display_name'];
      const displayName = typeof metaName === 'string' && metaName.trim() ? metaName.trim() : email;
      return { userId: response.data.id, email, displayName, created: false };
    }

    if (!input.ownerEmail) {
      throw new BadRequestException('Provide ownerUserId or ownerEmail');
    }

    const ownerEmail = input.ownerEmail.trim().toLowerCase();
    const ownerDisplayName = input.ownerDisplayName?.trim() || ownerEmail;

    const existing = await this.findAuthUserByEmail(ownerEmail);
    if (existing) {
      return {
        userId: existing.id,
        email: existing.email ?? ownerEmail,
        displayName: ownerDisplayName,
        created: false,
      };
    }

    const temporaryPassword = generateTemporaryPassword();
    const response = await this.supabase.createAuthAdminUser({
      email: ownerEmail,
      password: temporaryPassword,
      email_confirm: true,
      user_metadata: { display_name: ownerDisplayName },
    });

    if (!response.ok || !response.data) {
      // Race: someone else may have created the account between our
      // lookup and our create.
      if (this.isAlreadyExistsResponse(response.detail)) {
        const raceWinner = await this.findAuthUserByEmail(ownerEmail);
        if (raceWinner) {
          return {
            userId: raceWinner.id,
            email: raceWinner.email ?? ownerEmail,
            displayName: ownerDisplayName,
            created: false,
          };
        }
      }
      this.logger.error(
        `Failed to create organizer account for ${maskEmail(ownerEmail)}: ${this.formatGoTrueDetail(response)}`,
      );
      // GoTrue refusing the address is the request's; GoTrue down or throttled is our fault.
      if (!goTrueRefused(response.status)) {
        throw new OwnWordsError('the creation of an account failed');
      }
      throw new BadRequestException('Failed to create organizer account');
    }

    return {
      userId: response.data.id,
      email: response.data.email ?? ownerEmail,
      displayName: ownerDisplayName,
      created: true,
      temporaryPassword,
    };
  }

  // ── Private helpers ──────────────────────────────────────────────────────

  private async updateStatus(
    id: string,
    status: 'active' | 'suspended',
    actorUserId: string,
    action: string,
  ): Promise<void> {
    try {
      const { error } = await this.supabase.service
        .from('organizations')
        .update({ status })
        .eq('id', id);

      if (error) throw databaseFailed('the write of organizations', error);

      await this.writeAuditLog(actorUserId, action, 'organization', id, { status });
      this.logger.log(`Organization ${id} status → ${status} by ${actorUserId}`);
    } catch (err) {
      // A failure is never a 400 "Failed to …": the database's own through databaseFailed, any
      // other in our words, logged by its kind only.
      if (answeredAlready(err)) throw err;
      this.logger.error(`organization ${id} status not changed: ${logReason(err)}`);
      throw new OwnWordsError('the status change of an organization failed');
    }
  }

  private async writeAuditLog(
    actorUserId: string,
    action: string,
    entityType: string,
    entityId: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const { error } = await insertAuditLog(this.supabase.service, {
      actorUserId,
      action,
      entityType,
      entityId,
      payload,
    });
    // Best-effort, as `insertAuditLog` leaves it to each caller: a missing audit row must never
    // fail the change it describes. Logged by its code in words, never the database's text.
    if (error) {
      this.logger.warn(
        `Could not write audit log for ${action} on ${entityType}:${entityId}: ${databaseReason(error)}`,
      );
    }
  }

  private async ensureOrganizationCanBeDeleted(id: string): Promise<void> {
    const { data, error } = await this.supabase.service
      .from('organizations')
      .select('slug')
      .eq('id', id)
      .maybeSingle();

    if (error) throw databaseFailed('the read of organizations', error);
    if (!data) throw new NotFoundException(`Organization ${id} not found`);
    if ((data as { slug?: string }).slug === PROTECTED_ORG_SLUG) {
      throw new BadRequestException('The MyClash HQ organization cannot be deleted');
    }
  }

  private async ensureOrganizationCanBeSuspended(id: string): Promise<void> {
    const { data, error } = await this.supabase.service
      .from('organizations')
      .select('slug')
      .eq('id', id)
      .maybeSingle();

    if (error) throw databaseFailed('the read of organizations', error);
    if (!data) throw new NotFoundException(`Organization ${id} not found`);
    if ((data as { slug?: string }).slug === PROTECTED_ORG_SLUG) {
      throw new BadRequestException('The MyClash HQ organization cannot be suspended');
    }
  }

  private async ensureSlugAvailable(slug: string): Promise<void> {
    if ((RESERVED_SLUGS as readonly string[]).includes(slug)) {
      throw new ConflictException(`The slug "${slug}" is reserved`);
    }

    const { data, error } = await this.supabase.service
      .from('organizations')
      .select('id')
      .eq('slug', slug)
      .maybeSingle();

    if (error) throw databaseFailed('the read of organizations', error);
    if (data) throw new ConflictException(`The slug "${slug}" is already taken`);
  }

  private async findAuthUserByEmail(email: string): Promise<{ id: string; email?: string } | null> {
    const target = email.toLowerCase();
    let page = 1;
    const perPage = 1000;

    while (page <= 10) {
      const response = await this.supabase.listAuthAdminUsers(page, perPage);
      // The page and its size are ours: no failure of this list is the request's, so each is a
      // fault (a 500 in our words), never a 400.
      if (!response.ok || !response.data) {
        this.logger.error(
          `Could not inspect organizer accounts via internal GoTrue: ${this.formatGoTrueDetail(
            response,
          )}`,
        );
        throw new OwnWordsError('the list of accounts failed');
      }

      const user = response.data.users.find(
        (candidate) => candidate.email?.toLowerCase() === target,
      );
      if (user) return { id: user.id, email: user.email };
      if (response.data.users.length < perPage) return null;
      page += 1;
    }

    return null;
  }

  private async getAuthUserDisplayMap(userIds: Set<string>): Promise<Map<string, AuthUserDisplay>> {
    const result = new Map<string, AuthUserDisplay>();
    if (userIds.size === 0) return result;

    let page = 1;
    const perPage = 1000;

    while (page <= 10 && result.size < userIds.size) {
      const response = await this.supabase.listAuthAdminUsers(page, perPage);
      if (!response.ok || !response.data) {
        this.logger.warn(
          `Could not enrich organization members via internal GoTrue: ${this.formatGoTrueDetail(
            response,
          )}`,
        );
        return result;
      }

      for (const user of response.data.users) {
        if (!userIds.has(user.id)) continue;
        const displayName =
          typeof user.user_metadata?.['display_name'] === 'string'
            ? user.user_metadata['display_name']
            : undefined;
        result.set(user.id, {
          email: user.email,
          displayName,
          username: displayName || user.email || `user:${user.id}`,
        });
      }

      if (response.data.users.length < perPage) return result;
      page += 1;
    }

    return result;
  }

  private async trySendOwnerMagicLink(
    email: string,
    displayName: string,
    orgSlug: string,
  ): Promise<boolean> {
    if (!this.mail) return false;

    const domain = this.config?.get<string>('DOMAIN', 'myclash.localhost') ?? 'myclash.localhost';
    try {
      const { data, error } = await this.supabase.service.auth.admin.generateLink({
        type: 'magiclink',
        email,
        options: { data: { display_name: displayName } },
      });

      // The sign-in door, then her club's page: never GoTrue's own link (ruling 303).
      const door = signInDoor(domain, 'login', `/org/${orgSlug}`);
      const magicLink = mailedLink(door, data.properties);
      if (error || !magicLink) {
        this.logger.warn(
          `Could not generate organizer magic link for ${maskEmail(email)}: ${authServerReason(error)}`,
        );
        return false;
      }

      await this.mail.sendMagicLink({
        to: email,
        magicLink,
        type: 'login',
        displayName,
      });
      return true;
    } catch (err) {
      this.logger.warn(
        `Could not send organizer magic link for ${maskEmail(email)}: ${logReason(err)}`,
      );
      return false;
    }
  }

  private async trySendOwnerWelcomePassword(
    email: string,
    displayName: string,
    orgName: string,
    orgSlug: string,
    temporaryPassword: string,
  ): Promise<void> {
    if (!this.mail) return;
    const domain = this.config?.get<string>('DOMAIN', 'myclash.localhost') ?? 'myclash.localhost';
    const loginUrl = `https://admin.${domain}/login`;
    const orgUrl = `https://admin.${domain}/org/${orgSlug}`;
    try {
      await this.mail.sendOwnerWelcomePassword({
        to: email,
        displayName,
        orgName,
        temporaryPassword,
        loginUrl,
        orgUrl,
      });
    } catch (err) {
      this.logger.warn(
        `Could not send owner welcome-password email to ${maskEmail(email)}: ${logReason(err)}`,
      );
    }
  }

  private async cleanupFailedCreate(orgId?: string, newUserId?: string): Promise<void> {
    if (orgId) {
      // PostgREST answers a failure, it does not throw: the error is the only trace of it.
      const { error } = await this.supabase.service.from('organizations').delete().eq('id', orgId);
      if (error) {
        this.logger.warn(
          `Could not clean up organization ${orgId} after failed creation: ${databaseReason(error)}`,
        );
      }
    }

    if (newUserId) {
      try {
        const response = await this.supabase.deleteAuthAdminUser(newUserId);
        if (!response.ok) {
          this.logger.warn(
            `Could not clean up organizer user ${newUserId} after failed creation: ${this.formatGoTrueDetail(
              response,
            )}`,
          );
        }
      } catch (err) {
        this.logger.warn(
          `Could not clean up organizer user ${newUserId} after failed creation: ${logReason(err)}`,
        );
      }
    }
  }

  private isAlreadyExistsResponse(detail: unknown): boolean {
    return JSON.stringify(detail).toLowerCase().includes('already');
  }

  /** GoTrue's answer by its code and status, never its body: that can quote an address. */
  private formatGoTrueDetail(response: { status: number; detail: unknown }): string {
    const detail = response.detail && typeof response.detail === 'object' ? response.detail : {};
    return authServerReason({ ...detail, status: response.status });
  }
}
