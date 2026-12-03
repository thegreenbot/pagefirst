import type { ThemePackage } from "@/lib/theme/package";

/** A theme the dev banner can switch to. No filesystem paths: the browser only sees names. */
export type DevThemeSummary = {
  /** Theme directory id (`default`, `editorial`, or `external`). Stable when theme.json fails to parse. */
  key: string;
  name: string;
  version: string | null;
  templates: { name: string; label: string }[];
  error: string | null;
};

/**
 * Disk themes for one dev-mock read (#266). `theme` is null when the active
 * package failed to parse; `error` is then the parse or manifest message.
 * When the package loaded but submission checks failed, both are set.
 */
export type DevThemeSnapshot = {
  revision: string;
  themes: DevThemeSummary[];
  activeKey: string | null;
  template: string;
  error: string | null;
  theme: ThemePackage | null;
};

/**
 * Passed from the editor page into the client. The package itself rides on the
 * existing `theme` prop when `loaded` is true, so it is not serialized twice.
 */
export type DevThemeSeed = Omit<DevThemeSnapshot, "theme"> & { loaded: boolean };
