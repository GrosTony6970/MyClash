import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ApiFailure } from '@myclash/api-client';
import { createTranslator, en, fr, getMessages } from '@myclash/i18n';
import {
  applyFailureMessage,
  discardFailureMessage,
  foughtBoutsAtStake,
  rejectFailureMessage,
} from './discard-refusal';

const t = (key: string) => key;

const refused = (
  status: number,
  code: string | null,
  details: Record<string, unknown> | null = null,
): ApiFailure => ({
  kind: 'http',
  status,
  detail: 'An English sentence from the API.',
  code,
  details,
  validationErrors: null,
});

describe('discardFailureMessage', () => {
  it('says "only the owner" in the reader’s language', () => {
    expect(discardFailureMessage(refused(403, 'discard_requires_owner'), t, 'fallback')).toBe(
      'admin.common.discardRequiresOwner',
    );
  });

  it('leaves every other refusal to the usual message', () => {
    expect(discardFailureMessage(refused(403, 'FORBIDDEN'), t, 'fallback')).toBe(
      'An English sentence from the API.',
    );
    expect(discardFailureMessage({ kind: 'aborted' }, t, 'fallback')).toBeNull();
  });

  it('is these words (ruling 279)', () => {
    expect(en.admin.common.discardRequiresOwner).toBe(
      'Only the owner of the organisation can delete bouts that have been fought.',
    );
    expect(fr.admin.common.discardRequiresOwner).toBe(
      "Seul un propriétaire de l'organisation peut supprimer des assauts déjà disputés.",
    );
  });
});

describe('applyFailureMessage (ruling 284)', () => {
  it('sends the reader to the page that shows the count, whatever the count', () => {
    const failure = refused(409, 'scored_bouts_would_be_discarded', { scoredMatches: 3 });
    expect(applyFailureMessage(failure, t, 'fallback')).toBe(
      'organizer.aiAssistant.applyFoughtBouts',
    );
    expect(applyFailureMessage(refused(409, 'scored_bouts_would_be_discarded'), t, 'x')).toBe(
      'organizer.aiAssistant.applyFoughtBouts',
    );
  });

  it('leaves every other refusal to the usual message', () => {
    expect(applyFailureMessage(refused(409, 'CONFLICT'), t, 'fallback')).toBe(
      'An English sentence from the API.',
    );
    expect(applyFailureMessage({ kind: 'aborted' }, t, 'fallback')).toBeNull();
  });

  // Review M7: a Tournament draft refused for its kind or its format reads as the settings screen.
  it("says a refusal of the Tournament's kind or format as its settings screen says it", () => {
    const dropsPhase = refused(409, 'CONFLICT', { reason: 'format_drops_phase' });
    expect(applyFailureMessage(dropsPhase, t, 'fallback')).toBe(
      'organizer.tournaments.formatCards.refusal.dropsPhase',
    );
    expect(applyFailureMessage(refused(409, 'tournament_completed'), t, 'fallback')).toBe(
      'organizer.tournaments.formatCards.refusal.completed',
    );
  });

  it('is these words, and the assistant page says them', () => {
    expect(en.organizer.aiAssistant.applyFoughtBouts).toBe(
      'This draft would delete bouts that have started, ended or been forfeited. The assistant never does that. Do it on the Pools page or on the bracket page, where their number is shown.',
    );
    expect(fr.organizer.aiAssistant.applyFoughtBouts).toBe(
      'Ce brouillon supprimerait des assauts commencés, terminés ou déclarés forfaits. L’assistant ne le fait jamais. Faites-le depuis la page des poules ou celle du tableau, où leur nombre est affiché.',
    );
    const page = readFileSync(
      join(__dirname, '..', '..', 'app/org/[slug]/events/[eventId]/ai-assistant/page.tsx'),
      'utf8',
    );
    expect(page).toContain("applyFailureMessage(r, t, t('organizer.aiAssistant.applyError'))");
  });
});

