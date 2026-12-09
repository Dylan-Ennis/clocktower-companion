'use client';

import { useLayoutEffect, useState } from 'react';

/**
 * "Working on it" for a button that leads to another page. Next.js keeps a page's state when you
 * leave it (Activity), so a plain useState would still be true when you come back, leaving the
 * button greyed out. This one resets as the page is hidden.
 */
export function useBusy(): [boolean, (busy: boolean) => void] {
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => () => setBusy(false), []);
  return [busy, setBusy];
}
