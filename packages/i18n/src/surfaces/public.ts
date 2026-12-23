/**
 * The public site's share of the dictionary: `publicApp`, plus the chrome the
 * sign-in and legal pages need.
 *
 * It does NOT include `admin` or `organizer`. It used to, for four stray keys
 * on the league index and one badge — 212KB of JSON for five strings, moved out
 * in the commit before this one.
 */
import { app as enApp } from '../messages/en/app.js';
import { common as enCommon } from '../messages/en/common.js';
import { navigation as enNavigation } from '../messages/en/navigation.js';
import { metadata as enMetadata } from '../messages/en/metadata.js';
import { offline as enOffline } from '../messages/en/offline.js';
import { scoring as enScoring } from '../messages/en/scoring.js';
import { test as enTest } from '../messages/en/test.js';
import { statusHelp as enStatusHelp } from '../messages/en/statusHelp.js';
import { actions as enActions } from '../messages/en/actions.js';
import { auth as enAuth } from '../messages/en/auth.js';
import { legal as enLegal } from '../messages/en/legal.js';
import { tv as enTv } from '../messages/en/tv.js';
import { publicApp as enPublicApp } from '../messages/en/publicApp.js';
import { app as frApp } from '../messages/fr/app.js';
import { common as frCommon } from '../messages/fr/common.js';
import { navigation as frNavigation } from '../messages/fr/navigation.js';
import { metadata as frMetadata } from '../messages/fr/metadata.js';
import { offline as frOffline } from '../messages/fr/offline.js';
import { scoring as frScoring } from '../messages/fr/scoring.js';
import { test as frTest } from '../messages/fr/test.js';
import { statusHelp as frStatusHelp } from '../messages/fr/statusHelp.js';
import { actions as frActions } from '../messages/fr/actions.js';
import { auth as frAuth } from '../messages/fr/auth.js';
import { legal as frLegal } from '../messages/fr/legal.js';
import { tv as frTv } from '../messages/fr/tv.js';
import { publicApp as frPublicApp } from '../messages/fr/publicApp.js';

// Typed by name, not inferred (see messages/en/index.ts).
export const messages: {
  readonly en: {
    readonly app: typeof enApp;
    readonly common: typeof enCommon;
    readonly navigation: typeof enNavigation;
    readonly metadata: typeof enMetadata;
    readonly offline: typeof enOffline;
    readonly scoring: typeof enScoring;
    readonly test: typeof enTest;
    readonly statusHelp: typeof enStatusHelp;
    readonly actions: typeof enActions;
    readonly auth: typeof enAuth;
    readonly legal: typeof enLegal;
    readonly tv: typeof enTv;
    readonly publicApp: typeof enPublicApp;
  };
  readonly fr: {
    readonly app: typeof frApp;
    readonly common: typeof frCommon;
    readonly navigation: typeof frNavigation;
    readonly metadata: typeof frMetadata;
    readonly offline: typeof frOffline;
    readonly scoring: typeof frScoring;
    readonly test: typeof frTest;
    readonly statusHelp: typeof frStatusHelp;
    readonly actions: typeof frActions;
    readonly auth: typeof frAuth;
    readonly legal: typeof frLegal;
    readonly tv: typeof frTv;
    readonly publicApp: typeof frPublicApp;
  };
} = {
  en: {
    app: enApp,
    common: enCommon,
    navigation: enNavigation,
    metadata: enMetadata,
    offline: enOffline,
    scoring: enScoring,
    test: enTest,
    statusHelp: enStatusHelp,
    actions: enActions,
    auth: enAuth,
    legal: enLegal,
    tv: enTv,
    publicApp: enPublicApp,
  },
  fr: {
    app: frApp,
    common: frCommon,
    navigation: frNavigation,
    metadata: frMetadata,
    offline: frOffline,
    scoring: frScoring,
    test: frTest,
    statusHelp: frStatusHelp,
    actions: frActions,
    auth: frAuth,
    legal: frLegal,
    tv: frTv,
    publicApp: frPublicApp,
  },
};
