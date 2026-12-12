import Link from "next/link";
import { BrandLink } from "@/components/brand-link";
import { devMockEnabled } from "@/lib/dev/mode";
import styles from "./app-home.module.css";

export function WorkspaceHeader({ mode, homeHref }: { mode: "landing" | "sample" | "dashboard" | "account"; homeHref: string }) {
  const publicHome = mode === "landing";
  const home = mode === "sample" ? `${homeHref}?demo=1` : homeHref;

  return (
    <header className={styles.header}>
      <div className={styles.headerInner}>
        <BrandLink href={home} className={styles.brand} />
        <nav aria-label="Main navigation" className={styles.nav}>
          {publicHome ? (
            <>
              <a href="#how-it-works" className={styles.navLink}>How it works</a>
              <a href="/api/auth/google" className={styles.outlineButton}>Log in</a>
            </>
          ) : (
            <>
              <Link href={home} className={styles.navLink} aria-current={mode !== "account" ? "page" : undefined}>Home</Link>
              <Link href={`${home}#sites`} className={styles.navLink}>Sites</Link>
              {mode === "sample" ? (
                <Link href={homeHref} className={styles.outlineButton}>Exit sample</Link>
              ) : devMockEnabled() ? null : (
                <details className={styles.accountMenu}>
                  <summary className={styles.outlineButton}>
                    Account <span aria-hidden="true" className={styles.chevron} />
                  </summary>
                  <div className={styles.accountOptions}>
                    <Link href="/account" aria-current={mode === "account" ? "page" : undefined}>My account</Link>
                    <form action="/api/auth/logout" method="post">
                      <button type="submit">Log out</button>
                    </form>
                  </div>
                </details>
              )}
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