describe('a closed draft (rulings 994, 997)', () => {
  it('says so in words on Apply and on Reject, not in the API’s English', () => {
    const closed = refused(409, 'draft_closed');
    expect(applyFailureMessage(closed, t, 'fallback')).toBe('organizer.aiAssistant.draftClosed');
    expect(rejectFailureMessage(closed, t, 'fallback')).toBe('organizer.aiAssistant.draftClosed');
    expect(rejectFailureMessage(refused(409, 'CONFLICT'), t, 'fallback')).toBe(
      'An English sentence from the API.',
    );
  });
});

/** Rulings 1053, 1060: MyClash closed it, so "already applied or rejected" is not true. */
describe('a people draft MyClash closed, answered in a tab that still shows it open', () => {
  it('says that MyClash closed it, on Apply and on Reject', () => {
    const closed = refused(409, 'people_draft_closed');
    const key = 'organizer.aiAssistant.closedByMyClash';
    expect(applyFailureMessage(closed, t, 'fallback')).toBe(key);
    expect(rejectFailureMessage(closed, t, 'fallback')).toBe(key);
  });
});

/** An Event draft of Claude's whose Event changed since it was shown: its own code, not closed. */
describe('an Event draft whose Event changed, at Apply', () => {
  it('says so in words, never "already applied"', () => {
    const changed = refused(409, 'event_changed');
    expect(applyFailureMessage(changed, t, 'fallback')).toBe('organizer.aiAssistant.eventChanged');
    expect(en.organizer.aiAssistant.eventChanged).toBe(
      'The Event changed since this draft was shown. Nothing was changed: ask for a new draft.',
    );
    expect(fr.organizer.aiAssistant.eventChanged).toBe(
      "L'événement a changé depuis l'affichage de ce brouillon. Rien n'a été modifié : demandez un nouveau brouillon.",
    );
  });
});

// S4: Claude drafted "Piste 5"; a piste of the Event was named so before the yes.
describe('a piste draft whose name the Event took, at Apply', () => {
  it('says so in words, in the reader’s language', () => {
    const taken = refused(409, 'lice_name_taken');
    expect(applyFailureMessage(taken, t, 'fallback')).toBe('organizer.aiAssistant.liceNameTaken');
    expect(en.organizer.aiAssistant.liceNameTaken).toBe(
      'A piste of the Event already has a name this draft gives. Nothing was changed: ask for a new draft with another name.',
    );
    expect(fr.organizer.aiAssistant.liceNameTaken).toBe(
      "Une piste de l'événement porte déjà un nom que donne ce brouillon. Rien n'a été modifié : demandez un nouveau brouillon avec un autre nom.",
    );
  });
});

// S4: Claude drafted "delete Piste 3"; a bout was fought there before the yes.
describe('a piste delete whose piste has a fought bout, at Apply', () => {
  it('says so in words, in the reader’s language', () => {
    const fought = refused(409, 'lice_has_started_bouts');
    expect(applyFailureMessage(fought, t, 'fallback')).toBe(
      'organizer.aiAssistant.liceHasStartedBouts',
    );
    expect(en.organizer.aiAssistant.liceHasStartedBouts).toBe(
      'A bout has been fought on this piste, so it cannot be deleted: its results name it. Nothing was changed.',
    );
    expect(fr.organizer.aiAssistant.liceHasStartedBouts).toBe(
      "Un combat s'est déroulé sur cette piste : elle ne peut pas être supprimée, car ses résultats la nomment. Rien n'a été modifié.",
    );
  });
});

