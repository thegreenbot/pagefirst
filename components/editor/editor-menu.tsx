"use client";

import { useState, type ReactNode } from "react";
import { ChipItem, type Dock } from "@/components/editor/editor-chip";
import { insertChoices, type InsertKind } from "@/components/editor/insertion-layer";

export type EditorMenuProps = {
  close: () => void;
  dock: Dock;
  setDock: (side: Dock) => void;
  /** What is selected, for the hints ("Heading", "Columns", or null). */
  selection: string | null;
  canInsert: boolean;
  onInsert: (kind: InsertKind) => void;
  canReorder: boolean;
  onReorder: () => void;
  canColumns: boolean;
  onColumns: () => void;
  canUndo: boolean;
  onUndo: () => void;
  canRedo: boolean;
  onRedo: () => void;
  dirty: boolean;
  committing: boolean;
  onCommit: () => void;
  publishing: boolean;
  onPublish: () => void;
  publicCopy: boolean;
  onPublicCopy: (value: boolean) => void;
  usage: ReactNode;
  snapshotHref: string | null;
  cloudflareHref: string | null;
  onPageSettings: () => void;
  sandbox?: boolean;
};

/** The content of the Editor chip's menu (#230): page-level actions; block and column controls stay on the canvas. */
export function EditorMenu(props: EditorMenuProps) {
  const [inserting, setInserting] = useState(false);
  const { close } = props;
  const run = (action: () => void) => () => {
    close();
    action();
  };

  return (
    <div className="grid gap-0.5">
      <ChipItem
        label="Insert block"
        hint={props.canInsert ? (props.selection ? `After ${props.selection}` : "At the end of the page") : "Nothing to insert into yet"}
        disabled={!props.canInsert}
        expanded={inserting}
        onSelect={() => setInserting((value) => !value)}
      />
      {inserting
        ? insertChoices(props.sandbox).map((choice) => (
            <div key={choice.kind} className="pl-4">
              <ChipItem
                label={choice.label}
                onSelect={() => {
                  setInserting(false);
                  close();
                  props.onInsert(choice.kind);
                }}
              />
            </div>
          ))
        : null}
      <ChipItem label="Reorder blocks" hint={props.canReorder ? "Move blocks in this section" : "Select a block first"} disabled={!props.canReorder} onSelect={run(props.onReorder)} />
      <ChipItem label="Column layout" hint={props.canColumns ? "Widths and phone order" : "Select a Columns block"} disabled={!props.canColumns} onSelect={run(props.onColumns)} />
      <ChipItem label="Page settings" hint="Template, brand, theme, and metadata" onSelect={run(props.onPageSettings)} />
      <ChipItem label="Undo" disabled={!props.canUndo} onSelect={props.onUndo} />
      <ChipItem label="Redo" disabled={!props.canRedo} onSelect={props.onRedo} />
      <hr className="my-1 border-rule" />
      <ChipItem
        label="Commit"
        hint={props.sandbox ? "Available in your workspace" : props.dirty ? "Save your edits to the Google Doc" : "No changes to commit"}
        disabled={!props.sandbox && (!props.dirty || props.committing)}
        onSelect={run(props.onCommit)}
      />
      {props.sandbox ? null : props.snapshotHref ? (
        <a role="menuitem" href={props.snapshotHref} className="grid gap-0.5 rounded px-3 py-2 text-sm hover:bg-rule focus:bg-rule focus:outline-none pointer-coarse:py-3">
          <span>Preview</span>
          <span className="text-xs text-ink-soft">Open the last published snapshot</span>
        </a>
      ) : (
        <ChipItem label="Preview" hint="Publish first to get a snapshot" disabled onSelect={() => {}} />
      )}
      <ChipItem
        label="Publish"
        hint={props.sandbox ? "Available in your workspace" : props.dirty ? "Commit this draft, then publish" : "Publish the committed page"}
        disabled={!props.sandbox && (props.dirty || props.publishing)}
        onSelect={run(props.onPublish)}
      />
      {props.sandbox ? null : (
        <label className="flex items-start gap-2 px-3 py-1 text-xs leading-snug text-ink-soft">
          <input type="checkbox" className="mt-0.5" checked={props.publicCopy} onChange={(event) => props.onPublicCopy(event.target.checked)} />
          Public copy. Anyone with the Cloudflare link can read it.
        </label>
      )}
      {props.sandbox ? null : props.usage}
      {!props.sandbox && props.cloudflareHref ? (
        <a role="menuitem" href={props.cloudflareHref} className="rounded px-3 py-2 text-sm text-green underline underline-offset-2 hover:bg-rule focus:bg-rule focus:outline-none">
          Open on Cloudflare
        </a>
      ) : null}
      <hr className="my-1 border-rule" />
      <ChipItem
        label={props.dock === "right" ? "Move chip to the left" : "Move chip to the right"}
        hint="Or drag it, or press Alt + arrow keys"
        onSelect={() => props.setDock(props.dock === "right" ? "left" : "right")}
      />
    </div>
  );
}
