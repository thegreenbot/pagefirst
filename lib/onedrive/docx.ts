import { deflateRawSync, inflateRawSync } from "node:zlib";
import { resolvePagePath } from "@/lib/content/slug";
import type { Node, Page, ProseTag } from "@/lib/page/types";
import { toSafeMediaId } from "./ids";

export type ParsedDocxMedia = {
  bytes: Uint8Array;
  contentType: string;
};

export type ParsedDocxResult = {
  page: Page;
  media: Map<string, ParsedDocxMedia>;
};

const LOCAL_FILE_HEADER_SIG = 0x04034b50;
const CENTRAL_DIR_HEADER_SIG = 0x02014b50;
const END_OF_CENTRAL_DIR_SIG = 0x06054b50;

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function assertSafeZipPath(entryName: string): void {
  if (!entryName || entryName.includes("\0")) {
    throw new Error(`Unsafe ZIP entry path: ${JSON.stringify(entryName)}`);
  }
  if (entryName.startsWith("/") || entryName.startsWith("\\") || entryName.includes("\\")) {
    throw new Error(`Unsafe ZIP entry path: ${entryName}`);
  }
  const segments = entryName.split("/");
  if (segments.some((seg) => seg === "..")) {
    throw new Error(`Zip-slip path rejected: ${entryName}`);
  }
}

