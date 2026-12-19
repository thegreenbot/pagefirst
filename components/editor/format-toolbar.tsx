"use client";

import { useEffect, useRef, useState } from "react";
import { safeHref } from "@/lib/page/marks";
import type { ProseTag } from "@/lib/page/types";
import { useCoarsePointer, useKeyboardInset } from "@/components/editor/use-viewport";

export type SelectionState = {
  id: string;
  top: number;
  bottom: number;
  left: number;
  right: number;
  collapsed: boolean;
  bold: boolean;
  italic: boolean;
  link: string | null;
};

export type FormatCommand = { cmd: "bold" } | { cmd: "italic" } | { cmd: "focus" } | { cmd: "link"; href: string | null };

const STYLE_OPTIONS: { tag: ProseTag; label: string }[] = [
  { tag: "p", label: "Paragraph" },
  { tag: "h1", label: "Heading 1" },
  { tag: "h2", label: "Heading 2" },
  { tag: "h3", label: "Heading 3" },
  { tag: "h4", label: "Heading 4" },
];

/** "example.com" becomes "https://example.com"; anything else unsafe comes back null. */
export function normalizeLink(input: string): string | null {
  const value = input.trim();
  if (!value) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:|^[/#]/i.test(value) ? value : `https://${value}`;
  return safeHref(withScheme) ? withScheme : null;
}

const button =
  "flex h-9 min-w-9 items-center justify-center rounded px-2 text-sm text-ink hover:bg-rule pointer-coarse:h-11 pointer-coarse:min-w-11";

/**
 * Bold, italic, link and paragraph-style controls for the text being edited (#227).
 * Mouse and touch presses never take focus (except the link field),
 * so the author's selection stays put in the page. On desktop it floats above a
 * selection; on a touch device it is a bar above the software keyboard.
 */
export function FormatToolbar({
  selection,
  onFormat,
  styleTag = null,
  onStyle,
  linkRequest = 0,
}: {
  selection: SelectionState | null;
  onFormat: (command: FormatCommand) => void;
  /** Current prose tag when a heading/paragraph is selected; null hides the style control. */
  styleTag?: ProseTag | null;
  onStyle?: (tag: ProseTag) => void;
  /** Bumped when the preview asks to open the link field (Mod+K). */
  linkRequest?: number;
}) {
  const coarse = useCoarsePointer();
  const inset = useKeyboardInset(coarse);
  const [linking, setLinking] = useState(false);
  // While the style <select> has focus the preview loses focus and reports no selection.
  const [styling, setStyling] = useState(false);
  const [value, setValue] = useState("");
  const [invalid, setInvalid] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const kept = useRef<SelectionState | null>(null);
  if (selection) kept.current = selection;
  // While the link field has focus the page reports no selection; keep showing the last one.
  const shown = selection ?? (linking || styling ? kept.current : null);
  const canStyle = Boolean(styleTag && onStyle && STYLE_OPTIONS.some((option) => option.tag === styleTag));

  useEffect(() => {
    if (linking) input.current?.focus();
  }, [linking]);
  useEffect(() => {
    if (!shown) {
      setLinking(false);
      setStyling(false);
    }
  }, [shown]);
  useEffect(() => {
    if (linkRequest <= 0 || !kept.current) return;
    setValue(kept.current.link ?? "");
    setInvalid(false);
    setLinking(true);
  }, [linkRequest]);

  if (!shown || (!coarse && shown.collapsed && !linking && !styling && !shown.link)) return null;

  function stop(event: React.SyntheticEvent) {
    // Keep focus and selection where they are, unless the press is on a field control.
    if (event.target instanceof HTMLInputElement) return;
    event.preventDefault();
  }

  function openLink() {
    setValue(shown!.link ?? "");
    setInvalid(false);
    setLinking(true);
  }

  function applyLink(href: string | null) {
    onFormat({ cmd: "link", href });
    setLinking(false);
  }

  const placement = coarse
    ? { position: "fixed" as const, left: 0, right: 0, bottom: inset }
    : { position: "absolute" as const, top: Math.max(0, shown.top - 48), left: `clamp(6rem, ${(shown.left + shown.right) / 2}px, calc(100% - 6rem))`, transform: "translateX(-50%)" };

  return (
    <div
      role="toolbar"
      aria-label="Text formatting"
      style={placement}
      className={`z-30 flex items-center gap-1 border border-rule bg-paper p-1 shadow-md ${coarse ? "border-x-0 border-b-0" : "rounded-md"}`}
      onPointerDown={stop}
      onMouseDown={stop}
    >
      {linking ? (
        <form
          className="flex items-center gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            if (value.trim() === "") return applyLink(null);
            const href = normalizeLink(value);
            if (!href) return setInvalid(true);
            applyLink(href);
          }}
        >
          <input
            ref={input}
            type="text"
            inputMode="url"
            aria-label="Link address"
            aria-invalid={invalid}
            placeholder="https://"
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
              setInvalid(false);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                setLinking(false);
                onFormat({ cmd: "focus" });
              }
            }}
            className={`h-9 w-48 border bg-paper px-2 text-sm text-ink pointer-coarse:h-11 ${invalid ? "border-red-700" : "border-rule"}`}
          />
          <button type="submit" className={button}>
            Apply
          </button>
          {shown.link ? (
            <button type="button" className={button} onClick={() => applyLink(null)}>
              Remove
            </button>
          ) : null}
        </form>
      ) : (
        <>
          {canStyle ? (
            <StyleMenu
              tag={styleTag!}
              coarse={coarse}
              onFocusChange={setStyling}
              onPick={(tag) => {
                onStyle?.(tag);
                setStyling(false);
              }}
            />
          ) : null}
          <button
            type="button"
            aria-label="Bold"
            aria-keyshortcuts="Control+b Meta+b"
            aria-pressed={shown.bold}
            className={`${button} font-bold ${shown.bold ? "bg-rule" : ""}`}
            onClick={() => onFormat({ cmd: "bold" })}
          >
            B
          </button>
          <button
            type="button"
            aria-label="Italic"
            aria-keyshortcuts="Control+i Meta+i"
            aria-pressed={shown.italic}
            className={`${button} italic ${shown.italic ? "bg-rule" : ""}`}
            onClick={() => onFormat({ cmd: "italic" })}
          >
            I
          </button>
          <button
            type="button"
            aria-label={shown.link ? "Edit link" : "Link"}
            aria-keyshortcuts="Control+k Meta+k"
            aria-pressed={shown.link !== null}
            disabled={shown.collapsed && !shown.link}
            className={`${button} underline disabled:opacity-40 ${shown.link ? "bg-rule" : ""}`}
            onClick={openLink}
          >
            Link
          </button>
        </>
      )}
    </div>
  );
}

