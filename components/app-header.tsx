import { AppHeaderView, type AppNavigation } from "@/components/app-header-view";
import { isSystemAdmin } from "@/lib/admin/system";
import { devMockEnabled } from "@/lib/dev/mode";
import { googleConfigured } from "@/lib/google/config";
import { getLegacyAccessToken, getSessionSub, serverSessionsEnabled } from "@/lib/session";

type AppHeaderProps = {
  active?: AppNavigation["active"];
  loginHref?: string;
  /** Provide a resolved session when the route has already checked it. */
  sessionSub?: string | null;
  /** Whether a previously verified route is signed in, including legacy sessions. */
  signedIn?: boolean;
};

export async function getAppNavigation({ active, loginHref, sessionSub, signedIn }: AppHeaderProps = {}): Promise<AppNavigation> {
  const sub = sessionSub === undefined ? await getSessionSub().catch(() => null) : sessionSub;
  // Legacy self-hosted installs can sign in without a stored session subject.
  const legacySignIn = !sub && sessionSub === undefined && signedIn === undefined &&
    !serverSessionsEnabled() && googleConfigured() && Boolean(await getLegacyAccessToken());
  const authenticated = signedIn ?? (Boolean(sub) || legacySignIn);
  return {
    active,
    homeHref: "/",
    loginHref: loginHref ?? "/#login",
    signedIn: authenticated,
    admin: authenticated && isSystemAdmin(sub),
    showLogout: authenticated && !devMockEnabled(),
  };
}

export async function AppHeader(props: AppHeaderProps) {
  return <AppHeaderView navigation={await getAppNavigation(props)} />;
}
