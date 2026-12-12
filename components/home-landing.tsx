import Image from "next/image";
import Link from "next/link";
import { WorkspaceHeader } from "@/components/workspace-header";
import styles from "./app-home.module.css";

const steps = [
  { icon: "writeIcon", title: "Write in Google Docs", description: "Start a page from a new or existing Google Doc. Your content stays in Drive." },
  { icon: "editIcon", title: "Edit on the page", description: "Change text and rearrange blocks right where they appear on your site." },
  { icon: "publishIcon", title: "Publish to the web", description: "Preview your changes, then publish a fast, static version of your page." },
] as const;

export function HomeLanding({ google, homeHref }: { google?: string; homeHref: string }) {
  const sampleHref = `${homeHref}?demo=1`;
  return (
    <>
      <WorkspaceHeader mode="landing" homeHref={homeHref} />
      <main className={styles.landing}>
        <section className={styles.hero} aria-labelledby="home-heading">
          <div className={styles.heroCopy}>
            <h1 id="home-heading">Your words.<br /><em>Your website.</em></h1>
            <p>Turn Google Docs into a website. Edit pages in place, then publish them from the same workspace.</p>
            <div className={styles.heroActions}>
              <a href="/api/auth/google" className={styles.primaryButton}>Log in with Google <span aria-hidden="true">→</span></a>
              <Link href={sampleHref} className={styles.textLink}>Try a sample <span aria-hidden="true" className={styles.diagonalArrow} /></Link>
            </div>
            {google === "unconfigured" || google === "error" ? (
              <p className={styles.authError} role="alert">
                {google === "unconfigured" ? "Google sign-in is unavailable on this instance. You can still try the sample." : "Google sign-in could not be completed. Please try again."}
              </p>
            ) : null}
          </div>
          <Link href={sampleHref} className={styles.editorShowcase} aria-label="Try the PageFirst editor with a sample site">
            <div className={styles.showcaseWindow} aria-hidden="true">
              <div className={styles.showcaseBar}>
                <span className={styles.windowDots}><i /><i /><i /></span>
                <span>About the studio</span>
                <span className={styles.showcasePublish}>Publish</span>
              </div>
              <div className={styles.showcaseCanvas}>
                <div className={styles.showcaseHeading}>About the studio</div>
                <Image src="/brand/studio-editor.webp" alt="" width={640} height={360} className={styles.showcaseImage} preload />
                <div className={styles.showcaseSelection}>The work, plainly described.<span>Text</span></div>
              </div>
            </div>
          </Link>
        </section>
        <section id="how-it-works" className={styles.steps} aria-label="How PageFirst works">
          {steps.map(({ icon, title, description }) => (
            <div key={title} className={styles.step}>
              <span className={`${styles.stepIcon} ${styles[icon]}`} aria-hidden="true" />
              <h2>{title}</h2>
              <p>{description}</p>
            </div>
          ))}
        </section>
      </main>
      <footer className={styles.footer}>
        <span>PageFirst</span><Link href="/privacy">Privacy</Link>
      </footer>
    </>
  );
}
