export const APP_ICON_THEMES = ['default', 'christmas'] as const;
export type AppIconTheme = (typeof APP_ICON_THEMES)[number];

/**
 * Default seasonal icon theme when NEXT_PUBLIC_APP_ICON_THEME is not set.
 * Switch between 'default' (main branded icon) and 'christmas' (seasonal)
 * here or via the NEXT_PUBLIC_APP_ICON_THEME environment variable in Vercel.
 */
export const DEFAULT_APP_ICON_THEME: AppIconTheme = 'christmas';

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
