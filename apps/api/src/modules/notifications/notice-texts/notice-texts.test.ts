/**
 * Every automatic notice is written in French and in English, side by side (ruling 202). Paul
 * reads MyClash in French, and his phone said "Results published": the API does not know a
 * reader's language, so it now says both, French first, as the other emails do. Each text below is
 * written out whole: a key that resolves to nothing would print itself in brackets and fail here.
 */
import { describe, expect, it } from 'vitest';
import * as texts from './notice-texts';
import { refereesChanged } from './referee-change-texts';

describe('the notices of the Tournament day', () => {
  it('the lock message names the duty and its bout', () => {
    const title = "Affectation d'arbitrage mise à jour / Referee assignment updated";
    expect(texts.lockMessage('Table', 'L1-P1-M1')).toEqual({
      title,
      body: 'Mise à jour : Table, L1-P1-M1. / Table for L1-P1-M1 has been updated.',
      emailSubject: title,
    });
    expect(texts.lockMessage('Table', null).body).toBe(
      'Mise à jour : Table. / Table has been updated.',
    );
  });

  it('a duty with no role is "your referee assignment", in each language', () => {
    expect(texts.lockMessage(null, null).body).toBe(
      "Mise à jour : votre affectation d'arbitrage. / Your referee assignment has been updated.",
    );
    expect(texts.refereeStarting(null, 'L1-P1-M1').body).toBe(
      "Bientôt : votre affectation d'arbitrage, L1-P1-M1. / Your referee assignment starts soon for L1-P1-M1.",
    );
  });

  it('the results notice', () => {
    const title = 'Résultats publiés / Results published';
    expect(texts.resultsPublished('Longsword')).toEqual({
      title,
      body: 'Longsword : les résultats sont publiés. / Longsword results are now published.',
      emailSubject: title,
    });
  });

  it('the recap of an Event', () => {
    const title = 'Votre récap est prêt / Your recap is ready';
    expect(texts.recapReady('Open des Deux Rives')).toEqual({
      title,
      body:
        'Open des Deux Rives en quelques cartes, à partager.' +
        ' / Open des Deux Rives in a few cards, ready to share.',
      emailSubject: title,
    });
  });

  // Ruling 1176: to the organisers. The button is named as each language's screen names it.
  it('the bracket that could not fill itself', () => {
    const title = 'Tableau non rempli / Bracket not filled';
    expect(texts.bracketNotFilled('Longsword')).toEqual({
      title,
      body:
        "Le tableau de Longsword n'a pas pu être rempli. Appuyez sur « Remplir le tableau » pour le terminer." +
        ' / The bracket of Longsword could not be filled. Press “Auto-populate bracket” to finish it.',
      emailSubject: title,
    });
  });

  it('the final ranking that waits for the organiser', () => {
    const title = 'Classement final en attente / Final ranking waits for you';
    expect(texts.finalPlacesWait('Longsword')).toEqual({
      title,
      body:
        'Longsword est terminé, mais des participants sont exactement à égalité. Dites qui passe devant, ou partagez la place.' +
        ' / Longsword is over, but some entrants are exactly level. Say who comes first, or share the place.',
      emailSubject: title,
    });
  });

  it('a referee change with no known name says "a referee", in each language', () => {
    const change = { unit: 'Pool 2', fightsInIt: false, outcome: 'replaced' as const };
    expect(refereesChanged([{ ...change, leaving: '', taking: '' }]).body).toBe(
      "Un arbitre combat à l'heure de Pool 2 : Un arbitre arbitre à sa place." +
        ' / A referee fights at the time of Pool 2: A referee referees it.',
    );
  });

  // Ruling 1075: the place is gone from Staffing. Never "nobody is free", and nothing to look for.
  it('a duty whose place was taken out in Staffing says that cause, in each language', () => {
    const marc = { leaving: 'Marc', taking: null, unit: 'Pool 3', outcome: 'no_place' as const };
    expect(refereesChanged([{ ...marc, fightsInIt: true }])).toEqual({
      title: 'Arbitres remplacés / Referees changed',
      body:
        'Marc combat dans Pool 3. Le poste a été retiré des réglages Effectif : personne ne prend sa place.' +
        ' / Marc fights in Pool 3. The place was taken out in Staffing: nobody replaces them.',
      emailSubject: 'Arbitres remplacés / Referees changed',
    });
    expect(refereesChanged([{ ...marc, fightsInIt: false }]).body).toBe(
      "Marc combat à l'heure de Pool 3. Le poste a été retiré des réglages Effectif : personne ne prend sa place." +
        ' / Marc fights at the time of Pool 3. The place was taken out in Staffing: nobody replaces them.',
    );
  });

  it('the Swiss round message, and its three lines', () => {
    expect(texts.swissRound('Longsword', 3)).toEqual({
      title: 'Longsword — ronde 3 / Longsword — round 3',
      emailSubject: 'Longsword : appariements de la ronde 3 / Longsword: round 3 pairings',
    });
    expect(texts.swissBye(3)).toBe(
      "Ronde 3 : vous n'avez pas d'adversaire (exemption). / You have a bye in round 3.",
    );
    expect(texts.swissPairings(3)).toBe(
      'Les appariements de la ronde 3 sont publiés. / Round 3 pairings are published.',
    );
    expect(texts.swissFace(3, 'Paul Petit', 'Piste 2')).toBe(
      'Ronde 3 : vous affrontez Paul Petit sur Piste 2. / Round 3: you face Paul Petit on Piste 2.',
    );
    expect(texts.swissFace(3, 'Paul Petit', null)).toBe(
      'Ronde 3 : vous affrontez Paul Petit. / Round 3: you face Paul Petit.',
    );
    expect(texts.swissFace(3, undefined, null)).toBe(
      'Ronde 3 : vous affrontez votre prochain adversaire. / Round 3: you face your next opponent.',
    );
  });

  it('the "starting soon" alerts of a Fighter and of a referee', () => {
    expect(texts.matchStarting('L1-P1-M1')).toEqual({
      title: 'Combat imminent / Match starting soon',
      body: 'L1-P1-M1 commence bientôt. / L1-P1-M1 starts soon.',
    });
    expect(texts.matchStarting(null).body).toBe(
      'Votre combat commence bientôt. / Your match starts soon.',
    );
    expect(texts.refereeStarting('Table', 'L1-P1-M1')).toEqual({
      title: 'Arbitrage imminent / Referee slot starting soon',
      body: 'Bientôt : Table, L1-P1-M1. / Table starts soon for L1-P1-M1.',
    });
    expect(texts.refereeStarting('Table', null).body).toBe('Bientôt : Table. / Table starts soon.');
  });

  it('the title of a refused correction: its body is the organiser’s own reason', () => {
    expect(texts.correctionRejectedTitle()).toBe(
      'Demande de correction refusée / Exchange correction rejected',
    );
  });

  it('an approved correction, and the reason a request ends with when its hit was edited', () => {
    expect(texts.sparRequestReceived()).toEqual({
      title: 'Nouvelle demande de spar / New spar request',
      emailSubject: 'Nouvelle demande de spar / New spar request',
      body: 'Ouvrez FightBook pour répondre. / Open FightBook to answer.',
    });
    expect(texts.sparAgreed()).toEqual({
      title: 'Spar accepté / Spar agreed',
      emailSubject: 'Spar accepté / Spar agreed',
      body: 'Votre demande de spar a été acceptée. Elle est dans Mes spars. / Your spar request was accepted. It is in My spars.',
    });
    expect(texts.sparCancelled()).toEqual({
      title: 'Spar annulé / Spar cancelled',
      emailSubject: 'Spar annulé / Spar cancelled',
      body: 'Un spar que vous aviez accepté a été annulé. / A spar you agreed to was cancelled.',
    });
    expect(texts.sparMarkedDone()).toEqual({
      title: 'Un spar a été marqué comme fait / A spar was marked as done',
      emailSubject: 'Un spar a été marqué comme fait / A spar was marked as done',
      body: "Vous pouvez l'annuler jusqu'à deux jours après le jour du spar. / You can undo it until two days after the spar day.",
    });
    expect(texts.sparCallAnswered()).toEqual({
      title: 'Quelqu’un répond présent à votre appel ouvert / Someone is in for your open call',
      emailSubject:
        'Quelqu’un répond présent à votre appel ouvert / Someone is in for your open call',
      body: 'Ouvrez FightBook pour choisir avec qui faire le spar. / Open FightBook to pick who you spar with.',
    });
    expect(texts.sparCallPicked()).toEqual({
      title: 'Votre réponse a été retenue / You were picked',
      emailSubject: 'Votre réponse a été retenue / You were picked',
      body: 'Le spar est dans Mes spars. / The spar is in My spars.',
    });
    expect(texts.sparFlagRaised()).toEqual({
      title: 'Un signalement de sécurité à examiner / A safety report needs a look',
      emailSubject: 'Un signalement de sécurité à examiner / A safety report needs a look',
      body: 'Un combattant a signalé un problème de sécurité sur un spar. / A fighter reported a safety problem on a spar.',
    });
    expect(texts.correctionApproved()).toEqual({
      title: 'Demande de correction approuvée / Exchange correction approved',
      body: 'La correction demandée a été faite. / The correction you asked for was made.',
    });
    expect(texts.correctionHitChanged()).toBe(
      'Un administrateur a modifié cet échange. Refaites une demande si le nouvel échange est faux lui aussi. / An administrator changed this exchange. Ask again if the new exchange is wrong too.',
    );
  });

  it('the reason saved on a request for review that came with none', () => {
    expect(texts.correctionWithNoReason()).toBe('Aucune raison donnée / No reason given');
  });

  it('the reason a request ends with when its bout was put back on the schedule', () => {
    expect(texts.correctionBoutReset()).toBe(
      'Ce combat a été remis à zéro et sera rejoué : votre demande est close. / This bout was reset and will be fought again, so your request was closed.',
    );
  });
});

