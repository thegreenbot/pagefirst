import type { Metadata } from "next";
import { headers } from "next/headers";
import { PageEditor } from "@/components/editor/page-editor";
import { getAppNavigation } from "@/components/app-header";
import { aboutFixture } from "@/lib/page/fixture";
import { getLegacyAccessToken, getSessionSub, serverSessionsEnabled } from "@/lib/session";
import { getBundledThemes, getDefaultTheme } from "@/lib/theme/package";

export const metadata: Metadata = { title: "Sandbox | Pagefirst", robots: { index: false, follow: false } };

export default async function SandboxPage() {
  const [requestHeaders, sessionSub] = await Promise.all([
    headers(),
    getSessionSub({ readOnly: true }),
  ]);
  const signedIn = Boolean(sessionSub || (!serverSessionsEnabled() && await getLegacyAccessToken()));
  const navigation = await getAppNavigation({ active: "sandbox", sessionSub, signedIn });

  return (
    <PageEditor
      mode="sandbox"
      initial={aboutFixture()}
      sample={false}
      sandboxSignedIn={signedIn}
      theme={getDefaultTheme()}
      sandboxThemes={getBundledThemes()}
      siteConfig={null}
      presentation={null}
      nonce={requestHeaders.get("x-nonce") ?? ""}
      navigation={navigation}
    />
  );
}