// S5b: Claude drafted "make the Longsword Open a team Tournament, move it to the club's ruleset".
describe("a Tournament settings draft of Claude's refused at Apply", () => {
  it.each([
    ['tournament_started_ruleset', 'organizer.aiAssistant.tournamentStartedRuleset'],
    ['entrant_kind_settled', 'organizer.tournaments.kind.settled'],
    ['kind_locked_by_phase', 'organizer.tournaments.kind.lockedByPhase'],
    ['format_below_rounds', 'organizer.tournaments.poolRounds.refusal.belowRounds'],
    ['format_drops_phase', 'organizer.tournaments.formatCards.refusal.dropsPhase'],
    ['rules_changed_since_read', 'admin.rulesChange.refusal.changedSinceRead'],
  ])('words %s, which its 409 names by code, as the settings screen does', (code, key) => {
    expect(applyFailureMessage(refused(409, code), t, 'fallback')).toBe(key);
  });

  it('words a trigger’s refusal at the write, named by its reason', () => {
    const settled = refused(409, null, { reason: 'entrant_kind_settled' });
    expect(applyFailureMessage(settled, t, 'fallback')).toBe('organizer.tournaments.kind.settled');
  });

  // S5c: Claude drafted "delete the Sabre Open"; the Delete button refuses it (review M3).
  it.each([
    ['tournament_started', 'organizer.aiAssistant.tournamentStarted'],
    ['tournament_has_results', 'organizer.aiAssistant.tournamentHasResults'],
  ])('words a Tournament delete refused with %s, never as the API’s English', (code, key) => {
    expect(applyFailureMessage(refused(409, code), t, 'fallback')).toBe(key);
  });

  it('says the refused Tournament delete in EN and FR', () => {
    expect(en.organizer.aiAssistant.tournamentStarted).toBe(
      'This Tournament has started, ended or been archived, so it cannot be deleted. Nothing was changed.',
    );
    expect(fr.organizer.aiAssistant.tournamentStarted).toBe(
      "Ce tournoi a commencé, est terminé ou est archivé : il ne peut pas être supprimé. Rien n'a été modifié.",
    );
    expect(en.organizer.aiAssistant.tournamentHasResults).toContain(
      'A bout of this Tournament has started',
    );
    expect(fr.organizer.aiAssistant.tournamentHasResults).toContain(
      'Un combat de ce tournoi a commencé',
    );
  });

  it('says the started ruleset in EN and FR', () => {
    expect(en.organizer.aiAssistant.tournamentStartedRuleset).toContain(
      'This Tournament has started',
    );
    expect(fr.organizer.aiAssistant.tournamentStartedRuleset).toContain('Ce tournoi a commencé');
  });
});

// S6: Claude drafted "register these 24 in the Longsword Open".
describe("a registrations draft of Claude's refused at Apply", () => {
  it.each([
    [
      'tournament_over',
      'organizer.aiAssistant.tournamentOver',
      'This Tournament has ended or been archived, so nobody can be registered in it. Nothing was changed.',
      "Ce tournoi est terminé ou archivé : personne ne peut y être inscrit. Rien n'a été modifié.",
    ],
    [
      'tournament_full',
      'organizer.aiAssistant.tournamentFull',
      'This Tournament has too few places left for this draft. Nothing was changed: ask for a new draft with fewer people, or once there are more places.',
      "Ce tournoi n'a pas assez de places libres pour ce brouillon. Rien n'a été modifié : demandez un nouveau brouillon avec moins de personnes, ou quand il y aura plus de places.",
    ],
    // The same slice: "take Jean Martin out of the Longsword Open".
    [
      'registration_has_started_bouts',
      'organizer.aiAssistant.removalStartedBouts',
      'Somebody of this draft fights or referees in a bout of the Tournament that has started or ended, so they cannot be taken out. Nothing was changed. Withdraw them in MyClash, if they are not out already: the results stay.',
      "Une personne de ce brouillon combat ou arbitre dans un combat du tournoi qui a commencé ou qui est terminé : elle ne peut pas être désinscrite. Rien n'a été modifié. Utilisez « Retirer » dans l'onglet du tournoi, si la personne n'est pas déjà retirée ou disqualifiée : les résultats restent.",
    ],
    [
      'registration_in_forfeit',
      'organizer.aiAssistant.removalForfeit',
      'A forfeit of the Tournament names somebody of this draft, and it stays in the results, so they cannot be taken out. Nothing was changed. Withdraw them in MyClash, if they are not out already.',
      "Un forfait du tournoi nomme une personne de ce brouillon, et il reste dans les résultats : elle ne peut pas être désinscrite. Rien n'a été modifié. Utilisez « Retirer » dans l'onglet du tournoi, si la personne n'est pas déjà retirée ou disqualifiée.",
    ],
    [
      'referee_board_locked',
      'organizer.refereeBoard.boardLocked',
      en.organizer.refereeBoard.boardLocked,
      fr.organizer.refereeBoard.boardLocked,
    ],
  ])('words %s in EN and FR, never as the API’s English', (code, key, english, french) => {
    const failure = refused(409, code);
    expect(applyFailureMessage(failure, t, 'fallback')).toBe(key);
    const say = (locale: 'en' | 'fr') => createTranslator(getMessages(locale));
    expect(applyFailureMessage(failure, say('en'), 'x')).toBe(english);
    expect(applyFailureMessage(failure, say('fr'), 'x')).toBe(french);
  });
});

