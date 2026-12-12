# OneDrive staging spike

The local fixtures in this directory exercise the OOXML package for [#324](https://github.com/thegreenbot/pagefirst/issues/324). The Graph sign-in, Picker, Word save and conditional write checks require a Microsoft staging registration and disposable Personal and Work/School accounts.

## Generate the Word fixture

```sh
python3 tests/spikes/onedrive_docx.py --output /tmp/pagefirst-onedrive-fixture.docx
```

The probe packages Pagefirst heading, paragraph and image nodes and reopens the file to check content-control tags, escaped text, the image relationship, alt text and the original bytes under `word/media/`. The tags hold the normalized node IDs, while Word uses separate numeric control IDs. The supported fixture IDs are up to 64 characters. The exporter supports plain prose and PNG images for this test.

## Sign-in and Picker checks

1. In the staging registration, use `common` for Graph sign-in and record the issuer, tenant handling and refresh outcome for each account type. Record the consent behavior for `Files.ReadWrite` and `Files.ReadWrite.AppFolder` separately. Check whether each permission permits selecting and updating a pre-existing file outside the app folder.
2. Test OneDrive Picker v8 embedded in an iframe with the actual staging CSP. Pagefirst currently restricts `form-action` to `'self'` and only allows Google origins in `frame-src` when configured. Picker starts with a form POST to Microsoft's Picker URL and initializes a message channel. Limit any staging allowances to the documented Personal origin and the test organization's verified OneDrive host. Verify the origin, source window and channel before accepting an initialization message or supplying a Picker token. If evaluating the popup as well, record whether `Cross-Origin-Opener-Policy: same-origin` breaks the opener connection.
3. Test a real Personal OneDrive file ID containing `!` through the picker and the provider-scoped ID validator. Keep the Google ID rules in place. Compare the Picker token's audience and scopes with the Graph grant for each account type before accepting the proposed v1 permission set. [Microsoft Picker v8 documentation](https://github.com/OneDrive/onedrive-api-docs/blob/main/docs/controls/file-pickers/index.md)

## Conditional write check

1. Upload the fixture into a disposable test folder. Download it after opening and saving it in Word. Compare the three content-control tags and embedded image with the generated fixture.
2. Capture the item's eTag, then edit and save the file in Word. Confirm Graph now reports a different eTag. Send an update using the captured stale eTag and confirm that the expected HTTP 412 leaves the Word edit intact. Repeat with a fresh eTag to confirm that the same update succeeds, then remove the test file.
3. Test the simple `PUT /content` described in the issue on the disposable file. Its reference lists authorization and content type as request headers. Microsoft explicitly documents a 412 for a stale `If-Match` on `createUploadSession`. If we need that route, also test a Word edit made after creating the session and before upload finalization to establish that the successful precondition is enforced through commit. [Simple upload](https://github.com/microsoftgraph/microsoft-graph-docs-contrib/blob/main/api-reference/v1.0/api/driveitem-put-content.md) · [Upload session](https://github.com/microsoftgraph/microsoft-graph-docs-contrib/blob/main/api-reference/v1.0/api/driveitem-createuploadsession.md)

## Current decision

Keep [#325](https://github.com/thegreenbot/pagefirst/issues/325) and [#326](https://github.com/thegreenbot/pagefirst/issues/326) gated on the respective staging results. The local package verifies the identity and image representation. The remaining gates are sign-in and Picker under the approved scopes and host policy, stable tags after a Word save, and a stale write rejection through final commit.
