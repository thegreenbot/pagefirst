import { getAppVersion } from "@/lib/app-version";

/**
 * Shared app chrome footer: legal links pointing at the dogfooded public site
 * and a version stamp like other SaaS products (semver from package.json, optional deploy commit).
 */
export function SiteFooter({ className = "" }: { className?: string }) {
  const { label, version, commit } = getAppVersion();
  const title = commit ? `Pagefirst v${version} (${commit})` : `Pagefirst v${version}`;

  return (
    <footer
      className={`border-t border-rule bg-paper ${className}`.trim()}
      aria-label="Site"
    >
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-4 text-sm text-ink-soft">
        <nav className="flex flex-wrap gap-x-4 gap-y-1" aria-label="Legal">
          <a href="https://pagefirst.io/privacy" className="hover:text-ink">
            Privacy
          </a>
          <a href="https://pagefirst.io/terms" className="hover:text-ink">
            Terms
          </a>
        </nav>
        <p className="font-mono text-xs tracking-tight text-ink-soft" title={title}>
          <span className="sr-only">Version </span>
          {label}
        </p>
      </div>
    </footer>
  );
}