describe('a schedule draft that collides at Apply', () => {
  it('says so in words, not in the API’s sentence, which names a bout by id', () => {
    expect(applyFailureMessage(refused(409, 'schedule_collision'), t, 'fallback')).toBe(
      'organizer.aiAssistant.scheduleCollision',
    );
    expect(en.organizer.aiAssistant.scheduleCollision).toBe(
      'A bout in this draft overlaps another bout on its piste. Nothing was moved.',
    );
    expect(fr.organizer.aiAssistant.scheduleCollision).toBe(
      "Un combat de ce brouillon chevauche un autre combat sur sa piste. Rien n'a été déplacé.",
    );
  });
});

/** Ruling 1373: Generate's two size refusals, said by code on the bracket page and at Apply. */
describe('a bracket bigger than the field', () => {
  const words = createTranslator(getMessages('en'));
  const above = refused(400, 'bracket_above_entrants', { entrantsIn: 6, qualifyCount: 8 });
  const byes = refused(400, 'bracket_byes_meet', {
    bracketSize: 16,
    fighterCount: 6,
    largestSize: 8,
  });
  const ABOVE =
    'Only 6 are still in: a bracket cannot qualify 8. Lower the qualify count, or leave it on ' +
    'Auto and pick a bracket size: the places above 6 are then byes.';
  const BYES =
    'A bracket of 16 for 6 has a first-round bout between two byes, and the bout after it ' +
    'would wait for ever. Pick a bracket size of 8 or less.';

  it('the assistant’s Apply says each in words, not in the API’s English', () => {
    expect(applyFailureMessage(above, words, 'fallback')).toBe(ABOVE);
    expect(applyFailureMessage(byes, words, 'fallback')).toBe(BYES);
  });

  it('the bracket page’s Generate says each the same way', () => {
    expect(discardFailureMessage(above, words, 'fallback')).toBe(ABOVE);
    expect(discardFailureMessage(byes, words, 'fallback')).toBe(BYES);
  });
});

/**
 * A bracket draft the bracket form refuses: the API names the field by its code (`qualifyCount`,
 * zod-free), and the assistant says it in the reader's language, the field in words.
 */
describe('a bracket draft the bracket form refuses, at Apply', () => {
  const invalid = (field: string) => refused(400, 'bracket_draft_invalid', { field });
  const say = (lang: 'en' | 'fr', field: string) =>
    applyFailureMessage(invalid(field), createTranslator(getMessages(lang)), 'fallback');

  it('says each field in words, in English', () => {
    const words = (field: string) =>
      `This draft does not fit the bracket form: check ${field}. Nothing was applied, and the ` +
      'draft stays open.';
    expect(say('en', 'qualifyCount')).toBe(words('the qualify count'));
    expect(say('en', 'bracketSize')).toBe(words('the bracket size'));
    expect(say('en', 'phaseType')).toBe(words('the bracket format'));
    expect(say('en', 'poolPhaseId')).toBe(words('the Pool phase'));
  });

  it('says each field in words, in French', () => {
    const words = (field: string) =>
      `Ce brouillon ne respecte pas le formulaire du tableau : vérifiez ${field}. Rien n'a été ` +
      'appliqué, et le brouillon reste ouvert.';
    expect(say('fr', 'qualifyCount')).toBe(words('le nombre de qualifiés'));
    expect(say('fr', 'bracketSize')).toBe(words('la taille du tableau'));
    expect(say('fr', 'phaseType')).toBe(words('le format du tableau'));
    expect(say('fr', 'poolPhaseId')).toBe(words('la phase de poules'));
  });

  it('a field it does not name, or none: the API’s own sentence', () => {
    expect(say('en', 'grandFinalReset')).toBe('An English sentence from the API.');
    expect(say('en', 'toString')).toBe('An English sentence from the API.');
    const bare = refused(400, 'bracket_draft_invalid');
    expect(applyFailureMessage(bare, t, 'fallback')).toBe('An English sentence from the API.');
  });
});

