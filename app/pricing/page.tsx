import type { Metadata } from "next";
import { MarketingShell } from "@/components/marketing/shell";
import { canonicalUrl } from "@/lib/http/hosts";
import { HOSTED_CONTACT, pricingRows } from "@/lib/marketing/pricing";

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: "Pricing · Pagefirst",
    description: "Pagefirst plans. Prices and publish limits are not set yet.",
    alternates: { canonical: canonicalUrl("/pricing") },
  };
}

export default function PricingPage() {
  const rows = pricingRows();
  return (
    <MarketingShell>
      <main className="mx-auto max-w-5xl px-5 py-16">
        <h1 className="font-serif text-5xl tracking-tight text-ink">Pricing</h1>
        <p className="mt-4 max-w-2xl text-lg leading-relaxed text-ink-soft">
          The hosted service has four plans. Prices and publish limits are not set yet. Nothing on this page is a quote.
        </p>
        <div className="mt-10 overflow-x-auto border border-rule">
          <table className="w-full min-w-[40rem] border-collapse text-left text-sm">
            <caption className="sr-only">Pagefirst plans. Prices are to be announced.</caption>
            <thead className="bg-paper-2 text-xs uppercase tracking-[0.12em] text-ink-soft">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">
                  Plan
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Price
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Included on the hosted service
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-t border-rule align-top">
                  <th scope="row" className="px-4 py-4 font-serif text-xl font-normal text-ink">
                    {row.name}
                    <span className="mt-1 block font-sans text-sm text-ink-soft">{row.blurb}</span>
                  </th>
                  <td className="px-4 py-4 text-ink">{row.price}</td>
                  <td className="px-4 py-4 text-ink-soft">
                    {row.features.length === 0 ? "The editor, commit, and publish." : row.features.join(", ") + "."}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-8 max-w-2xl leading-relaxed text-ink-soft">
          A self-hosted instance does not use these gates. To talk about the hosted plans,{" "}
          <a className="text-green underline underline-offset-2" href={`mailto:${HOSTED_CONTACT}`}>
            contact us
          </a>
          .
        </p>
      </main>
    </MarketingShell>
  );
}
