/**
 * The whole French dictionary, composed from one module per namespace.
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
import { recap } from './recap.js';
import { replay } from './replay.js';

// Typed by name, as in en/index.ts.
export const fr: {
  readonly app: typeof app;
  readonly publicApp: typeof publicApp;
  readonly metadata: typeof metadata;
  readonly actions: typeof actions;
  readonly common: typeof common & { readonly rulesChange: typeof rulesChange };
  readonly navigation: typeof navigation;
  readonly offline: typeof offline;
  readonly scoring: typeof scoring;
  readonly pad: typeof pad;
  readonly auth: typeof auth;
  readonly legal: typeof legal;
  readonly admin: typeof admin;
  readonly leagueWorkspace: typeof leagueWorkspace;
  readonly statusHelp: typeof statusHelp;
  readonly organizer: typeof organizer;
  readonly notices: typeof notices;
  readonly queryAnswers: typeof queryAnswers;
  readonly chatNotes: typeof chatNotes;
  readonly test: typeof test;
  readonly tv: typeof tv;
  readonly recap: typeof recap;
  readonly replay: typeof replay;
} = {
  app,
  publicApp,
  metadata,
  actions,
  // Composed here, as in en/index.ts (see rules-change.ts).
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
  recap,
  replay,
};