describe('the notices of a Workshop', () => {
  it('a cancelled Workshop and a place off the waitlist', () => {
    const cancelled = 'Atelier annulé / Workshop cancelled';
    expect(texts.workshopCancelled('Messer', null)).toEqual({
      title: cancelled,
      body: 'Annulé : Messer. / Messer was cancelled.',
      emailSubject: cancelled,
    });
    const confirmed = 'Place en atelier confirmée / Workshop place confirmed';
    expect(texts.waitlistPromoted('Messer', null)).toEqual({
      title: confirmed,
      body: "Vous quittez la liste d'attente : votre place est confirmée pour Messer. / You have been promoted from the waitlist for Messer.",
      emailSubject: confirmed,
    });
  });

  it("names the session's time: a Workshop may run more than once", () => {
    const when = { fr: 'sam. 14 nov., 10:00', en: 'Sat 14 Nov, 10:00' };
    expect(texts.workshopCancelled('Messer', when).body).toBe(
      'Annulé : Messer, sam. 14 nov., 10:00. / Messer on Sat 14 Nov, 10:00 was cancelled.',
    );
    expect(texts.waitlistPromoted('Messer', when).body).toBe(
      "Vous quittez la liste d'attente : votre place est confirmée pour Messer, sam. 14 nov., 10:00. / You have been promoted from the waitlist for Messer on Sat 14 Nov, 10:00.",
    );
  });

  it('a Workshop whose title could not be read is "your workshop", in each language', () => {
    expect(texts.workshopCancelled(null, null).body).toBe(
      'Annulé : votre atelier. / Your workshop was cancelled.',
    );
    expect(texts.waitlistPromoted(null, null).body).toBe(
      "Vous quittez la liste d'attente : votre place est confirmée pour votre atelier. / You have been promoted from the waitlist for Your workshop.",
    );
    expect(texts.workshopStarting(null).body).toBe(
      'Votre atelier commence bientôt. / Your workshop starts soon.',
    );
  });

  it('the "starting soon" alert', () => {
    expect(texts.workshopStarting('Messer')).toEqual({
      title: 'Atelier imminent / Workshop starting soon',
      body: 'Messer commence bientôt. / Messer starts soon.',
    });
  });
});

