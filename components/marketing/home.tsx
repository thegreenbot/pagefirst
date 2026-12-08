import Link from "next/link";
import { editorCtaHref } from "@/lib/http/request-surface";
import { MarketingShell } from "./shell";

const steps = [
  {
    n: "01",
    title: "Open",
    body: "Sign in with Google. Create a page, or open a Doc you already have with the Picker. The grant is drive.file plus identity, so Pagefirst sees the files it created or you picked, not the rest of Drive.",
  },
  {
    n: "02",
    title: "Edit",
    body: "Change the preview in the browser. Words, images, and layout stay in the draft until you commit.",
  },
  {
    n: "03",
    title: "Commit",
    body: "Commit writes the draft back to the Google Doc with a Docs batchUpdate. The Doc stays the source of truth.",
  },
  {
    n: "04",
    title: "Publish",
    body: "Publish uploads a static snapshot. The published site is served on its own hostname, separate from this app.",
  },
];

/** Signed-out landing. No session, no library. */
export async function MarketingHome() {
  const editor = await editorCtaHref();
  const ctaClass = "border border-ink bg-ink px-4 py-2 text-sm text-paper hover:bg-paper hover:text-ink";
  const secondary = "text-sm text-ink-soft underline underline-offset-2 hover:text-ink";
  return (
    <MarketingShell>
      <main>
        <section className="mx-auto max-w-5xl px-5 py-16 sm:py-24">
          <h1 className="max-w-3xl font-serif text-5xl leading-[1.05] tracking-tight text-ink sm:text-6xl">
            Edit a page, commit it to a Google Doc, and publish a static snapshot.
          </h1>
          <p className="mt-6 max-w-2xl text-lg leading-relaxed text-ink-soft">
            For teams who want a designed site, with the Doc as the source of truth.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
            {editor.startsWith("/") ? (
              <Link href={editor} className={ctaClass}>
                Open the editor
              </Link>
            ) : (
              <a href={editor} className={ctaClass}>
                Open the editor
              </a>
            )}
            <Link href="/pricing" className={secondary}>
              Pricing
            </Link>
            <Link href="/docs" className={secondary}>
              Docs
            </Link>
          </div>
        </section>

        <section className="border-t border-rule" aria-labelledby="how-heading">
          <div className="mx-auto max-w-5xl px-5 py-16">
            <h2 id="how-heading" className="font-serif text-3xl tracking-tight">
              How it works
            </h2>
            <ol className="mt-10 grid gap-10 sm:grid-cols-2 lg:grid-cols-4">
              {steps.map((step) => (
                <li key={step.n}>
                  <p className="font-serif text-sm text-green">{step.n}</p>
                  <h3 className="mt-1 font-serif text-xl">{step.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-ink-soft">{step.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="border-t border-rule" aria-labelledby="who-heading">
          <div className="mx-auto max-w-5xl px-5 py-16">
            <h2 id="who-heading" className="font-serif text-3xl tracking-tight">
              Who it is for
            </h2>
            <p className="mt-4 max-w-2xl text-lg leading-relaxed text-ink-soft">
              Teams that already write in Google Docs and want those pages published as a designed site. Pagefirst is not a general-purpose site builder. The author edits a preview, the Doc keeps the words, and publish stores a snapshot.
            </p>
          </div>
        </section>
      </main>
    </MarketingShell>
  );
}
