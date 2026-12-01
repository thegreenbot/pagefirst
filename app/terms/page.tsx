import type { Metadata } from "next";
import Link from "next/link";
import { SiteFooter } from "@/components/site-footer";

export const metadata: Metadata = {
  title: "Terms of use · Pagefirst",
  description:
    "Terms of use for Pagefirst: acceptable use, accounts, published content, and service limits.",
};

const updated = "1 December 2026";
const effective = "1 December 2026";

export default function TermsPage() {
  return (
    <>
      <main className="mx-auto max-w-2xl px-6 py-12 leading-relaxed">
        <p>
          <Link href="/" className="underline">
            Pagefirst
          </Link>
        </p>
        <h1 className="mt-6 text-3xl font-semibold">Terms of use</h1>
        <p className="mt-2 text-sm opacity-70">
          Effective {effective}. Last updated {updated}.
        </p>

        <p className="mt-6">
          These Terms of Use (&quot;Terms&quot;) govern access to and use of Pagefirst (the
          &quot;Service&quot;), including pagefirst.io and related apps, APIs, and published
          sites we host for you. By creating an account, signing in with Google, or using the
          Service, you agree to these Terms. If you use Pagefirst on behalf of an organization,
          you confirm you have authority to bind that organization, and &quot;you&quot; includes
          that organization.
        </p>
        <p className="mt-4">
          Our{" "}
          <Link href="/privacy" className="underline">
            Privacy policy
          </Link>{" "}
          explains how we handle personal data and Google user data. It is part of how we operate
          the Service; if there is a conflict about privacy practices, the Privacy policy
          controls for that topic.
        </p>

        <h2 className="mt-8 text-xl font-semibold">1. The Service</h2>
        <p className="mt-2">
          Pagefirst lets you write a web page in a Google Doc, edit a preview, commit changes back
          to that Doc, and publish a static snapshot. Features may include organizations, themes,
          domains, and related tooling. We may change, suspend, or discontinue features with
          reasonable notice when practical. The Service depends on third parties (including Google,
          hosting, and CDN providers); outages or policy changes on their side can affect Pagefirst.
        </p>

        <h2 className="mt-8 text-xl font-semibold">2. Accounts and eligibility</h2>
        <ul className="mt-2 list-disc space-y-1 pl-6">
          <li>You sign in with Google. You must keep your Google account secure and under your control.</li>
          <li>You must be able to form a binding contract where you live. Do not use the Service if applicable law forbids it.</li>
          <li>
            You are responsible for activity under your account, including actions by people you
            invite to an organization or Doc you connected.
          </li>
          <li>
            You may revoke Pagefirst&apos;s Google access at any time in{" "}
            <a className="underline" href="https://myaccount.google.com/permissions">
              Google Account permissions
            </a>
            . Revoking access may stop commit and publish until you reconnect.
          </li>
        </ul>

        <h2 className="mt-8 text-xl font-semibold">3. Your content</h2>
        <p className="mt-2">
          You retain ownership of content in your Google Docs and of material you upload for
          publishing (&quot;Your Content&quot;). You grant Pagefirst a limited license to host,
          process, transmit, and display Your Content solely to operate the Service for you—for
          example reading a Doc you open, writing commits you request, generating previews, and
          publishing snapshots you choose to make public.
        </p>
        <p className="mt-2">
          Published pages are public at their URL unless you unpublish or otherwise restrict them
          through features we provide. You are solely responsible for Your Content and for any
          consequences of publishing it.
        </p>

        <h2 className="mt-8 text-xl font-semibold">4. Acceptable use</h2>
        <p className="mt-2">You may use Pagefirst only for lawful purposes. You agree not to:</p>
        <ul className="mt-2 list-disc space-y-1 pl-6">
          <li>
            Publish or store illegal content, including child sexual abuse material, content that
            exploits or endangers minors, or content that infringes others&apos; intellectual
            property, privacy, or publicity rights.
          </li>
          <li>
            Use the Service to harass, threaten, defame, or incite violence; to distribute malware,
            phishing, or scam material; or to run spam or deceptive campaigns.
          </li>
          <li>
            Attempt unauthorized access to the Service, other users&apos; accounts or Docs, or
            related systems; probe or overload infrastructure beyond normal use; or bypass rate
            limits, authentication, or security controls.
          </li>
          <li>
            Misrepresent your identity or affiliation, impersonate others, or use Pagefirst to
            violate Google&apos;s terms or API policies.
          </li>
          <li>
            Scrape, harvest, or bulk-export data from Pagefirst or other users except through
            documented interfaces we expressly allow for your own content.
          </li>
          <li>
            Resell, sublicense, or provide the Service to third parties as your own product without
            our written agreement (enterprise or partner terms may apply separately).
          </li>
        </ul>
        <p className="mt-2">
          We may investigate suspected abuse, remove published material, suspend accounts, or
          involve law enforcement when we reasonably believe these Terms or the law require it.
        </p>

        <h2 className="mt-8 text-xl font-semibold">5. Third-party services</h2>
        <p className="mt-2">
          Google Docs remain under Google&apos;s terms. Cloudflare, Vercel, and other providers we
          use have their own terms. Pagefirst is not responsible for third-party products, and your
          use of them may be required to get full value from the Service.
        </p>

        <h2 className="mt-8 text-xl font-semibold">6. Intellectual property</h2>
        <p className="mt-2">
          Pagefirst software, branding, documentation, and site design are owned by the project
          maintainers and licensors. Open-source components are offered under their respective
          licenses (see the repository). These Terms do not transfer ownership of Pagefirst to you.
          Feedback you send may be used to improve the Service without obligation to you.
        </p>

        <h2 className="mt-8 text-xl font-semibold">7. Disclaimer of warranties</h2>
        <p className="mt-2">
          THE SERVICE IS PROVIDED &quot;AS IS&quot; AND &quot;AS AVAILABLE.&quot; TO THE MAXIMUM
          EXTENT PERMITTED BY LAW, WE DISCLAIM ALL WARRANTIES, EXPRESS OR IMPLIED, INCLUDING
          MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, AND NON-INFRINGEMENT. We do not warrant
          that the Service will be uninterrupted, error-free, or that Docs, commits, or publishes
          will succeed in every case.
        </p>

        <h2 className="mt-8 text-xl font-semibold">8. Limitation of liability</h2>
        <p className="mt-2">
          TO THE MAXIMUM EXTENT PERMITTED BY LAW, PAGEFIRST AND ITS MAINTAINERS, SUPPLIERS, AND
          AFFILIATES ARE NOT LIABLE FOR INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, EXEMPLARY, OR
          PUNITIVE DAMAGES, OR FOR LOST PROFITS, REVENUE, DATA, OR GOODWILL, ARISING FROM YOUR USE
          OF THE SERVICE. OUR TOTAL LIABILITY FOR ANY CLAIM RELATING TO THE SERVICE IS LIMITED TO THE
          GREATER OF (A) THE AMOUNTS YOU PAID US FOR THE SERVICE IN THE TWELVE MONTHS BEFORE THE
          CLAIM OR (B) ONE HUNDRED U.S. DOLLARS (US$100), IF YOU HAVE NOT PAID US.
        </p>
        <p className="mt-2">
          Some jurisdictions do not allow certain limitations; in those places, our liability is
          limited to the fullest extent allowed.
        </p>

        <h2 className="mt-8 text-xl font-semibold">9. Indemnity</h2>
        <p className="mt-2">
          You will defend and indemnify Pagefirst and its maintainers against claims, damages, and
          expenses (including reasonable legal fees) arising from Your Content, your use of the
          Service, or your breach of these Terms, to the extent permitted by law.
        </p>

        <h2 className="mt-8 text-xl font-semibold">10. Suspension and termination</h2>
        <p className="mt-2">
          You may stop using Pagefirst at any time and revoke Google access. We may suspend or
          terminate access if you violate these Terms, create risk or legal exposure for us or
          others, or if we discontinue the Service. Provisions that by nature should survive
          (including ownership, acceptable use, disclaimers, liability limits, and indemnity)
          survive termination.
        </p>

        <h2 className="mt-8 text-xl font-semibold">11. Changes</h2>
        <p className="mt-2">
          We may update these Terms by posting a revised page and changing the dates above.
          Material changes will be highlighted when practical. Continued use after the effective
          date constitutes acceptance of the updated Terms, except where applicable law requires
          additional consent.
        </p>

        <h2 className="mt-8 text-xl font-semibold">12. General</h2>
        <p className="mt-2">
          These Terms are the agreement between you and the Pagefirst maintainers for the Service,
          unless a separate written enterprise agreement says otherwise. If a provision is
          unenforceable, the rest remains in effect. Failure to enforce a provision is not a waiver.
          You may not assign these Terms without our consent; we may assign them in connection with
          a reorganization or sale of assets related to the Service.
        </p>
        <p className="mt-2">
          Governing law and venue will be the laws and courts applicable to the maintainers&apos;
          principal place of business, unless mandatory local consumer law requires otherwise. We
          will state a concrete jurisdiction here once entity and counsel details are finalized.
        </p>

        <h2 className="mt-8 text-xl font-semibold">13. Contact</h2>
        <p className="mt-2">
          Questions about these Terms can be raised as an issue at{" "}
          <a className="underline" href="https://github.com/thegreenbot/pagefirst/issues">
            github.com/thegreenbot/pagefirst
          </a>
          .
        </p>
      </main>
      <SiteFooter className="mt-8" />
    </>
  );
}
