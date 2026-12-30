export type PickerDoc = { id: string; name?: string };
export type PickerResponse = { action: string; docs?: PickerDoc[] };

export const FOLDER_MIME = "application/vnd.google-apps.folder";

/** DocsView methods used for folder picking. Google's script has no published types. */
export type FolderViewLike = {
  setSelectFolderEnabled(enabled: boolean): unknown;
  setMimeTypes(mimeTypes: string): unknown;
  setIncludeFolders?(include: boolean): unknown;
};

/** The PickerBuilder methods this app calls. Google's script has no published types. */
export type PickerBuilderLike = {
  addView(view: unknown): unknown;
  setOAuthToken(token: string): unknown;
  setDeveloperKey(key: string): unknown;
  setAppId(id: string): unknown;
  setOrigin(origin: string): unknown;
  setCallback(callback: (response: PickerResponse) => void): unknown;
  build(): { setVisible(visible: boolean): void };
};

/**
 * Configures a Docs-only Picker. `origin` is the top window's origin
 * (`window.location.origin`). Google compares it to the hosting page on a
 * custom domain, and a trailing slash makes the dialog reject the origin.
 */
export function configureDocPicker(
  builder: PickerBuilderLike,
  options: {
    view: unknown;
    accessToken: string;
    apiKey: string;
    appId: string;
    origin: string;
    pickedAction: string;
    onPicked: (fileId: string, name?: string) => void;
    onSettled: () => void;
  },
): { setVisible(visible: boolean): void } {
  builder.addView(options.view);
  builder.setOAuthToken(options.accessToken);
  builder.setDeveloperKey(options.apiKey);
  builder.setAppId(options.appId);
  builder.setOrigin(options.origin.replace(/\/$/, ""));
  builder.setCallback((result) => {
    if (result.action === options.pickedAction && result.docs?.[0]) options.onPicked(result.docs[0].id, result.docs[0].name);
    if (result.action !== "loaded") options.onSettled();
  });
  return builder.build();
}

/** Folder-mode view: pick an existing Drive folder, not a Doc (#439). */
export function configureFolderView(view: FolderViewLike): FolderViewLike {
  view.setSelectFolderEnabled(true);
  view.setMimeTypes(FOLDER_MIME);
  view.setIncludeFolders?.(true);
  return view;
}
