# Theme author guide

A step-by-step guide to building a Pagefirst theme that passes the framework's checks. It describes what the code enforces today (engine `1`). The two first-party themes are the working examples:

- [`thegreenbot/pagefirst-theme-default`](https://github.com/thegreenbot/pagefirst-theme-default)
- [`thegreenbot/pagefirst-theme-editorial`](https://github.com/thegreenbot/pagefirst-theme-editorial)

(Read-only copies are in [`themes/`](../../themes) in this repository.)

## 1. What a theme is

Pagefirst also renders a built-in `data-table` block as a semantic `<table>` with a caption, header cells and horizontal overflow. Themes do not declare this block; the engine owns the markup so published pages stay accessible.

A theme is a **declarative package of files**. It is written in [Liquid](https://liquidjs.com/) (LiquidJS), CSS and, optionally, small browser-side JavaScript modules. A theme never runs code on Pagefirst's servers: the server loads the files as data and renders them with its own engine.

The Google Doc holds **content only**. The theme decides how that content looks. A site's choice of theme, token overrides and settings are stored by the app, not in the Doc.

## 2. Package layout

```
theme.json                  manifest (required)
layouts/<template>.liquid   one per page template; layouts/page.liquid is required
partials/*.liquid           shared fragments, used with {% render "partials/<name>" %}
blocks/<block>/
  block.liquid              markup for one block (required for every declared block)
  block.css                 optional, shipped only on pages that use the block
  block.js                  optional ES module, mounted as an island
styles/base.css             reset and base typography
styles/tokens.json          design tokens and their defaults
assets/fonts/*.woff2        self-hosted fonts (only this folder is supported)
fixtures/                   notes about your fixtures (the pages themselves are generated)
```

Package rules enforced when a theme is loaded:

- Every path uses only letters, digits, `.`, `_` and `-`, with `/` between folders. No `..`, no leading `/`.
- No single file over 256 KB. At most 512 files and 4 MB in total.
- Every template in `theme.json` needs its `layouts/<name>.liquid`; every block needs `blocks/<name>/block.liquid`.
- `block.js` exists **if and only if** the block declares `js` in `theme.json`. Either one without the other is a load error.
- Every font file named in the manifest must exist.

## 3. The manifest, `theme.json`

The JSON Schema at [`lib/theme/theme.schema.json`](../../lib/theme/theme.schema.json) is the source of truth. Add `"$schema"` pointing at it for editor validation. Unknown top-level fields are rejected, so typos fail fast.

```json
{
  "name": "@your-scope/your-theme",
  "version": "1.0.0",
  "engine": 1,
  "description": "One line about the theme.",
  "templates": { "page": { "label": "Page" } },
  "blocks": {
    "hero": { "label": "Hero", "description": "A lead paragraph with an optional image." },
    "columns": { "label": "Columns", "options": ["contained"] }
  },
  "sectionStyles": ["highlight", "dark"],
  "settings": [],
  "permissions": {}
}
```

| Field | Notes |
| --- | --- |
| `name` | `@scope/name`, lowercase letters, digits and dashes. The scope `@pagefirst` and scopes starting `org-` are reserved. |
| `version` | Semver. |
| `engine` | Must be `1`. Any other value is refused. |
| `templates` | Must contain `page`. Names are identifiers: lowercase letters, digits and `-`, starting with a letter, up to 40 characters. Each needs a `label`. |
| `blocks` | The block vocabulary authors can use in the Doc. Each block has a `label` and optionally `description`, `options` (identifiers), `js` and `shape`. Up to 200 blocks. |
| `sectionStyles` | Section style names the editor offers, for example `highlight`. They end up as classes on the section. |
| `settings` | A form shown in the editor. Each has `id`, `type` (`text`, `boolean`, `select`, `color`, `number`), `label`, optional `default`. `select` requires `options`. |
| `permissions` | `connect`, `img`, `frame`: lists of `https://host[:port]` origins the theme may contact. They feed the page's Content-Security-Policy. Empty by default, and you should keep it that way unless you need it. |
| `integrations` | Named integrations (for example `analytics`) whose origins join the CSP only when a site enables them. |
| `fonts` | See [Fonts](#7-fonts). |
| `budgets` | Optional. Can only **tighten** the default budgets, never loosen them. |

A block's `shape` (`minRows`, `maxRows`, `columns`) describes the table the author is expected to write in the Doc. The editor warns when a block does not match it, and the generated test fixtures follow it.

## 4. Templates

### What a template receives

All values are read-only plain data. Templates never see Drive ids, tokens, cookies or request data.

| Variable | Contents |
| --- | --- |
| `page` | `title`, `description`, `path`, `template`, `sections`. Each section has `id`, `style` (list), `index` and `children`. |
| `site` | `name`, `url`, `lang`. |
| `theme` | `name`, `version`, resolved `tokens` and `settings`. |
| `block` | Only inside `blocks/<name>/block.liquid`: `name`, `options`, `rows` (rows of cells; each cell has `children`), `index`, `section`, `aboveFold`. |
| `mode` | `edit` or `publish`. Do not branch on it. |

### Tags and filters you must or can use

| | Purpose |
| --- | --- |
| `{% pf_head %}` | **Required** in every layout's `<head>`. Emits charset, the CSP `<meta>`, title, description, the page's CSS, font and image preloads. |
| `{% pf_foot %}` | Put just before `</body>`. Emits the deferred stylesheet link and the island loader. If you leave it out, the engine inserts it before `</body>`. |
| `{% pf_node node %}` | Renders one node: prose through `partials/prose.liquid` if your theme has one, otherwise the built-in prose markup; blocks through their `block.liquid`. |
| `{% pf_id node %}` | Emits `data-pf-id="..."` in edit mode and nothing when published. **Put it on the root element of every section and block** so the editor can target it. |
| `{% image node %}` | Emits an optimized `<img>` / `<picture>` with `alt`, `width`, `height`, `srcset` and `sizes`, with the right loading hints. |
| `{% island %}…{% endisland %}` | Marks where a block's JavaScript mounts. |
| `classes` filter | `{{ block.options | classes: block.name }}` joins tokens into a safe `class` value. |

The smallest useful layout:

```liquid
<!DOCTYPE html>
<html lang="{{ site.lang }}">
<head>
{% pf_head %}
</head>
<body>
<main>
{% for section in page.sections -%}
<div class="{{ section.style | classes: 'section' }}"{% pf_id section %}>{% for node in section.children %}{% pf_node node %}{% endfor %}</div>
{% endfor -%}
</main>
{% pf_foot %}
</body>
</html>
```

A block template (`blocks/columns/block.liquid`):

```liquid
<div class="{{ block.options | classes: block.name }}"{% pf_id block %}>{% for row in block.rows %}{% for cell in row %}<div>{% for node in cell.children %}{% pf_node node %}{% endfor %}</div>{% endfor %}{% endfor %}</div>
```

### Sandbox rules

- **Output is escaped** by default and the `raw` filter is removed. Doc text can never become markup; only the engine's own tags emit HTML.
- `{% include %}` and `{% layout %}` are disabled. `{% render %}` resolves only files in `partials/`.
- Unknown filters are a render error (`strictFilters`), not silent output.
- Templates cannot reach the file system, network, environment, globals or prototype members.
- Limits per render: 1 MB of template source, 500 ms, and 2 MB of HTML output. Hitting a limit fails the publish with a message naming the template.

### Blocks your theme does not declare

If a Doc uses a block your theme has no `blocks/<name>/`, the engine renders a plain `<div class="{name} {options}">` with one `<div>` per cell and reports a warning. Unknown options on a declared block are dropped and reported. Publishing still succeeds.

## 5. CSS and design tokens

**`styles/base.css`** is the reset and base typography. **`blocks/<name>/block.css`** is shipped only on pages that use that block.

- Write your CSS in cascade layers so site owners' custom CSS can win. The engine orders layers `reset, tokens, theme, blocks, customer`; put base styles in `@layer theme` and block styles in `@layer blocks`.
- CSS is minified, and selectors for declared options a page does not use are removed.
- `@import` is not allowed, and neither is `url(https://…)`. Ship fonts and images in the theme instead.

**`styles/tokens.json`** declares design tokens and their defaults:

```json
{
  "color-paper": { "type": "color", "value": "#f4f0e6", "label": "Background" },
  "measure": { "type": "size", "value": "40rem", "label": "Content width" }
}
```

- `type` is `color`, `font`, `size`, `number` or `other` (unknown types become `other`).
- Names are lowercase letters, digits and `-` (up to 64). Each compiles to a CSS custom property `--pf-<name>`, so use `var(--pf-color-paper)` in your CSS.
- Values may not contain `;`, `{`, `}`, `<`, `>` or `\`, and are at most 200 characters.
- Sites can override token values in the editor; overrides for tokens your theme does not declare are ignored. Changing a token never re-renders templates.

## 6. JavaScript islands

Pages ship **no JavaScript** unless a block opts in.

1. In `theme.json`, give the block `"js": { "load": "visible" }` (or `"idle"`, or `"interaction"`).
2. Add `blocks/<name>/block.js`: an ES module whose **default export** is called once with the island element.
3. Wrap the part of the block's template that needs JS in `{% island %}…{% endisland %}`.

| `load` | When the module runs |
| --- | --- |
| `visible` | The island scrolls into view. |
| `idle` | The browser is idle. |
| `interaction` | The first pointer, touch or focus inside the island. |

Details that matter:

- No framework runtime is provided. Anything your module bundles counts against the JS budget (15 KB compressed per page by default). There is no build step on Pagefirst, so bundle and minify yourself before you commit the file.
- A block with JS whose template has no `{% island %}` is reported and its module is not shipped.
- The editor preview does not run block JS; it renders the island's body only.
- Pages with islands get `script-src 'self'` plus the loader's hash. Pages without keep `script-src 'none'`. Do not rely on inline scripts or `eval`.

## 7. Fonts

Fonts are self-hosted, subset and metric-matched. Declare them in `theme.json` `fonts` (up to 8):

```json
{
  "family": "Source Serif 4",
  "weight": 600,
  "style": "normal",
  "preload": true,
  "files": [
    { "src": "assets/fonts/source-serif-4-latin-600.woff2", "subset": "latin", "unicodeRange": "U+0000-00FF,..." }
  ],
  "fallback": { "local": ["Georgia", "Times New Roman"], "sizeAdjust": "110.18%", "ascentOverride": "94.03%", "descentOverride": "30.4%", "lineGapOverride": "0%" }
}
```

- Files must be `assets/fonts/<lowercase-name>.woff2`. Subsets: `latin`, `latin-ext`, `cyrillic`, `cyrillic-ext`, `greek`, `vietnamese`. Each file needs its `unicodeRange`.
- `fallback.local` lists local fonts for a metric-matched fallback face named `"<Family> Fallback"`. The four overrides are percentages such as `110.18%`. List `"<Family> Fallback"` right after the web font in your font token.
- At most **one** font may set `preload`; its latin file is preloaded.
- A font ships only when a resolved font token names its family.
- Faces use `font-display: optional`, so a late font never shifts layout.
- Include the font's licence (for example `assets/fonts/OFL.txt`).

## 8. Budgets

Every theme is rendered against generated fixture pages (the sample Doc, a long article, a page using every declared block and option, and a large-image worst case) and must stay inside these limits:

| Budget | Default limit |
| --- | --- |
| HTML plus inlined CSS, compressed | 14 KB |
| Critical (inlined) CSS, compressed | 10 KB |
| Total CSS per page, compressed | 30 KB |
| JS per page, compressed | 15 KB (0 for a theme with no island blocks) |
| Preloaded fonts, raw bytes | 60 KB |
| Preloaded font files | 2 |

Lighthouse is also run on the fixture pages (3 runs, median): performance and accessibility of at least 95, LCP under 1.8 s, CLS under 0.05, and, on pages that ship JS, total blocking time under 50 ms. Your `theme.json` `budgets` may set lower values, never higher.

## 9. Static checks

Every submitted version also passes static checks. They are conservative; a failing submission is rejected with the list of findings and nothing is stored.

- `block.js`: no `eval()`, no `Function` constructor, no `document.cookie`, no `document.write`, no dynamic `import()` of a computed or remote URL, no `import … from "https://…"`.
- `block.js`: any `http(s)` host it mentions must be declared in `permissions`.
- CSS: no `@import`, no remote `url(https://…)`.

These are a floor, not a review. Every outside theme version is also **read by a human** before it is listed.

## 10. Develop and test locally

You need this repository and Node 22.

```bash
git clone https://github.com/thegreenbot/pagefirst && cd pagefirst
npm install
PAGEFIRST_DEV_THEME_DIR=/path/to/your-theme npm run dev:mock
```

`PAGEFIRST_DEV_THEME_DIR` loads your theme next to the bundled ones, with live reload on every request. Open <http://127.0.0.1:3847/library> and switch themes with the mock banner's theme switcher.

Run the budgets the same way CI does, by copying your theme into the app's `themes/` folder:

```bash
mkdir themes/my-theme && rsync -a --exclude .git --exclude .github /path/to/your-theme/ themes/my-theme/
npm run budgets                              # byte budgets for every theme
npx tsx scripts/theme-budgets.ts --lighthouse --theme my-theme
npx tsx scripts/theme-pack.ts themes/my-theme /tmp/theme.tgz   # also validates the package
```

(Do not commit `themes/my-theme` to the app; first-party copies there are pinned by `themes.lock.json`.)

## 11. Publish

Publishing to the registry is **invite-only**. Ask the Pagefirst maintainers for an invitation: you receive a scope (`@your-scope/`) bound to **one public GitHub repository** of yours. The repository must be public so build attestations work.

Your repository contains the package at its root plus two workflows, copied from the first-party theme repos ([`ci.yml`](https://github.com/thegreenbot/pagefirst-theme-editorial/blob/main/.github/workflows/ci.yml) and [`theme-publish.yml`](https://github.com/thegreenbot/pagefirst-theme-editorial/blob/main/.github/workflows/theme-publish.yml)). Change the theme folder name in them, and keep a `.pagefirst-ref` file naming the commit of this repository whose scripts they use.

To release:

1. Bump `version` in `theme.json` and merge.
2. Tag the merged commit `theme-<dir>-v<version>` (for example `theme-my-theme-v1.0.1`) and push the tag. The tag version must equal `theme.json`'s `version`.
3. The workflow runs the budgets, packs a deterministic archive, makes a Sigstore build-provenance attestation, and uploads it with its GitHub OIDC token. There is no upload secret to manage.
4. The registry accepts the upload only from your invited repository's publish workflow on that exact tag, re-runs the budgets and static checks, and stores the version as **pending**. A failing version is rejected immediately with its findings.
5. A Pagefirst system administrator reviews the version and approves or rejects it. Approved versions are listed and signed. A version number can only be used once, and a listed version is immutable. If something is wrong, publish a new version.

Sites choose a theme and version, and every theme change is previewed against the site's recent pages before it applies.

## 12. Checklist

- [ ] `theme.json` validates against the schema, `engine` is `1`, and `version` is bumped.
- [ ] `layouts/page.liquid` has `{% pf_head %}` and `{% pf_foot %}`; sections and blocks carry `{% pf_id %}`.
- [ ] Every declared block has a `block.liquid`; `block.js` and `js` in the manifest match.
- [ ] CSS is layered, uses `--pf-*` tokens, and has no `@import` or remote URLs.
- [ ] `permissions` lists only origins you really need.
- [ ] Fonts are WOFF2 under `assets/fonts/`, at most one preloaded, licence included.
- [ ] `npm run budgets` and the Lighthouse run pass.
- [ ] Repository is public with the two workflows and `.pagefirst-ref`.
