'use client';

import { atLeastPlatformRole, type PlatformRole } from '@myclash/types';
import { createContext, use } from 'react';

/** The tier of the reader of the platform console, given by its shell. */
export const PlatformRoleContext = createContext<PlatformRole | null>(null);

/** Whether the reader holds `min` or more. The API asks the same bar: this only hides the button. */
export function useHoldsPlatformRole(min: PlatformRole): boolean {
  return atLeastPlatformRole(use(PlatformRoleContext), min);
}
