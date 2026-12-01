# Pagefirst terms framework (draft for counsel)

This note explains the structure behind `/terms`. It is **not** legal advice. Have qualified counsel review before treating the live Terms as final—especially governing law, entity name, paid-plan language, and DMCA/notice contacts.

## Goals

1. Set clear **acceptable use** for a product that publishes user-controlled web pages from Google Docs.
2. Align with the existing **Privacy policy** (`/privacy`) and Google API Limited Use commitments.
3. Keep the public page readable (same tone as privacy): short sections, product-specific facts, no marketing filler.
4. Leave hooks for a later **enterprise agreement** without forcing one on free/self-serve users.

## Document map

| Section (live Terms) | Why it is here |
| --- | --- |
| Acceptance / org authority | Standard formation; orgs already exist in product |
| Service description | Scope: edit → commit → publish; third-party dependency |
| Accounts | Google OAuth reality; revoke path |
| Your content | User owns Docs; limited ops license; publish = public |
| Acceptable use | Illegal content, abuse, security, Google ToS, scraping, resale |
| Third parties | Google / Cloudflare / Vercel boundary |
| IP / feedback | Protect product; OSS pointer |
| Disclaimer / liability / indemnity | SaaS baseline; dollar floor for unpaid use |
| Suspension | Abuse and risk response |
| Changes / general / contact | Amendment + GitHub issues until support email exists |

## Open items for counsel / William

- [ ] Legal entity name and address (replace “maintainers” where needed).
- [ ] Governing law and venue (placeholder left in §12 of the live page).
- [ ] Monitored support email (also needed for Google branding / privacy).
- [ ] DMCA or copyright agent designation if required for US hosting.
- [ ] Paid plan / SLA addendum when billing ships.
- [ ] Whether published sites need a separate Acceptable Use Policy (AUP) linked from the Worker.

## Related product surfaces

- Live page: `app/terms/page.tsx` → `https://pagefirst.io/terms` (after deploy).
- Privacy: `app/privacy/page.tsx`.
- Footer version stamp: `components/site-footer.tsx` + `lib/app-version.ts` (semver from `package.json`, optional deploy SHA).

## Versioning the Terms

Bump the **Effective** / **Last updated** dates on the page when material obligations change. Keep this framework note in sync when sections are added or removed.
