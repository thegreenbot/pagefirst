import { createHash } from "node:crypto";
import { buildMinimalDocxZip, parseDocx, readZipEntries } from "./docx";
import { isOneDriveItemId } from "./ids";

export const SPIKE_EXPECTED_TAGS = ["n_heading-v1", "n_body", "n_image"] as const;
export const SPIKE_FIXTURE_ALT = "Square & sample";
export const SPIKE_MAX_DOCX_BYTES = 10 * 1024 * 1024;

export const SPIKE_FIXTURE_PNG = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAACXBIWXMAAAPoAAAD6AG1e1Jr" +
      "AAAAGUlEQVQokWPwd3tKEmIY1eA2Gkr+wzVpAABe7noQqQ0f8gAAAABJRU5ErkJggg==",
    "base64",
  ),
);

export const SPIKE_FIXTURE_PNG_SHA256 = createHash("sha256").update(SPIKE_FIXTURE_PNG).digest("hex");

export type SpikeDocxParseOutcome =
  | { ok: true; nodeCount: number; mediaCount: number; title: string }
  | { ok: false; error: string };

export type SpikeDocxVerification = {
  passed: boolean;
  foundTags: string[];
  missingTags: string[];
  extraTags: string[];
  allExpectedTagsPresent: boolean;
  hasTrackedChanges: boolean;
  texts: string[];
  altFound: string | null;
  altPreserved: boolean;
  imagePresent: boolean;
  imageTarget: string | null;
  imageSha256: string | null;
  imageBytesExactMatch: boolean;
  parseDocxResult: SpikeDocxParseOutcome;
};

const ALLOWED_DOWNLOAD_DOMAINS = [
  "graph.microsoft.com",
  "sharepoint.com",
  "sharepoint-df.com",
  "onedrive.com",
  "1drv.com",
  "live.com",
  "storage.live.com",
  "microsoftpersonalcontent.com",
  "svc.ms",
] as const;

const MAX_REDIRECTS = 3;
const REQUEST_TIMEOUT_MS = 15_000;

function unescapeXml(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (_match, entity: string) => {
    switch (entity) {
      case "amp":
        return "&";
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "quot":
        return '"';
      case "apos":
        return "'";
      default:
        if (entity.startsWith("#x")) return String.fromCodePoint(parseInt(entity.slice(2), 16));
        if (entity.startsWith("#")) return String.fromCodePoint(parseInt(entity.slice(1), 10));
        return `&${entity};`;
    }
  });
}

function getAttr(tagAttrs: string, attrName: string): string | undefined {
  const escaped = attrName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|\\s)${escaped}\\s*=\\s*"([^"]*)"`).exec(tagAttrs);
  return match ? unescapeXml(match[1]) : undefined;
}

function parseRelationships(relsXml: string): Map<string, string> {
  const rels = new Map<string, string>();
  const re = /<Relationship\b([^>]*?)\/?\s*>/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(relsXml)) !== null) {
    const id = getAttr(match[1], "Id");
    const target = getAttr(match[1], "Target");
    if (id && target) rels.set(id, target);
  }
  return rels;
}

function resolveWordPartPath(target: string): string | null {
  if (!target || target.includes("\0") || target.includes("\\")) return null;
  const trimmed = target.replace(/^\/+/, "");
  const segments = trimmed.split("/");
  if (segments.some((seg) => !seg || seg === "." || seg === "..")) return null;
  return trimmed.startsWith("word/") ? trimmed : `word/${trimmed}`;
}

/**
 * Generates the 6-entry OOXML `.docx` fixture matching `tests/spikes/onedrive_docx.py`.
 */