describe('the notices about the people and organisations a reader follows', () => {
  it('a new Event keeps the names as they are, said once', () => {
    expect(texts.newEvent('Lyon HEMA', 'Open de Lyon', '2026-10-03 · Lyon')).toEqual({
      title: 'Lyon HEMA',
      body: 'Open de Lyon — 2026-10-03 · Lyon',
      emailSubject: 'Lyon HEMA a publié Open de Lyon / Lyon HEMA published Open de Lyon',
    });
    expect(texts.newEvent('Lyon HEMA', 'Open de Lyon', '').body).toBe('Open de Lyon');
  });

  it('an organisation that could not be read is "an organiser", in each language', () => {
    expect(texts.newEvent(null, 'Open de Lyon', '')).toMatchObject({
      title: 'Un organisateur / An organiser',
      emailSubject: 'Un organisateur a publié Open de Lyon / An organiser published Open de Lyon',
    });
  });

  it('a followed Fighter', () => {
    const bout = { fighter: 'Léa Martin', opponent: 'Paul Petit', minutes: 10 };
    expect(texts.followMatch({ ...bout, label: 'Pool A', piste: 'Piste 2' })).toEqual({
      title: 'Un combattant suivi combat bientôt / Followed fighter starting soon',
      body: 'Léa Martin combat dans 10 min - Pool A contre Paul Petit sur Piste 2. / Léa Martin fights in 10 min - Pool A vs Paul Petit on Piste 2.',
    });
    expect(texts.followMatch({ ...bout, fighter: '', label: null, piste: null }).body).toBe(
      'Un combattant suivi combat dans 10 min - Combat contre Paul Petit sur sa piste. / A followed fighter fights in 10 min - Match vs Paul Petit on their piste.',
    );
    expect(
      texts.followMatch({ ...bout, opponent: '', label: 'Pool A', piste: 'Piste 2' }).body,
    ).toBe(
      'Léa Martin combat dans 10 min - Pool A contre un adversaire sur Piste 2. / Léa Martin fights in 10 min - Pool A vs an opponent on Piste 2.',
    );
  });

  it('a followed referee, with or without the bout and the piste', () => {
    const title = 'Un arbitre suivi officie bientôt / Followed referee starting soon';
    expect(texts.followReferee('Marc Roux', 10, 'L1-P1-M1', 'Piste 2')).toEqual({
      title,
      body: 'Marc Roux officie dans 10 min - L1-P1-M1 sur Piste 2. / Marc Roux referees in 10 min - L1-P1-M1 on Piste 2.',
    });
    expect(texts.followReferee('Marc Roux', 10, 'L1-P1-M1', null).body).toBe(
      'Marc Roux officie dans 10 min - L1-P1-M1. / Marc Roux referees in 10 min - L1-P1-M1.',
    );
    expect(texts.followReferee('Marc Roux', 10, null, 'Piste 2').body).toBe(
      'Marc Roux officie dans 10 min sur Piste 2. / Marc Roux referees in 10 min on Piste 2.',
    );
    expect(texts.followReferee('', 10, null, null).body).toBe(
      'Un arbitre suivi officie dans 10 min. / A followed referee referees in 10 min.',
    );
  });

  it('a followed instructor', () => {
    expect(texts.followWorkshop('Messer', 'Anna Weber', 15)).toEqual({
      title:
        "L'atelier d'un instructeur suivi commence bientôt / Followed instructor workshop soon",
      body: 'Messer avec Anna Weber commence dans 15 min. / Messer with Anna Weber starts in 15 min.',
    });
    expect(texts.followWorkshop(null, undefined, 15).body).toBe(
      'Un atelier avec un instructeur suivi commence dans 15 min. / A workshop with A followed instructor starts in 15 min.',
    );
  });
});
