import type { Metadata } from "next";
import { headers } from "next/headers";
import { PageEditor } from "@/components/editor/page-editor";
import { editorHomeHref } from "@/lib/http/request-surface";
import { aboutFixture } from "@/lib/page/fixture";
import { getLegacyAccessToken, getSessionSub, serverSessionsEnabled } from "@/lib/session";
import { getBundledThemes, getDefaultTheme } from "@/lib/theme/package";

export const metadata: Metadata = { title: "Sandbox | Pagefirst", robots: { index: false, follow: false } };

export default async function SandboxPage() {
  const [requestHeaders, homeHref, sessionSub] = await Promise.all([
    headers(),
    editorHomeHref(),
    getSessionSub({ readOnly: true }),
  ]);
  const signedIn = Boolean(sessionSub || (!serverSessionsEnabled() && await getLegacyAccessToken()));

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
      homeHref={homeHref}
    />
  );
}