export function buildSpikeFixtureDocx(): Uint8Array {
  const enc = new TextEncoder();
  const contentTypes =
    `<?xml version='1.0' encoding='utf-8'?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml" />` +
    `<Default Extension="xml" ContentType="application/xml" />` +
    `<Default Extension="png" ContentType="image/png" />` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml" />` +
    `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml" />` +
    `</Types>`;

  const rootRels =
    `<?xml version='1.0' encoding='utf-8'?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml" />` +
    `</Relationships>`;

  const documentRels =
    `<?xml version='1.0' encoding='utf-8'?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml" />` +
    `<Relationship Id="rIdImage3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image-3.png" />` +
    `</Relationships>`;

  const styles =
    `<?xml version='1.0' encoding='utf-8'?>` +
    `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    [1, 2, 3, 4]
      .map(
        (level) =>
          `<w:style w:type="paragraph" w:styleId="Heading${level}">` +
          `<w:name w:val="heading ${level}" />` +
          `<w:pPr><w:outlineLvl w:val="${level - 1}" /></w:pPr>` +
          `</w:style>`,
      )
      .join("") +
    `</w:styles>`;

  const documentXml =
    `<?xml version='1.0' encoding='utf-8'?>` +
    `<w:document xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
    `xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
    `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ` +
    `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">` +
    `<w:body>` +
    `<w:sdt><w:sdtPr><w:id w:val="1" /><w:tag w:val="n_heading-v1" /></w:sdtPr>` +
    `<w:sdtContent><w:p><w:pPr><w:pStyle w:val="Heading1" /></w:pPr>` +
    `<w:r><w:t xml:space="preserve">Stable &lt;title&gt; &amp; text</w:t></w:r></w:p></w:sdtContent></w:sdt>` +
    `<w:sdt><w:sdtPr><w:id w:val="2" /><w:tag w:val="n_body" /></w:sdtPr>` +
    `<w:sdtContent><w:p><w:r><w:t xml:space="preserve">A plain paragraph.</w:t></w:r></w:p></w:sdtContent></w:sdt>` +
    `<w:sdt><w:sdtPr><w:id w:val="3" /><w:tag w:val="n_image" /></w:sdtPr>` +
    `<w:sdtContent><w:p><w:r><w:drawing><wp:inline>` +
    `<wp:extent cx="914400" cy="914400" />` +
    `<wp:docPr id="3" name="Picture 3" descr="Square &amp; sample" />` +
    `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="Picture 3" /><pic:cNvPicPr /></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="rIdImage3" /><a:stretch><a:fillRect /></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0" /><a:ext cx="914400" cy="914400" /></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst /></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p></w:sdtContent></w:sdt>` +
    `<w:sectPr /></w:body></w:document>`;

  return buildMinimalDocxZip({
    "[Content_Types].xml": enc.encode(contentTypes),
    "_rels/.rels": enc.encode(rootRels),
    "word/document.xml": enc.encode(documentXml),
    "word/_rels/document.xml.rels": enc.encode(documentRels),
    "word/styles.xml": enc.encode(styles),
    "word/media/image-3.png": new Uint8Array(SPIKE_FIXTURE_PNG),
  });
}

/**
 * Verifies a generated or Word-saved `.docx` against the spike invariants (#348).
 */