/** A Pools draft the Pools form refuses: the same shape, the Pools form's words. */
describe('a Pools draft the Pools form refuses, at Apply', () => {
  const say = (lang: 'en' | 'fr', field: string) =>
    applyFailureMessage(
      refused(400, 'pools_draft_invalid', { field }),
      createTranslator(getMessages(lang)),
      'fallback',
    );

  it('says each field in words, in English', () => {
    const words = (field: string) =>
      `This draft does not fit the Pools form: check ${field}. Nothing was applied, and the ` +
      'draft stays open.';
    expect(say('en', 'poolCount')).toBe(words('the number of Pools'));
    expect(say('en', 'targetSize')).toBe(words('the Pool size'));
    expect(say('en', 'seed')).toBe(words('the draw number'));
  });

  it('says each field in words, in French', () => {
    const words = (field: string) =>
      `Ce brouillon ne respecte pas le formulaire des poules : vérifiez ${field}. Rien n'a été ` +
      'appliqué, et le brouillon reste ouvert.';
    expect(say('fr', 'poolCount')).toBe(words('le nombre de poules'));
    expect(say('fr', 'targetSize')).toBe(words('la taille des poules'));
    expect(say('fr', 'seed')).toBe(words('le numéro de tirage'));
  });

  it('a field of the other form, or none: the API’s own sentence', () => {
    expect(say('en', 'qualifyCount')).toBe('An English sentence from the API.');
    const bare = refused(400, 'pools_draft_invalid');
    expect(applyFailureMessage(bare, t, 'fallback')).toBe('An English sentence from the API.');
  });
});

describe('foughtBoutsAtStake', () => {
  it('reads the count of the refusal that asks for the discard', () => {
    const failure = refused(409, 'scored_bouts_would_be_discarded', { scoredMatches: 3 });
    expect(foughtBoutsAtStake(failure)).toBe(3);
  });

  it('is null for "Pools already exist" and for every other answer', () => {
    expect(foughtBoutsAtStake(refused(409, 'CONFLICT', { scoredMatches: 3 }))).toBeNull();
    expect(foughtBoutsAtStake(refused(409, 'scored_bouts_would_be_discarded'))).toBeNull();
    expect(foughtBoutsAtStake({ kind: 'network' })).toBeNull();
  });
});

/**
 * The pages are too large to mount for each door, so each door that deletes a
 * phase is pinned as text: its failed call goes through `discardFailureMessage`.
 */
describe('the doors that delete fought bouts say "only the owner" in the reader’s language', () => {
  const EVENT_ROOT = join(__dirname, '..', '..', 'app', 'org', '[slug]', 'events', '[eventId]');
  const BRACKET_PAGE = readFileSync(join(EVENT_ROOT, 'bracket', 'page.tsx'), 'utf8');
  const POOLS_PAGE = readFileSync(join(EVENT_ROOT, 'pools', 'page.tsx'), 'utf8');

  it.each<[string, string, string]>([
    ['Regenerate bracket', BRACKET_PAGE, "t('admin.common.generationFailed')"],
    ['Delete bracket', BRACKET_PAGE, "t('admin.common.deleteFailed')"],
    ['generate Pools again', POOLS_PAGE, "t('admin.common.poolGenerationFailed')"],
  ])('%s', (_door, page, fallback) => {
    expect(page).toContain(`discardFailureMessage(r, t, ${fallback})`);
  });
});
