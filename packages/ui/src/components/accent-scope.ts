'use client';

import { createContext, useContext } from 'react';

/**
 * The accent of the page a dialog is opened from.
 *
 * A dialog is drawn in `<body>`, outside the element that carries `data-accent`, so the colour
 * does not reach it: on the blue `/me` pages it fell back to red (ruling 1521). A React context
 * does cross a portal. The shell that sets `data-accent` gives the same value here, and each
 * dialog puts it on its own root.
 */
const AccentScopeContext = createContext<'personal' | undefined>(undefined);

export const AccentScope = AccentScopeContext.Provider;

export const useAccentScope = () => useContext(AccentScopeContext);
