/**
 * The whole English dictionary, composed from one module per namespace.
 *
 * Importing THIS pulls every namespace. That is right for the server, for the
 * package's own tests and for anything that walks the tree — and wrong for a
 * browser bundle, which is what the per-surface entries in src/surfaces/ are
 * for. A client module that imports the composed root ships every namespace
 * in both locales, which is the ~181KB the split exists to stop.
 */
import { app } from './app.js';
import { publicApp } from './publicApp.js';
import { metadata } from './metadata.js';
import { actions } from './actions.js';
import { common } from './common.js';
import { rulesChange } from './rules-change.js';
import { navigation } from './navigation.js';
import { offline } from './offline.js';
import { scoring } from './scoring.js';
import { pad } from './pad.js';
import { auth } from './auth.js';
import { legal } from './legal.js';
import { admin } from './admin.js';
import { leagueWorkspace } from './leagueWorkspace.js';
import { statusHelp } from './statusHelp.js';
import { organizer } from './organizer.js';
import { notices } from './notices.js';
import { queryAnswers } from './queryAnswers.js';
import { chatNotes } from './chatNotes.js';
import { test } from './test.js';
import { tv } from './tv.js';

export const en = {
  app,
  publicApp,
  metadata,
  actions,
  // `rulesChange` is composed here and in the admin surface, not in common.ts: the public and staff
  // surfaces import common.ts, and no browser of theirs reads these lines (see rules-change.ts).
  common: { ...common, rulesChange },
  navigation,
  offline,
  scoring,
  pad,
  auth,
  legal,
  admin,
  leagueWorkspace,
  statusHelp,
  organizer,
  notices,
  queryAnswers,
  chatNotes,
  test,
  tv,
} as const;
