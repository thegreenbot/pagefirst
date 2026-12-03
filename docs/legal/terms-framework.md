# Pagefirst terms framework (draft for counsel)

This note explains the structure behind `/terms`. It is **not** legal advice. Have qualified counsel review before treating the live Terms as final.

**Operator:** Salt and Light Labs LLC (North Carolina LLC)  
**Contact / DMCA agent email:** help@pagefirst.io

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
| Copyright / DMCA | Takedown + counter-notice path; repeat-infringer policy; agent email |
| Third parties | Google / Cloudflare / Vercel boundary |
| IP / feedback | Protect product; OSS pointer |
| Disclaimer / liability / indemnity | SaaS baseline; dollar floor for unpaid use |
| Suspension | Abuse and risk response |
| Changes | Amendment by posting |
| Governing law / venue | North Carolina; Wake County state courts; EDNC federal |
| Contact | help@pagefirst.io (+ GitHub issues) |

## Open items for counsel / William

- [x] Legal entity name: Salt and Light Labs LLC (NC LLC).
- [x] Contact email: help@pagefirst.io (Terms + privacy).
- [x] Governing law: North Carolina; venue Wake County state courts / U.S. District Court for the Eastern District of North Carolina.
- [ ] Physical / mailing address for the LLC (and for DMCA agent directory if required beyond email).
- [ ] **Register the DMCA designated agent** with the [U.S. Copyright Office](https://www.copyright.gov/dmca-directory/) (agent contact currently listed as help@pagefirst.io in the Terms; registration still outstanding).
- [ ] Confirm help@pagefirst.io is monitored and listed under Google OAuth branding support email.
- [ ] Paid plan / SLA addendum when billing ships.
- [ ] Whether published sites need a separate Acceptable Use Policy (AUP) linked from the Worker.
- [ ] Counsel pass on liability cap, indemnity, and consumer-protection carve-outs.

## Related product surfaces

- Live page: `app/terms/page.tsx` → `https://pagefirst.io/terms` (after deploy).
- Privacy: `app/privacy/page.tsx`.
- Footer version stamp: `components/site-footer.tsx` + `lib/app-version.ts` (semver from `package.json`, optional deploy SHA).

## Versioning the Terms

Bump the **Effective** / **Last updated** dates on the page when material obligations change. Keep this framework note in sync when sections are added or removed.
