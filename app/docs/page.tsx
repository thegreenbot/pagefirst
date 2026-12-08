import type { Metadata } from "next";
import { MarketingShell } from "@/components/marketing/shell";
import { canonicalUrl } from "@/lib/http/hosts";
import { editorCtaHref } from "@/lib/http/request-surface";

const REPO = "https://github.com/thegreenbot/pagefirst";

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: "Docs · Pagefirst",
    description: "What Pagefirst does, and how to start on the hosted service.",
    alternates: { canonical: canonicalUrl("/docs") },
  };
}

export default async function DocsPage() {
  const editor = await editorCtaHref();
  return (
    <MarketingShell>
      <main className="mx-auto max-w-2xl px-5 py-16 leading-relaxed">
        <h1 className="font-serif text-5xl tracking-tight text-ink">Docs</h1>
        <p className="mt-4 text-lg text-ink-soft">
          Pagefirst edits a page in the browser, commits that page to a Google Doc, and publishes a static snapshot.
        </p>

        <h2 className="mt-12 font-serif text-2xl tracking-tight">Getting started on the hosted service</h2>
        <ol className="mt-4 list-decimal space-y-3 pl-5 text-ink-soft">
          <li>
            <a className="text-green underline underline-offset-2" href={editor}>
              Open the editor
            </a>{" "}
            and sign in with Google.
          </li>
          <li>Create a page, or open an existing Doc with the Picker. Pagefirst only sees files it created or you picked.</li>
          <li>Edit the preview. Commit writes the Google Doc. Publish uploads a static snapshot to the site address.</li>
        </ol>

        <h2 className="mt-12 font-serif text-2xl tracking-tight">Edit, commit, publish</h2>
        <p className="mt-4 text-ink-soft">
          The preview is a draft. Commit sends the changes as a Docs <code>batchUpdate</code>, and the Doc remains the source of truth. Publish renders that revision and stores HTML, CSS, and images for the public site. Published sites are served on their own hostnames, not on this site.
        </p>

        <h2 className="mt-12 font-serif text-2xl tracking-tight">More in the repository</h2>
        <ul className="mt-4 list-disc space-y-2 pl-5 text-ink-soft">
          <li>
            <a className="text-green underline underline-offset-2" href={`${REPO}/blob/main/README.md`}>
              README
            </a>
            , including local development and the environment variables.
          </li>
          <li>
            <a className="text-green underline underline-offset-2" href={`${REPO}/blob/main/docs/mcp.md`}>
              MCP
            </a>
            : agents can create, edit, and publish pages at <code>/api/mcp</code>.
          </li>
          <li>
            <a className="text-green underline underline-offset-2" href={`${REPO}/blob/main/README.md#self-hosting`}>
              Self-hosting
            </a>{" "}
            is outlined in the README. Operator runbooks are not published here.
          </li>
        </ul>
      </main>
    </MarketingShell>
  );
}