/**
 * Paragraph-style control (#354). A button plus menu instead of a native select:
 * a native select takes focus on press, which moves it out of the preview, and the
 * toolbar could disappear before the popup opened. Presses here are default-prevented
 * like Bold and Italic, so the text selection stays put; keyboard users get a menu
 * with arrow keys, Enter and Escape.
 */
function StyleMenu({
  tag,
  coarse,
  onFocusChange,
  onPick,
}: {
  tag: ProseTag;
  coarse: boolean;
  onFocusChange: (active: boolean) => void;
  onPick: (tag: ProseTag) => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const current = Math.max(0, STYLE_OPTIONS.findIndex((option) => option.tag === tag));
  const label = STYLE_OPTIONS[current]?.label ?? "Paragraph";

  useEffect(() => {
    if (open) items.current[current]?.focus();
  }, [open, current]);

  function close(restore: boolean) {
    setOpen(false);
    if (restore) trigger.current?.focus();
  }

  function onMenuKey(event: React.KeyboardEvent) {
    const index = items.current.findIndex((item) => item === document.activeElement);
    const move = (next: number) => {
      event.preventDefault();
      items.current[(next + STYLE_OPTIONS.length) % STYLE_OPTIONS.length]?.focus();
    };
    if (event.key === "ArrowDown") move(index + 1);
    else if (event.key === "ArrowUp") move(index - 1);
    else if (event.key === "Home") move(0);
    else if (event.key === "End") move(STYLE_OPTIONS.length - 1);
    else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === "Tab") setOpen(false);
  }

  return (
    <div className="relative">
      <button
        ref={trigger}
        type="button"
        id="pf-format-style"
        aria-label={`Paragraph style: ${label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`${button} min-w-28 justify-between gap-2 border border-rule focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ink`}
        onFocus={() => onFocusChange(true)}
        onBlur={(event) => {
          if (!event.currentTarget.parentElement?.contains(event.relatedTarget as Node | null)) onFocusChange(false);
        }}
        onClick={() => {
          if (!open) onFocusChange(true);
          setOpen((value) => !value);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            onFocusChange(true);
            setOpen(true);
          }
        }}
      >
        <span>{label}</span>
        <span aria-hidden className="text-xs text-ink-soft">
          ▾
        </span>
      </button>
      {open ? (
        <div
          role="menu"
          aria-label="Paragraph style"
          onKeyDown={onMenuKey}
          onBlur={(event) => {
            if (!event.currentTarget.parentElement?.contains(event.relatedTarget as Node | null)) {
              setOpen(false);
              onFocusChange(false);
            }
          }}
          className={`absolute left-0 z-40 grid min-w-36 gap-0.5 rounded-md border border-rule bg-paper p-1 shadow-md ${coarse ? "bottom-full mb-1" : "top-full mt-1"}`}
        >
          {STYLE_OPTIONS.map((option, index) => (
            <button
              key={option.tag}
              ref={(node) => {
                items.current[index] = node;
              }}
              type="button"
              role="menuitemradio"
              aria-checked={option.tag === tag}
              className="flex min-h-9 items-center justify-between gap-3 rounded px-2 text-left text-sm text-ink hover:bg-rule focus:bg-rule focus:outline-none pointer-coarse:min-h-11"
              onClick={() => {
                close(false);
                if (option.tag !== tag) onPick(option.tag);
              }}
            >
              {option.label}
              {option.tag === tag ? <span aria-hidden>✓</span> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
