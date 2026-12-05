export const APP_ICON_THEMES = ['default', 'christmas'] as const;
export type AppIconTheme = (typeof APP_ICON_THEMES)[number];

/**
 * Home Screen app icon theme (kept on the permanent rugged 'default' emblem
 * so iOS users never get stuck with an expired holiday icon).
 * Override via NEXT_PUBLIC_APP_ICON_THEME if needed.
 */
export const DEFAULT_APP_ICON_THEME: AppIconTheme = 'default';

/**
 * In-app seasonal intro theme — updates instantaneously for 100% of iOS &
 * Android users without redownloading the Home Screen shortcut.
 * Switch between 'default' and 'christmas' here or via NEXT_PUBLIC_INTRO_THEME.
 */
export const DEFAULT_INTRO_THEME: AppIconTheme = 'christmas';

export function resolveIntroTheme(override?: string | null): AppIconTheme {
  const raw = (
    override ??
    process.env.NEXT_PUBLIC_INTRO_THEME ??
    DEFAULT_INTRO_THEME
  )
    .trim()
    .toLowerCase();

  return (APP_ICON_THEMES as readonly string[]).includes(raw)
    ? (raw as AppIconTheme)
    : DEFAULT_INTRO_THEME;
}

export function resolveAppIconTheme(
  override?: string | null,
): AppIconTheme {
  const raw = (
    override ??
    process.env.NEXT_PUBLIC_APP_ICON_THEME ??
    DEFAULT_APP_ICON_THEME
  )
    .trim()
    .toLowerCase();

  return (APP_ICON_THEMES as readonly string[]).includes(raw)
    ? (raw as AppIconTheme)
    : DEFAULT_APP_ICON_THEME;
}

export interface AppIconSet {
  theme: AppIconTheme;
  appleTouch: string;
  icon192: string;
  icon512: string;
  icon512Maskable: string;
  favicon32: string;
}

export function getAppIconSet(override?: string | null): AppIconSet {
  const theme = resolveAppIconTheme(override);
  const v = `?v=${theme}`;
  return {
    theme,
    appleTouch: `/icons/${theme}/apple-touch-icon.png${v}`,
    icon192: `/icons/${theme}/icon-192.png${v}`,
    icon512: `/icons/${theme}/icon-512.png${v}`,
    icon512Maskable: `/icons/${theme}/icon-512-maskable.png${v}`,
    favicon32: `/icons/${theme}/icon-32.png${v}`,
  };
}
