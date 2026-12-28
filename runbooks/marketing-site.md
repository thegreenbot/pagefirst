# Editing the marketing site (pagefirst.io)

`pagefirst.io` serves the published site `site_pagefirst` (#301, #309, #355).

## Why it was not editable

`site_pagefirst` was created by the operator bootstrap (`publishMarketingSite()`): code seeds in `lib/marketing/pages.ts` written straight to R2, with `hosts/pagefirst.io` pointing at it. It had no row in the `sites` table, which only holds sites owned by an account, so no signed-in user could open it in `app.pagefirst.io`.

## Give it an owner

A system administrator (listed in `PAGEFIRST_SYSTEM_ADMINS`) calls, while signed in to the app:

```
POST /api/admin/marketing-owner
{}                       # makes the caller the owner
{ "sub": "<google id>" }  # or another account
```

The response says whether the site row was created and who owned it before. Audited as `admin.marketing_owner`. After this, the owner's site is `site_pagefirst`: create or open Docs in the app and publish them, and they serve on pagefirst.io at the page path. Other editors are added as members of the owner's organization. Any other account still cannot reach `site_pagefirst`.

An owner who already had a personal site keeps its pages published, but the app now works on `site_pagefirst`.

## After binding

Bind a Google Drive folder on `/sites/site_pagefirst/pages`, then seed `/`, `/pricing` and `/docs` into that folder:

```
POST /api/admin/marketing-seed
{}
```

The marketing site owner runs this once, signed in, with a live `drive.file` token. The call is idempotent per path. After `site_pages` rows exist, `publishMarketingSite()` still writes `hosts/` records but skips any path that already has a Drive-backed row, so deploys do not overwrite live edits. `/privacy` and `/terms` remain Next pages.
