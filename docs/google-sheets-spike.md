# Google Sheets spike setup (#318)

This runbook covers the live checks for the Sheets spike. The probe is `tests/contract/google-sheets.contract.test.ts`. It uses only `openid email profile` and `drive.file`, so it never needs a sensitive scope or re-verification (#46).

## Status of one-time setup

- Google Sheets API enabled in `pagefirst-contract` (2026-12-12).
- Google Sheets API enabled in the production `pagefirst` project (2026-12-12).
- Not done, needs a person with the test account: steps 1 to 3 below.

## 1. Get a drive.file-only refresh token

Use a disposable Google account that is a test user of the `pagefirst-contract` OAuth consent screen. Never use a real customer account.

1. In Google Cloud console, project `pagefirst-contract`, open **APIs & Services > Credentials**. On the OAuth client used for the contract test, add `https://developers.google.com/oauthplayground` to **Authorized redirect URIs** and save. Remove it again after step 3.
2. Open <https://developers.google.com/oauthplayground>. Click the gear icon, tick **Use your own OAuth credentials**, and paste the client ID and secret (same values as `TEST_GOOGLE_CLIENT_ID` and `TEST_GOOGLE_CLIENT_SECRET`). Set **Access type** to Offline.
3. In the scope box type these three scopes, then **Authorize APIs** and sign in as the test account:
   `openid`, `https://www.googleapis.com/auth/userinfo.email`, `https://www.googleapis.com/auth/drive.file`
   Do not add `spreadsheets` or any other scope. The probe fails if the token carries one.
4. Click **Exchange authorization code for tokens** and copy the **refresh token**.

## 2. Store the secret

Repo **Settings > Environments > google-contract > Environment secrets**: add `TEST_GOOGLE_SHEETS_REFRESH_TOKEN` with that value. It must be a different grant from `TEST_GOOGLE_REFRESH_TOKEN`, which carries `documents`.

## 3. Run the probe

Actions > **Google contract** > Run workflow, branch `develop` (or `main`), tick **sheets_spike**. The step "Sheets lifecycle spike" must pass. It creates a throwaway folder, Sheet and copy, then deletes them. It checks that:

- the token has `drive.file` and nothing outside identity scopes;
- a Sheet can be created inside a folder;
- `RAW` writes keep `=1+2`, `+4`, `-3` and `@literal` as strings;
- values read back as `FORMATTED_VALUE`, with `modifiedTime` and `version` from Drive;
- `files.copy` produces a Sheet with the same values.

Then remove the playground redirect URI from step 1.

## 4. Check the Picker handoff by hand (staging)

The probe cannot cover this. You need two test accounts in the same org, Editor A and Editor B.

1. As A, create a Pagefirst-owned folder and Sheet through staging and share it with B.
2. As B, try to read or write the Sheet through the app. Expect denied, because `drive.file` only covers files the app created or the user picked.
3. As B, pick the folder or Sheet with the Google Picker. Expect read and write to work afterward.
4. Note whether access survives sign-out and sign-in, and whether picking the folder covers the Sheets inside it.

## 5. Record the outcome on #318

- Results of steps 3 and 4.
- Sheets quota behavior (default is 300 read and 300 write requests per minute per project, 60 per user) compared with `DEFAULT_QUOTA` in `lib/service/quota.ts`.
- A go or no-go decision, before any work on #299.
