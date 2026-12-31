# OneDrive staging spike

The local fixtures in this directory exercise the OOXML package for [#324](https://github.com/thegreenbot/pagefirst/issues/324). The Graph sign-in, Picker, Word save and conditional write checks require a Microsoft staging registration and disposable Personal and Work/School accounts.

## Interactive `/onedrive-spike` harness

The gated harness at `/onedrive-spike` runs the live staging checks for [#344](https://github.com/thegreenbot/pagefirst/issues/344)–[#349](https://github.com/thegreenbot/pagefirst/issues/349) under Pagefirst's actual security headers and nonce CSP (scoped strictly to `/onedrive-spike`). It is unconditionally disabled on Vercel production (`VERCEL_ENV=production`) and returns `404` when disabled.

### Environment variables

| Variable | Purpose |
| --- | --- |
| `PAGEFIRST_ONEDRIVE_SPIKE` | Set to `1`/`true` to enable `/onedrive-spike` and `/api/onedrive-spike/*` outside production. Automatically enabled when either client ID below or local `PAGEFIRST_DEV_MOCK` is on. |
| `MICROSOFT_SPIKE_CLIENT_ID` | Public SPA Application (client) ID registered with `Files.ReadWrite` (#344). |
| `MICROSOFT_SPIKE_CLIENT_ID_APPFOLDER` | Public SPA Application (client) ID registered with `Files.ReadWrite.AppFolder` (#344). |
| `MICROSOFT_SPIKE_SHAREPOINT_HOST` | Verified Work/School OneDrive origin (e.g. `https://<tenant>-my.sharepoint.com`) added to `frame-src`, `form-action`, and `connect-src` only on `/onedrive-spike`. |

### Running locally or on a Vercel PR preview

- **Local UI / offline self-check:** run `npm run dev:mock` and open `http://127.0.0.1:3847/onedrive-spike` (register that redirect URI on the SPA app registration if testing live sign-in locally).
- **Vercel Preview (#344–#348):** set the env vars above in the Vercel Preview environment, open a PR against `develop`, and push a commit whose message includes `[preview]`. Open `https://<preview-host>/onedrive-spike`.

## Generate and verify the Word fixture

```sh
python3 tests/spikes/onedrive_docx.py --output /tmp/pagefirst-onedrive-fixture.docx
python3 tests/spikes/onedrive_docx.py --verify /tmp/pagefirst-onedrive-fixture.docx
```

The probe packages Pagefirst heading, paragraph and image nodes and reopens the file to check content-control tags, escaped text, the image relationship, alt text and the original bytes under `word/media/`. After saving the document in Word for the web, run `--verify <downloaded.docx>` (or use the `/onedrive-spike` verifier) to check that the three tags, alt text, and embedded image survived and whether Word added tracked changes (`w:ins`/`w:del`) or re-encoded the PNG.

## Sign-in and Picker checks

1. In the staging registration, use `common` for Graph sign-in and record the issuer, tenant handling and refresh outcome for each account type. Record the consent behavior for `Files.ReadWrite` and `Files.ReadWrite.AppFolder` separately. Check whether each permission permits selecting and updating a pre-existing file outside the app folder.
2. Test OneDrive Picker v8 embedded in an iframe on `/onedrive-spike` with the actual staging CSP. Pagefirst normally restricts `form-action` to `'self'` and only allows Google origins in `frame-src` when configured; `/onedrive-spike` adds `https://onedrive.live.com` and the optional `MICROSOFT_SPIKE_SHAREPOINT_HOST`. Picker starts with a host-page form POST to Microsoft's Picker URL and initializes a message channel. Verify the origin, source window and channel before accepting an initialization message or supplying a Picker token. If evaluating the popup as well, record whether `Cross-Origin-Opener-Policy: same-origin` breaks the opener connection.
3. Test a real Personal OneDrive file ID containing `!` through the picker and the provider-scoped ID validator. Keep the Google ID rules in place. Compare the Picker token's audience and scopes with the Graph grant for each account type before accepting the proposed v1 permission set. [Microsoft Picker v8 documentation](https://github.com/OneDrive/onedrive-api-docs/blob/main/docs/controls/file-pickers/index.md)

## Conditional write check and CLI probe

1. Upload the fixture into a disposable test folder (via `/onedrive-spike` or the CLI probe below). Download it after opening and saving it in Word. Compare the three content-control tags and embedded image with the generated fixture.
2. Capture the item's eTag, then edit and save the file in Word. Confirm Graph now reports a different eTag. Send an update using the captured stale eTag and confirm that the expected HTTP 412 leaves the Word edit intact. Repeat with a fresh eTag to confirm that the same update succeeds, then remove the test file.
3. Test the simple `PUT /content` described in the issue on the disposable file. Its reference lists authorization and content type as request headers. Microsoft explicitly documents a 412 for a stale `If-Match` on `createUploadSession`. If we need that route, also test a Word edit made after creating the session and before upload finalization to establish that the successful precondition is enforced through commit. [Simple upload](https://github.com/microsoftgraph/microsoft-graph-docs-contrib/blob/main/api-reference/v1.0/api/driveitem-put-content.md) · [Upload session](https://github.com/microsoftgraph/microsoft-graph-docs-contrib/blob/main/api-reference/v1.0/api/driveitem-createuploadsession.md)

For `createUploadSession` calls whose upload host falls outside the browser CSP `connect-src`, use the Node CLI helper (pass tokens via env var, never as CLI args):

```sh
ONEDRIVE_SPIKE_TOKEN="..." npx tsx tests/spikes/onedrive-write-probe.ts upload
ONEDRIVE_SPIKE_TOKEN="..." npx tsx tests/spikes/onedrive-write-probe.ts meta <itemId>
ONEDRIVE_SPIKE_TOKEN="..." npx tsx tests/spikes/onedrive-write-probe.ts verify <itemId>
ONEDRIVE_SPIKE_TOKEN="..." npx tsx tests/spikes/onedrive-write-probe.ts put-stale <itemId> '<old-etag>'
ONEDRIVE_SPIKE_TOKEN="..." npx tsx tests/spikes/onedrive-write-probe.ts put-fresh <itemId> '<fresh-etag>'
ONEDRIVE_SPIKE_TOKEN="..." npx tsx tests/spikes/onedrive-write-probe.ts session-stale <itemId> '<old-etag>'
ONEDRIVE_SPIKE_TOKEN="..." npx tsx tests/spikes/onedrive-write-probe.ts session-create <itemId> '<fresh-etag>' [defer]
ONEDRIVE_SPIKE_TOKEN="..." npx tsx tests/spikes/onedrive-write-probe.ts session-commit '<uploadUrl>' [localPath] [itemId] [eTag]
ONEDRIVE_SPIKE_TOKEN="..." npx tsx tests/spikes/onedrive-write-probe.ts delete <itemId>
```

## Current decision

Keep [#325](https://github.com/thegreenbot/pagefirst/issues/325) and [#326](https://github.com/thegreenbot/pagefirst/issues/326) gated on the respective staging results. The local package verifies the identity and image representation. The remaining gates are sign-in and Picker under the approved scopes and host policy, stable tags after a Word save, and a stale write rejection through final commit.