export function readZipEntries(archive: Uint8Array): Map<string, Uint8Array> {
  const buf = Buffer.from(archive.buffer, archive.byteOffset, archive.byteLength);
  if (buf.length < 22) throw new Error("Invalid ZIP archive: too short.");

  let eocdOffset = -1;
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === END_OF_CENTRAL_DIR_SIG) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) throw new Error("Invalid ZIP archive: missing end of central directory.");

  const entryCount = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  const entries = new Map<string, Uint8Array>();
  let offset = cdOffset;

  for (let i = 0; i < entryCount; i++) {
    if (offset + 46 > buf.length || buf.readUInt32LE(offset) !== CENTRAL_DIR_HEADER_SIG) {
      throw new Error("Invalid ZIP archive: corrupt central directory header.");
    }
    const method = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localHeaderOffset = buf.readUInt32LE(offset + 42);

    const name = buf.subarray(offset + 46, offset + 46 + nameLen).toString("utf8");
    offset += 46 + nameLen + extraLen + commentLen;

    assertSafeZipPath(name);
    if (name.endsWith("/")) continue;

    if (
      localHeaderOffset + 30 > buf.length ||
      buf.readUInt32LE(localHeaderOffset) !== LOCAL_FILE_HEADER_SIG
    ) {
      throw new Error(`Invalid ZIP archive: corrupt local header for ${name}.`);
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buf.length) {
      throw new Error(`Invalid ZIP archive: truncated entry ${name}.`);
    }
    const raw = buf.subarray(dataStart, dataEnd);
    if (method === 0) {
      entries.set(name, new Uint8Array(raw));
    } else if (method === 8) {
      entries.set(name, new Uint8Array(inflateRawSync(raw)));
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for ${name}.`);
    }
  }

  return entries;
}

/** Builds a valid deflated ZIP archive in memory (used by unit tests). */
export function buildMinimalDocxZip(entries: Record<string, Uint8Array>): Uint8Array {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const [name, data] of Object.entries(entries)) {
    assertSafeZipPath(name);
    const nameBuf = Buffer.from(name, "utf8");
    const uncompressed = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    const compressed = deflateRawSync(uncompressed);
    const crc = crc32(uncompressed);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(LOCAL_FILE_HEADER_SIG, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0, 6); // flags
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0, 12); // mod date
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(CENTRAL_DIR_HEADER_SIG, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0, 8); // flags
    centralHeader.writeUInt16LE(8, 10); // deflate
    centralHeader.writeUInt16LE(0, 12); // mod time
    centralHeader.writeUInt16LE(0, 14); // mod date
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  const count = Object.keys(entries).length;
  eocd.writeUInt32LE(END_OF_CENTRAL_DIR_SIG, 0);
  eocd.writeUInt16LE(0, 4); // disk num
  eocd.writeUInt16LE(0, 6); // cd disk
  eocd.writeUInt16LE(count, 8);
  eocd.writeUInt16LE(count, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // comment len

  return new Uint8Array(Buffer.concat([...localParts, centralBuf, eocd]));
}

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

function contentTypeForPath(target: string): string {
  const lower = target.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  return "application/octet-stream";
}

function parseRelationships(relsXml: string): Map<string, string> {
  const rels = new Map<string, string>();
  const re = /<Relationship\b([^>]*?)\/?\s*>/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(relsXml)) !== null) {
    const attrs = match[1];
    const id = getAttr(attrs, "Id");
    const target = getAttr(attrs, "Target");
    if (id && target) rels.set(id, target);
  }
  return rels;
}

function headingTagForStyle(styleId: string | undefined): ProseTag {
  if (!styleId) return "p";
  const match = /^Heading([1-4])$/.exec(styleId);
  if (match) return `h${match[1]}` as ProseTag;
  return "p";
}

export function parseDocx(
  bytes: Uint8Array,
  meta: { fileId: string; revisionId: string; path?: string; title?: string },
): ParsedDocxResult {
  const entries = readZipEntries(bytes);
  const docBytes = entries.get("word/document.xml");
  if (!docBytes) {
    throw new Error("Invalid DOCX package: missing word/document.xml.");
  }

  const documentXml = Buffer.from(docBytes).toString("utf8");
  const relsBytes = entries.get("word/_rels/document.xml.rels");
  const rels = relsBytes ? parseRelationships(Buffer.from(relsBytes).toString("utf8")) : new Map<string, string>();

  const children: Node[] = [];
  const media = new Map<string, ParsedDocxMedia>();

  const sdtRe = /<w:sdt\b[^>]*>([\s\S]*?)<\/w:sdt>/g;
  let sdtMatch: RegExpExecArray | null;
  let index = 0;

  while ((sdtMatch = sdtRe.exec(documentXml)) !== null) {
    index += 1;
    const sdtInner = sdtMatch[1];
    const tagMatch = /<w:tag\b([^>]*?)\/?\s*>/.exec(sdtInner);
    const nodeId = (tagMatch ? getAttr(tagMatch[1], "w:val") : undefined) ?? `n_${index}`;

    const contentMatch = /<w:sdtContent\b[^>]*>([\s\S]*?)<\/w:sdtContent>/.exec(sdtInner);
    const contentXml = contentMatch ? contentMatch[1] : sdtInner;

    const blipMatch = /<a:blip\b([^>]*?)\/?\s*>/.exec(contentXml);
    const embedId = blipMatch ? getAttr(blipMatch[1], "r:embed") : undefined;

    if (embedId) {
      const target = rels.get(embedId);
      if (!target) {
        throw new Error(`Missing DOCX relationship for image embed ID: ${embedId}`);
      }
      assertSafeZipPath(target);
      const partPath = target.startsWith("word/") ? target : `word/${target}`;
      const imgBytes = entries.get(partPath);
      if (!imgBytes) {
        throw new Error(`Missing DOCX media part: ${partPath}`);
      }
      const docPrMatch = /<wp:docPr\b([^>]*?)\/?\s*>/.exec(contentXml);
      const alt = (docPrMatch ? getAttr(docPrMatch[1], "descr") : undefined) ?? "";
      const safeMediaId = toSafeMediaId(meta.fileId, target);
      media.set(safeMediaId, {
        bytes: imgBytes,
        contentType: contentTypeForPath(target),
      });
      children.push({
        kind: "prose",
        id: nodeId,
        tag: "img",
        image: { driveFileId: safeMediaId, alt },
      });
      continue;
    }

    const styleMatch = /<w:pStyle\b([^>]*?)\/?\s*>/.exec(contentXml);
    const styleId = styleMatch ? getAttr(styleMatch[1], "w:val") : undefined;
    const tag = headingTagForStyle(styleId);

    const textParts: string[] = [];
    const textRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g;
    let textMatch: RegExpExecArray | null;
    while ((textMatch = textRe.exec(contentXml)) !== null) {
      textParts.push(unescapeXml(textMatch[1]));
    }

    children.push({
      kind: "prose",
      id: nodeId,
      tag,
      text: textParts.join(""),
    });
  }

  const metadata: Record<string, string> = {};
  const sections = [
    {
      id: "section_1",
      style: [],
      children,
    },
  ];

  return {
    page: {
      fileId: meta.fileId,
      revisionId: meta.revisionId,
      path: meta.path
        ? meta.path
        : resolvePagePath({ metadata, sections, docTitle: meta.title }),
      metadata,
      sections,
    },
    media,
  };
}