export function verifySpikeDocx(bytes: Uint8Array): SpikeDocxVerification {
  const entries = readZipEntries(bytes);
  const docBytes = entries.get("word/document.xml");
  if (!docBytes) {
    throw new Error("Invalid DOCX package: missing word/document.xml.");
  }
  const documentXml = Buffer.from(docBytes).toString("utf8");
  const relsBytes = entries.get("word/_rels/document.xml.rels");
  const rels = relsBytes ? parseRelationships(Buffer.from(relsBytes).toString("utf8")) : new Map<string, string>();

  const foundTags: string[] = [];
  const sdtPrRe = /<w:sdtPr\b[^>]*>([\s\S]*?)<\/w:sdtPr>/g;
  let sdtPrMatch: RegExpExecArray | null;
  while ((sdtPrMatch = sdtPrRe.exec(documentXml)) !== null) {
    const tagMatch = /<w:tag\b([^>]*?)\/?\s*>/.exec(sdtPrMatch[1]);
    const val = tagMatch ? getAttr(tagMatch[1], "w:val") : undefined;
    if (val) foundTags.push(val);
  }

  const foundSet = new Set(foundTags);
  const expectedSet = new Set<string>(SPIKE_EXPECTED_TAGS);
  const missingTags = SPIKE_EXPECTED_TAGS.filter((tag) => !foundSet.has(tag));
  const extraTags = [...foundSet].filter((tag) => !expectedSet.has(tag));
  const allExpectedTagsPresent = missingTags.length === 0;

  const hasTrackedChanges = /<w:(?:ins|del)\b/.test(documentXml);

  const texts: string[] = [];
  const textRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g;
  let textMatch: RegExpExecArray | null;
  while ((textMatch = textRe.exec(documentXml)) !== null) {
    texts.push(unescapeXml(textMatch[1]));
  }

  const docPrMatch = /<wp:docPr\b([^>]*?)\/?\s*>/.exec(documentXml);
  const altFound = docPrMatch ? (getAttr(docPrMatch[1], "descr") ?? null) : null;
  const altPreserved = altFound === SPIKE_FIXTURE_ALT;

  const blipMatch = /<a:blip\b([^>]*?)\/?\s*>/.exec(documentXml);
  const embedId = blipMatch ? getAttr(blipMatch[1], "r:embed") : undefined;
  const imageTarget = embedId ? (rels.get(embedId) ?? null) : null;
  const resolvedPart = imageTarget ? resolveWordPartPath(imageTarget) : null;
  const imageBytes = resolvedPart ? entries.get(resolvedPart) : undefined;
  const imagePresent = Boolean(imageBytes && imageBytes.byteLength > 0);
  const imageSha256 = imageBytes ? createHash("sha256").update(imageBytes).digest("hex") : null;
  const imageBytesExactMatch = imageSha256 === SPIKE_FIXTURE_PNG_SHA256;

  let parseDocxResult: SpikeDocxParseOutcome;
  try {
    const parsed = parseDocx(bytes, {
      fileId: "fixture!012345",
      revisionId: "spike",
      path: "fixture",
    });
    const children = parsed.page.sections[0]?.children ?? [];
    const heading = children.find((node) => node.kind === "prose" && node.tag === "h1");
    parseDocxResult = {
      ok: true,
      nodeCount: children.length,
      mediaCount: parsed.media.size,
      title: heading && heading.kind === "prose" ? (heading.text ?? "") : "",
    };
  } catch (err) {
    parseDocxResult = {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  return {
    passed: allExpectedTagsPresent && imagePresent && parseDocxResult.ok,
    foundTags,
    missingTags,
    extraTags,
    allExpectedTagsPresent,
    hasTrackedChanges,
    texts,
    altFound,
    altPreserved,
    imagePresent,
    imageTarget,
    imageSha256,
    imageBytesExactMatch,
    parseDocxResult,
  };
}

/**
 * Restricts outbound Microsoft download redirects and upload URLs to HTTPS Microsoft hosts.
 */
export function isAllowedMicrosoftDownloadUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  if (url.port && url.port !== "443") return false;
  const host = url.hostname.toLowerCase();
  return ALLOWED_DOWNLOAD_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

async function readCappedBytes(response: Response): Promise<Uint8Array | null> {
  const declared = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > SPIKE_MAX_DOCX_BYTES) return null;
  if (!response.body) return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > SPIKE_MAX_DOCX_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function redactToken(text: string, token: string): string {
  if (!token) return text;
  return text.split(token).join("[redacted]");
}

/**
 * Downloads a OneDrive `.docx` via Microsoft Graph, validating `itemId`,
 * following only HTTPS Microsoft redirect hosts, and never forwarding the
 * bearer token off `graph.microsoft.com`.
 */
export async function downloadSpikeDocxFromGraph(
  token: string,
  itemId: string,
): Promise<{ status: number; bytes?: Uint8Array; error?: string }> {
  if (!isOneDriveItemId(itemId)) {
    return { status: 400, error: "Invalid OneDrive item ID." };
  }
  if (!token) {
    return { status: 401, error: "Missing bearer token." };
  }

  let target = `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(itemId)}/content`;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!isAllowedMicrosoftDownloadUrl(target)) {
      return { status: 502, error: "Refused redirect to disallowed host." };
    }
    const sendAuth = new URL(target).hostname.toLowerCase() === "graph.microsoft.com";
    let res: Response;
    try {
      res = await fetch(target, {
        method: "GET",
        cache: "no-store",
        headers: sendAuth ? { Authorization: `Bearer ${token}` } : {},
        redirect: "manual",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Download request failed.";
      return { status: 502, error: redactToken(message, token) };
    }
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) return { status: 502, error: "Redirect missing Location header." };
      try {
        target = new URL(location, target).toString();
      } catch {
        return { status: 502, error: "Invalid redirect Location URL." };
      }
      continue;
    }
    if (!res.ok) {
      return { status: res.status, error: `Graph download returned HTTP ${res.status}.` };
    }
    const bytes = await readCappedBytes(res);
    if (!bytes || bytes.byteLength === 0) {
      return { status: 413, error: "Downloaded DOCX was empty or exceeded 10 MB cap." };
    }
    return { status: 200, bytes };
  }
  return { status: 502, error: "Too many redirects downloading DOCX." };
}
