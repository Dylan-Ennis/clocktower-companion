const ICON_SCRIPTS = new Set(['trouble-brewing', 'bad-moon-rising', 'sects-and-violets']);

/** A role fragment selects a view inside the script's public sprite without a role-specific request. */
export function roleIconUrl(scriptId: string, roleId: string): string | undefined {
  if (!ICON_SCRIPTS.has(scriptId)) return undefined;
  return `/role-icons/${scriptId}.svg#${encodeURIComponent(roleId)}`;
}
