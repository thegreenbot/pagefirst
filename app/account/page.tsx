import Link from "next/link";
import { redirect } from "next/navigation";
import { WorkspaceHeader } from "@/components/workspace-header";
import styles from "@/components/app-home.module.css";
import { isSystemAdmin } from "@/lib/admin/system";
import { query } from "@/lib/db/client";
import { devMockEnabled } from "@/lib/dev/mode";
import { fetchGoogleIdentity } from "@/lib/google/userinfo";
import { editorHomeHref } from "@/lib/http/request-surface";
import { isSampleContext } from "@/lib/service";
import { sessionContext } from "@/lib/store";

export default async function AccountPage() {
  const [context, homeHref] = await Promise.all([sessionContext(), editorHomeHref()]);
  if (devMockEnabled() || isSampleContext(context)) redirect(homeHref);
  const sub = context.actor.sub;
  const email = sub
    ? (await query<{ email: string | null }>("SELECT email FROM users WHERE sub = $1", [sub]))[0]?.email
    : context.googleToken && (await fetchGoogleIdentity(context.googleToken).catch(() => null))?.email;

  return (
    <>
      <WorkspaceHeader mode="account" homeHref={homeHref} />
      <main className={styles.accountPage}>
        <h1>My account</h1>
        <section className={styles.widget} aria-label="Google account">
          <h2>Google account</h2>
          <p>{email ?? "Signed in with Google"}</p>
          <div className={styles.accountActions}>
            <form action="/api/auth/logout" method="post">
              <button type="submit" className={styles.outlineButton}>Log out</button>
            </form>
            {sub ? (
              <form action="/api/auth/disconnect" method="post">
                <button type="submit" className={styles.outlineButton}>Log out everywhere</button>
              </form>
            ) : null}
          </div>
        </section>
        <nav aria-label="Account tools" className={styles.accountTools}>
          {sub ? <Link href="/orgs">Organizations</Link> : null}
          <Link href="/site/speed">Speed report</Link>
          <Link href="/plan">Plan</Link>
          {isSystemAdmin(sub) ? <Link href="/admin/themes">Admin</Link> : null}
          <Link href="/privacy">Privacy</Link>
        </nav>
      </main>
    </>
  );
}
