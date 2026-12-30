// Written by `pnpm i18n:routes` (scripts/write-admin-word-routes.mjs). Do not edit by hand.
// Each list of groups is one string, so that a page is one line here and two sessions that change
// two pages do not meet.

/** The groups of words every page of the organiser site loads. */
export const ADMIN_CORE_WORDS =
  'actions auth.login common common.apiFailure common.bracket common.csvExport common.leaveGuard common.passwordRules common.pointDistribution common.programme common.round common.rulesChange common.scan common.simulatedTime common.standings common.standingsCut common.status common.targetHits common.unknownName legal legal.accept legal.banner metadata navigation offline organizer.teams.composition scoring.boutFlow scoring.clock scoring.freshness scoring.lice scoring.liveMatch scoring.onPiste scoring.pad scoring.penalties scoring.rounds scoring.scoreboard statusHelp statusHelp.clock statusHelp.event statusHelp.fields statusHelp.match statusHelp.organization statusHelp.phaseVisibility statusHelp.registration statusHelp.review statusHelp.ruleset statusHelp.tournament statusHelp.workshop tv tv.presentation';

/** The groups each page loads on top of them, by route. */
export const ADMIN_ROUTE_WORDS: Readonly<Record<string, string>> = {
  '/': '',
  '/admin':
    'admin.aiSettings admin.dashboard admin.notifications admin.reviewQueue admin.shell admin.workspaceSwitcher',
  '/admin/agent-keys':
    'admin.agentKeys admin.dashboard admin.notifications admin.reviewQueue admin.shell admin.workspaceSwitcher',
  '/admin/ai':
    'admin.aiSettings admin.notifications admin.reviewQueue admin.shell admin.workspaceSwitcher',
  '/admin/ai/budget':
    'admin.aiSettings admin.notifications admin.reviewQueue admin.shell admin.workspaceSwitcher',
  '/admin/ai/keys':
    'admin.aiSettings admin.notifications admin.reviewQueue admin.shell admin.workspaceSwitcher',
  '/admin/ai/models':
    'admin.aiSettings admin.notifications admin.reviewQueue admin.shell admin.workspaceSwitcher',
  '/admin/audit-log':
    'admin.auditLog admin.common admin.log admin.notifications admin.platformLog admin.reviewQueue admin.shell admin.workspaceSwitcher',
  '/admin/backups':
    'admin.backups admin.notifications admin.reviewQueue admin.shell admin.systemVersions admin.workspaceSwitcher',
  '/admin/clubs':
    'admin.clubs admin.common admin.notifications admin.reviewQueue admin.shell admin.workspaceSwitcher organizer.events',
  '/admin/data-quality':
    'admin.dataQuality admin.notifications admin.reviewQueue admin.shell admin.workspaceSwitcher',
  '/admin/data-retention':
    'admin.dataRetention admin.notifications admin.reviewQueue admin.shell admin.workspaceSwitcher',
  '/admin/design-system':
    'admin.adminDesignReq admin.designSystem admin.notifications admin.reviewQueue admin.shell admin.workspaceSwitcher organizer.tournaments',
  '/admin/exchange-edit-requests':
    'admin.adminDesignReq admin.auditLog admin.common admin.notifications admin.reviewQueue admin.shell admin.workspaceSwitcher organizer.matchDetail',
  '/admin/feature-flags':
    'admin.featureFlags admin.notifications admin.reviewQueue admin.shell admin.workspaceSwitcher',
  '/admin/fightbook-flags':
    'admin.common admin.fightBookFlags admin.notifications admin.reviewQueue admin.shell admin.workspaceSwitcher common.fightBookFlagReason',
  '/admin/fighters':
    'admin.common admin.fieldNames admin.globalProfiles admin.notifications admin.orgPersons admin.reviewQueue admin.shell admin.workspaceSwitcher',
  '/admin/global-persons/import':
    'admin.common admin.fieldNames admin.globalPersonsImport admin.notifications admin.reviewQueue admin.shell admin.workspaceSwitcher organizer.personsImport',
  '/admin/global-persons/pending-claims':
    'admin.common admin.notifications admin.pendingClaims admin.reviewQueue admin.shell admin.workspaceSwitcher',
  '/admin/hema-ratings':
    'admin.adminMisc admin.common admin.globalProfiles admin.hemaRatings admin.notifications admin.reviewQueue admin.shell admin.workspaceSwitcher',
  '/admin/leagues':
    'admin.adminLeagues admin.common admin.notifications admin.reviewQueue admin.shell admin.workspaceSwitcher',
  '/admin/leagues/[id]/edit':
    'admin.adminLeagues admin.adminRulesetsReview admin.leagues admin.notifications admin.organizations admin.reviewQueue admin.rulesets admin.shell admin.workspaceSwitcher organizer.events organizer.leagues organizer.teams organizer.tournaments',
  '/admin/leagues/[id]/ranking':
    'admin.adminLeagues admin.common admin.notifications admin.reviewQueue admin.shell admin.workspaceSwitcher',
  '/admin/leagues/new':
    'admin.adminLeagues admin.common admin.leagues admin.notifications admin.organizations admin.reviewQueue admin.shell admin.workspaceSwitcher organizer.events organizer.leagues organizer.teams organizer.tournaments',
  '/admin/organizations':
    'admin.common admin.notifications admin.organizations admin.reviewQueue admin.shell admin.workspaceSwitcher',
  '/admin/organizations/[id]':
    'admin.adminMisc admin.common admin.notifications admin.organizations admin.reviewQueue admin.shell admin.users admin.workspaceSwitcher',
  '/admin/organizations/[id]/edit':
    'admin.notifications admin.organizations admin.reviewQueue admin.shell admin.workspaceSwitcher',
  '/admin/photos':
    'admin.common admin.notifications admin.photos admin.reviewQueue admin.shell admin.workspaceSwitcher organizer.photos',
  '/admin/photos/[eventId]':
    'admin.common admin.notifications admin.photos admin.reviewQueue admin.shell admin.workspaceSwitcher organizer.photos',
  '/admin/review-queue':
    'admin.adminRulesetsReview admin.common admin.leagues admin.notifications admin.reviewQueue admin.shell admin.workspaceSwitcher organizer.teams organizer.tournaments',
  '/admin/rulesets': 'admin.notifications admin.reviewQueue admin.shell admin.workspaceSwitcher',
  '/admin/rulesets/league':
    'admin.adminRulesetsReview admin.notifications admin.reviewQueue admin.rulesets admin.shell admin.workspaceSwitcher',
  '/admin/rulesets/league/[id]/edit':
    'admin.adminRulesetsReview admin.notifications admin.reviewQueue admin.rulesets admin.shell admin.workspaceSwitcher',
  '/admin/rulesets/league/new':
    'admin.notifications admin.reviewQueue admin.rulesets admin.shell admin.workspaceSwitcher',
  '/admin/rulesets/penalty':
    'admin.adminRulesetsReview admin.notifications admin.penaltyRulesets admin.reviewQueue admin.rulesets admin.shell admin.workspaceSwitcher',
  '/admin/rulesets/penalty/[id]/edit':
    'admin.adminRulesetsReview admin.notifications admin.penaltyRulesets admin.reviewQueue admin.rulesets admin.shell admin.srcComponents admin.workspaceSwitcher',
  '/admin/rulesets/penalty/new':
    'admin.notifications admin.penaltyRulesets admin.reviewQueue admin.rulesets admin.shell admin.srcComponents admin.workspaceSwitcher',
  '/admin/rulesets/scoring':
    'admin.adminRulesetsReview admin.notifications admin.reviewQueue admin.rulesets admin.shell admin.workspaceSwitcher',
  '/admin/rulesets/scoring/[id]/edit':
    'admin.common admin.fieldNames admin.notifications admin.orgTournaments admin.reviewQueue admin.rulesChange admin.rulesets admin.shell admin.srcComponents admin.workspaceSwitcher organizer.refereeBoard organizer.refereesPage organizer.tournaments',
  '/admin/rulesets/scoring/new':
    'admin.common admin.fieldNames admin.notifications admin.orgTournaments admin.reviewQueue admin.rulesChange admin.rulesets admin.shell admin.srcComponents admin.workspaceSwitcher organizer.refereeBoard organizer.refereesPage organizer.tournaments',
  '/admin/system-versions':
    'admin.backups admin.common admin.notifications admin.reviewQueue admin.shell admin.systemVersions admin.workspaceSwitcher',
  '/admin/users':
    'admin.common admin.dashboard admin.notifications admin.reviewQueue admin.shell admin.users admin.workspaceSwitcher',
  '/admin/users/[id]':
    'admin.notifications admin.reviewQueue admin.shell admin.users admin.workspaceSwitcher',
  '/admin/weapons':
    'admin.common admin.fieldNames admin.notifications admin.reviewQueue admin.shell admin.weapons admin.workspaceSwitcher',
  '/auth/choose-password':
    'admin.common app auth.choosePassword auth.oauth auth.resetPassword auth.signup',
  '/auth/oauth/callback': 'admin.common auth.oauth auth.signup',
  '/dashboard': 'admin.dashboard',
  '/display/[matchId]': '',
  '/display/wall/[eventId]': 'organizer.live',
  '/leagues': 'admin.common leagueWorkspace leagueWorkspace.list organizer.leagues organizer.shell',
  '/leagues/[leagueId]':
    'admin.adminLeagues admin.adminRulesetsReview admin.leagues admin.rulesets leagueWorkspace organizer.leagues organizer.shell organizer.teams organizer.tournaments',
  '/login': 'admin.common app auth.oauth auth.signup',
  '/org/[slug]':
    'admin.common admin.shell admin.workspaceSwitcher auth.oauth auth.signup organizer.archive organizer.clockReport organizer.dashboard organizer.debrief organizer.eventHub organizer.events organizer.printPack organizer.shell organizer.startOfDay',
  '/org/[slug]/events':
    'admin.common admin.shell admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.dashboard organizer.debrief organizer.deletionRequest organizer.eventHub organizer.events organizer.fieldNames organizer.printPack organizer.shell organizer.startOfDay',
  '/org/[slug]/events/[eventId]':
    'admin.common admin.leagues admin.shell admin.workspaceSwitcher common.country organizer.archive organizer.clockReport organizer.closeEvent organizer.dashboard organizer.debrief organizer.deletionRequest organizer.eventCompensation organizer.eventHub organizer.events organizer.fieldNames organizer.live organizer.newEvent organizer.printPack organizer.readiness organizer.shell organizer.startOfDay organizer.teams organizer.tournamentQuery organizer.tournaments organizer.venues organizer.whatGoes',
  '/org/[slug]/events/[eventId]/ai-assistant':
    'admin.common admin.leagues admin.orgTournaments admin.rulesChange admin.shell admin.workspaceSwitcher organizer.aiAssistant organizer.aiAssistant.peopleReport organizer.aiAssistant.readable organizer.archive organizer.bracketPage organizer.clockReport organizer.debrief organizer.deletionRequest organizer.eventHub organizer.events organizer.fieldNames organizer.photos organizer.pools organizer.printPack organizer.refereeBoard organizer.refereesPage organizer.shell organizer.startOfDay organizer.teams organizer.tournaments',
  '/org/[slug]/events/[eventId]/archive':
    'admin.common admin.shell admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.debrief organizer.deletionRequest organizer.eventHub organizer.events organizer.fieldNames organizer.printPack organizer.shell organizer.startOfDay',
  '/org/[slug]/events/[eventId]/armoury':
    'admin.common admin.leagues admin.shell admin.workspaceSwitcher organizer.archive organizer.armoury organizer.clockReport organizer.debrief organizer.deletionRequest organizer.eventHub organizer.events organizer.fieldNames organizer.printPack organizer.shell organizer.startOfDay organizer.teams organizer.tournamentPills organizer.tournaments',
  '/org/[slug]/events/[eventId]/bracket':
    'admin.common admin.leagues admin.orgTournaments admin.rulesChange admin.rulesets admin.shell admin.workspaceSwitcher organizer.aiAssistant organizer.archive organizer.bracket organizer.bracketPage organizer.clockReport organizer.debrief organizer.deletionRequest organizer.eventCompensation organizer.eventHub organizer.events organizer.fieldNames organizer.matchDetail organizer.phaseVisibility organizer.pools organizer.poolsPage organizer.printPack organizer.refereeBoard organizer.refereesPage organizer.schedulePage organizer.shell organizer.startOfDay organizer.teams organizer.tournamentPills organizer.tournaments organizer.whatGoes',
  '/org/[slug]/events/[eventId]/chat':
    'admin.common admin.leagues admin.orgTournaments admin.rulesChange admin.shell admin.workspaceSwitcher organizer.aiAssistant organizer.aiAssistant.peopleReport organizer.aiAssistant.readable organizer.archive organizer.bracketPage organizer.chat organizer.clockReport organizer.debrief organizer.deletionRequest organizer.eventHub organizer.events organizer.fieldNames organizer.photos organizer.pools organizer.printPack organizer.refereeBoard organizer.refereesPage organizer.shell organizer.startOfDay organizer.teams organizer.tournaments',
  '/org/[slug]/events/[eventId]/clock':
    'admin.common admin.shell admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.debrief organizer.deletionRequest organizer.eventHub organizer.events organizer.fieldNames organizer.printPack organizer.shell organizer.startOfDay',
  '/org/[slug]/events/[eventId]/clubs':
    'admin.common admin.shell admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.debrief organizer.deletionRequest organizer.eventHub organizer.events organizer.fieldNames organizer.printPack organizer.shell organizer.startOfDay',
  '/org/[slug]/events/[eventId]/compensation':
    'admin.common admin.shell admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.compensation organizer.csvColumns organizer.debrief organizer.deletionRequest organizer.eventCompensation organizer.eventHub organizer.events organizer.fieldNames organizer.printPack organizer.printWindow organizer.refereesPage organizer.shell organizer.startOfDay',
  '/org/[slug]/events/[eventId]/compensation/plan':
    'admin.common admin.rulesets admin.shell admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.compensation organizer.compensationSettings organizer.debrief organizer.deletionRequest organizer.eventCompensation organizer.eventHub organizer.events organizer.fieldNames organizer.printPack organizer.refereesPage organizer.shell organizer.startOfDay',
  '/org/[slug]/events/[eventId]/day':
    'admin.common admin.shell admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.debrief organizer.deletionRequest organizer.eventHub organizer.events organizer.fieldNames organizer.printPack organizer.readiness organizer.shell organizer.startOfDay',
  '/org/[slug]/events/[eventId]/debrief':
    'admin.common admin.shell admin.workspaceSwitcher organizer.archive organizer.bracketPage organizer.clockReport organizer.debrief organizer.deletionRequest organizer.eventHub organizer.events organizer.fieldNames organizer.printPack organizer.shell organizer.startOfDay',
  '/org/[slug]/events/[eventId]/finalranking':
    'admin.common admin.leagues admin.shell admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.csvColumns organizer.debrief organizer.deletionRequest organizer.eventHub organizer.events organizer.fieldNames organizer.finalRanking organizer.pools organizer.printPack organizer.printWindow organizer.schedulePage organizer.shell organizer.startOfDay organizer.teams organizer.tournamentPills organizer.tournaments',
  '/org/[slug]/events/[eventId]/hema-ratings':
    'admin.common admin.shell admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.debrief organizer.deletionRequest organizer.eventHub organizer.events organizer.fieldNames organizer.hemaRatings organizer.printPack organizer.shell organizer.startOfDay',
  '/org/[slug]/events/[eventId]/live':
    'admin.common admin.shell admin.workspaceSwitcher organizer.archive organizer.changeReferee organizer.clockReport organizer.debrief organizer.deletionRequest organizer.eventCompensation organizer.eventHub organizer.events organizer.fieldNames organizer.live organizer.matchDetail organizer.notHere organizer.poolsPage organizer.printPack organizer.refereeBoard organizer.refereesPage organizer.shell organizer.startOfDay',
  '/org/[slug]/events/[eventId]/matches/[matchId]':
    'admin.auditLog admin.common admin.shell admin.workspaceSwitcher organizer.archive organizer.bracketPage organizer.clockReport organizer.debrief organizer.deletionRequest organizer.eventHub organizer.events organizer.fieldNames organizer.matchDetail organizer.notHere organizer.printPack organizer.refereeBoard organizer.refereesPage organizer.schedulePage organizer.shell organizer.startOfDay',
  '/org/[slug]/events/[eventId]/notifications':
    'admin.common admin.shell admin.workspaceSwitcher organizer.archive organizer.broadcast organizer.clockReport organizer.debrief organizer.deletionRequest organizer.eventHub organizer.events organizer.fieldNames organizer.printPack organizer.shell organizer.startOfDay',
  '/org/[slug]/events/[eventId]/penalties':
    'admin.common admin.shell admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.debrief organizer.deletionRequest organizer.eventHub organizer.events organizer.fieldNames organizer.penaltyReviews organizer.printPack organizer.shell organizer.startOfDay',
  '/org/[slug]/events/[eventId]/persons':
    'admin.common admin.leagues admin.orgPersons admin.shell admin.srcComponents admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.debrief organizer.deletionRequest organizer.eventHub organizer.events organizer.fieldNames organizer.matchDetail organizer.persons organizer.printPack organizer.refereeBoard organizer.refereesPage organizer.shell organizer.startOfDay organizer.teams organizer.tournamentPills organizer.tournaments',
  '/org/[slug]/events/[eventId]/persons/import':
    'admin.common admin.shell admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.debrief organizer.deletionRequest organizer.eventHub organizer.events organizer.fieldNames organizer.personsImport organizer.printPack organizer.shell organizer.startOfDay organizer.tournaments',
  '/org/[slug]/events/[eventId]/photos':
    'admin.common admin.shell admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.debrief organizer.deletionRequest organizer.eventHub organizer.events organizer.fieldNames organizer.photos organizer.printPack organizer.printWindow organizer.shell organizer.startOfDay',
  '/org/[slug]/events/[eventId]/pools':
    'admin.common admin.leagues admin.orgPools admin.orgTournaments admin.rulesChange admin.shell admin.workspaceSwitcher common.poolTier organizer.aiAssistant organizer.archive organizer.bracketPage organizer.clockReport organizer.csvColumns organizer.debrief organizer.deletionRequest organizer.eventCompensation organizer.eventHub organizer.events organizer.fieldNames organizer.phaseVisibility organizer.pool organizer.pools organizer.poolsPage organizer.printPack organizer.refereeBoard organizer.refereesPage organizer.schedulePage organizer.shell organizer.startOfDay organizer.teams organizer.tournamentPills organizer.tournaments organizer.whatGoes',
  '/org/[slug]/events/[eventId]/print':
    'admin.common admin.shell admin.workspaceSwitcher common.poolTier organizer.archive organizer.clockReport organizer.debrief organizer.deletionRequest organizer.eventHub organizer.events organizer.fieldNames organizer.finalRanking organizer.pools organizer.printPack organizer.printWindow organizer.shell organizer.startOfDay',
  '/org/[slug]/events/[eventId]/referees':
    'admin.common admin.orgRefBracket admin.shell admin.workspaceSwitcher common.poolTier organizer.archive organizer.clockReport organizer.debrief organizer.deletionRequest organizer.eventCompensation organizer.eventHub organizer.events organizer.fieldNames organizer.newEvent organizer.pools organizer.poolsPage organizer.printPack organizer.refereeBoard organizer.refereesPage organizer.shell organizer.staffing organizer.startOfDay',
  '/org/[slug]/events/[eventId]/schedule':
    'admin.common admin.shell admin.workspaceSwitcher common.poolTier organizer.aiAssistant organizer.archive organizer.blockNames organizer.clockReport organizer.debrief organizer.deletionRequest organizer.eventHub organizer.events organizer.fieldNames organizer.pools organizer.printPack organizer.printWindow organizer.refereeBoard organizer.refereesPage organizer.schedulePage organizer.shell organizer.startOfDay',
  '/org/[slug]/events/[eventId]/staff':
    'admin.common admin.shell admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.debrief organizer.deletionRequest organizer.eventHub organizer.events organizer.fieldNames organizer.printPack organizer.shell organizer.staff organizer.startOfDay',
  '/org/[slug]/events/[eventId]/statistics':
    'admin.common admin.shell admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.debrief organizer.deletionRequest organizer.eventHub organizer.eventStats organizer.events organizer.fieldNames organizer.pools organizer.printPack organizer.shell organizer.startOfDay',
  '/org/[slug]/events/[eventId]/swiss':
    'admin.common admin.leagues admin.shell admin.workspaceSwitcher common.poolTier organizer.archive organizer.clockReport organizer.csvColumns organizer.debrief organizer.deletionRequest organizer.eventCompensation organizer.eventHub organizer.events organizer.fieldNames organizer.phaseVisibility organizer.pools organizer.poolsPage organizer.printPack organizer.refereeBoard organizer.refereesPage organizer.schedulePage organizer.shell organizer.startOfDay organizer.swiss organizer.teams organizer.tournamentPills organizer.tournaments',
  '/org/[slug]/events/[eventId]/teams':
    'admin.common admin.leagues admin.shell admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.debrief organizer.deletionRequest organizer.eventHub organizer.events organizer.fieldNames organizer.matchDetail organizer.printPack organizer.shell organizer.startOfDay organizer.teams organizer.tournamentPills organizer.tournaments organizer.workshopsPage',
  '/org/[slug]/events/[eventId]/theme':
    'admin.common admin.shell admin.workspaceSwitcher organizer.archive organizer.branding organizer.clockReport organizer.debrief organizer.deletionRequest organizer.eventHub organizer.events organizer.fieldNames organizer.printPack organizer.shell organizer.startOfDay',
  '/org/[slug]/events/[eventId]/tournaments':
    'admin.common admin.leagues admin.orgTournaments admin.shell admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.debrief organizer.deletionRequest organizer.eventHub organizer.events organizer.fieldNames organizer.printPack organizer.shell organizer.startOfDay organizer.teams organizer.tournaments organizer.whatGoes',
  '/org/[slug]/events/[eventId]/tournaments/[tournamentId]/settings':
    'admin.common admin.leagues admin.orgTournaments admin.penaltyRulesets admin.rulesChange admin.rulesets admin.shell admin.workspaceSwitcher organizer.archive organizer.armoury organizer.bracketPage organizer.clockReport organizer.debrief organizer.deletionRequest organizer.eventHub organizer.events organizer.fieldNames organizer.printPack organizer.recap organizer.refereeBoard organizer.refereesPage organizer.shell organizer.startOfDay organizer.teams organizer.tournaments',
  '/org/[slug]/events/[eventId]/tournaments/new':
    'admin.common admin.leagues admin.orgTournaments admin.rulesChange admin.shell admin.workspaceSwitcher organizer.archive organizer.bracketPage organizer.clockReport organizer.debrief organizer.deletionRequest organizer.eventHub organizer.events organizer.fieldNames organizer.printPack organizer.refereeBoard organizer.refereesPage organizer.shell organizer.startOfDay organizer.teams organizer.tournaments',
  '/org/[slug]/events/[eventId]/workshops':
    'admin.common admin.shell admin.workspaceSwitcher organizer.archive organizer.blockNames organizer.clockReport organizer.csvColumns organizer.dashboard organizer.debrief organizer.deletionRequest organizer.eventHub organizer.events organizer.fieldNames organizer.newEvent organizer.printPack organizer.printWindow organizer.schedulePage organizer.selfJoin organizer.shell organizer.startOfDay organizer.workshopsPage',
  '/org/[slug]/events/new':
    'admin.common admin.shell admin.workspaceSwitcher common.country organizer.archive organizer.clockReport organizer.debrief organizer.eventHub organizer.events organizer.newEvent organizer.printPack organizer.shell organizer.startOfDay organizer.venues',
  '/org/[slug]/fightbook-flags':
    'admin.common admin.fightBookFlags admin.shell admin.workspaceSwitcher common.fightBookFlagReason organizer.archive organizer.clockReport organizer.debrief organizer.eventHub organizer.printPack organizer.shell organizer.startOfDay',
  '/org/[slug]/leagues':
    'admin.common admin.leagues admin.shell admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.debrief organizer.eventHub organizer.leagues organizer.printPack organizer.shell organizer.startOfDay organizer.teams organizer.tournaments',
  '/org/[slug]/leagues/[leagueId]':
    'admin.adminLeagues admin.adminRulesetsReview admin.common admin.leagues admin.rulesets admin.shell admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.debrief organizer.eventHub organizer.leagues organizer.printPack organizer.shell organizer.startOfDay organizer.teams organizer.tournaments',
  '/org/[slug]/rulesets':
    'admin.common admin.shell admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.debrief organizer.eventHub organizer.printPack organizer.shell organizer.startOfDay',
  '/org/[slug]/rulesets/league':
    'admin.adminRulesetsReview admin.common admin.rulesets admin.shell admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.debrief organizer.eventHub organizer.printPack organizer.shell organizer.startOfDay',
  '/org/[slug]/rulesets/penalty':
    'admin.common admin.orgTournaments admin.penaltyRulesets admin.rulesChange admin.rulesets admin.shell admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.debrief organizer.eventHub organizer.printPack organizer.shell organizer.startOfDay organizer.tournaments',
  '/org/[slug]/rulesets/penalty/[id]/edit':
    'admin.adminRulesetsReview admin.common admin.penaltyRulesets admin.rulesets admin.shell admin.srcComponents admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.debrief organizer.eventHub organizer.printPack organizer.shell organizer.startOfDay',
  '/org/[slug]/rulesets/penalty/new':
    'admin.common admin.penaltyRulesets admin.rulesets admin.shell admin.srcComponents admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.debrief organizer.eventHub organizer.printPack organizer.shell organizer.startOfDay',
  '/org/[slug]/rulesets/scoring':
    'admin.common admin.orgTournaments admin.penaltyRulesets admin.rulesChange admin.rulesets admin.shell admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.debrief organizer.eventHub organizer.printPack organizer.shell organizer.startOfDay organizer.tournaments',
  '/org/[slug]/rulesets/scoring/[id]/edit':
    'admin.common admin.fieldNames admin.orgTournaments admin.penaltyRulesets admin.rulesChange admin.rulesets admin.shell admin.srcComponents admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.debrief organizer.eventHub organizer.printPack organizer.refereeBoard organizer.refereesPage organizer.shell organizer.startOfDay organizer.tournaments',
  '/org/[slug]/rulesets/scoring/new':
    'admin.common admin.fieldNames admin.orgTournaments admin.rulesChange admin.rulesets admin.shell admin.srcComponents admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.debrief organizer.eventHub organizer.printPack organizer.refereeBoard organizer.refereesPage organizer.shell organizer.startOfDay organizer.tournaments',
  '/org/[slug]/settings':
    'admin.common admin.shell admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.debrief organizer.eventHub organizer.orgSettings organizer.printPack organizer.shell organizer.startOfDay',
  '/org/[slug]/settings/ai':
    'admin.aiSettings admin.common admin.shell admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.debrief organizer.eventHub organizer.printPack organizer.shell organizer.startOfDay',
  '/org/[slug]/venues':
    'admin.common admin.leagues admin.shell admin.workspaceSwitcher organizer.archive organizer.clockReport organizer.debrief organizer.eventHub organizer.fieldNames organizer.printPack organizer.shell organizer.startOfDay organizer.venues',
  '/reset-password': 'app auth.resetPassword auth.signup',
  '/signup': 'admin.common app auth.oauth auth.signup',
  '/signup/oauth/callback': 'admin.common auth.oauth auth.signup',
};
