"""Write and verify a small OOXML fixture for the OneDrive staging spike (#324)."""

import argparse
import base64
import io
from pathlib import Path
import re
import xml.etree.ElementTree as ET
from zipfile import ZIP_DEFLATED, ZipFile


NS = {
    "w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "wp": "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "pic": "http://schemas.openxmlformats.org/drawingml/2006/picture",
}
PACKAGE_REL = "http://schemas.openxmlformats.org/package/2006/relationships"
CONTENT_TYPES = "http://schemas.openxmlformats.org/package/2006/content-types"
DOCX_PART = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"
STYLES_PART = "application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"

for prefix, namespace in NS.items():
    ET.register_namespace(prefix, namespace)


def qname(key):
    prefix, name = key.split(":")
    return f"{{{NS[prefix]}}}{name}"


def element(parent, key, **attributes):
    node = ET.Element(qname(key), attributes)
    if parent is not None:
        parent.append(node)
    return node


def relationship(parent, id_, kind, target):
    ET.SubElement(parent, "Relationship", Id=id_, Type=f"{NS['r']}/{kind}", Target=target)


def picture(paragraph, ordinal, alt, relation_id):
    # The fixture has a square PNG. Use a one-inch square so it is easy to see in Word.
    size = {"cx": "914400", "cy": "914400"}
    drawing = element(element(paragraph, "w:r"), "w:drawing")
    inline = element(drawing, "wp:inline")
    element(inline, "wp:extent", **size)
    element(inline, "wp:docPr", id=str(ordinal), name=f"Picture {ordinal}", descr=alt)
    graphic = element(inline, "a:graphic")
    data = element(graphic, "a:graphicData", uri=NS["pic"])
    image = element(data, "pic:pic")

    properties = element(image, "pic:nvPicPr")
    element(properties, "pic:cNvPr", id="0", name=f"Picture {ordinal}")
    element(properties, "pic:cNvPicPr")
    fill = element(image, "pic:blipFill")
    element(fill, "a:blip", **{qname("r:embed"): relation_id})
    element(element(fill, "a:stretch"), "a:fillRect")
    shape = element(image, "pic:spPr")
    transform = element(shape, "a:xfrm")
    element(transform, "a:off", x="0", y="0")
    element(transform, "a:ext", **size)
    element(element(shape, "a:prstGeom", prst="rect"), "a:avLst")


def heading_styles():
    styles = element(None, "w:styles")
    for level in range(1, 5):
        style = element(styles, "w:style", **{qname("w:type"): "paragraph", qname("w:styleId"): f"Heading{level}"})
        element(style, "w:name", **{qname("w:val"): f"heading {level}"})
        properties = element(style, "w:pPr")
        element(properties, "w:outlineLvl", **{qname("w:val"): str(level - 1)})
    return styles


def export_page(page, images):
    """Export plain heading, paragraph and PNG nodes from the Pagefirst Page shape."""
    document = element(None, "w:document")
    body = element(document, "w:body")
    root_rels = ET.Element("Relationships", xmlns=PACKAGE_REL)
    relationship(root_rels, "rId1", "officeDocument", "word/document.xml")
    document_rels = ET.Element("Relationships", xmlns=PACKAGE_REL)
    relationship(document_rels, "rIdStyles", "styles", "styles.xml")
    types = ET.Element("Types", xmlns=CONTENT_TYPES)
    for extension, mimetype in (("rels", "application/vnd.openxmlformats-package.relationships+xml"),
                                ("xml", "application/xml"), ("png", "image/png")):
        ET.SubElement(types, "Default", Extension=extension, ContentType=mimetype)
    ET.SubElement(types, "Override", PartName="/word/document.xml", ContentType=DOCX_PART)
    ET.SubElement(types, "Override", PartName="/word/styles.xml", ContentType=STYLES_PART)

    ids = set()
    media = {}
    for section in page["sections"]:
        for node in section["children"]:
            id_ = node["id"]
            if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", id_) or id_ in ids:
                raise ValueError(f"Unsupported or duplicate fixture node ID: {id_}")
            if node["kind"] != "prose" or node["tag"] not in {"h1", "h2", "h3", "h4", "p", "img"} or node.get("marks"):
                raise ValueError("This fixture supports plain headings, paragraphs and PNG images")
            ids.add(id_)
            ordinal = len(ids)
            control = element(body, "w:sdt")
            properties = element(control, "w:sdtPr")
            element(properties, "w:id", **{qname("w:val"): str(ordinal)})
            element(properties, "w:tag", **{qname("w:val"): id_})
            paragraph = element(element(control, "w:sdtContent"), "w:p")
            if node["tag"] == "img":
                source = node["image"]
                png = images[source["driveFileId"]]
                if not png.startswith(b"\x89PNG\r\n\x1a\n"):
                    raise ValueError("Expected a PNG fixture")
                target = f"media/image-{ordinal}.png"
                media[f"word/{target}"] = png
                relation_id = f"rIdImage{ordinal}"
                relationship(document_rels, relation_id, "image", target)
                picture(paragraph, ordinal, source["alt"], relation_id)
            else:
                if node["tag"].startswith("h"):
                    paragraph_properties = element(paragraph, "w:pPr")
                    element(paragraph_properties, "w:pStyle", **{qname("w:val"): f"Heading{node['tag'][1]}"})
                run = element(paragraph, "w:r")
                text = element(run, "w:t", **{"{http://www.w3.org/XML/1998/namespace}space": "preserve"})
                text.text = node.get("text", "")
    element(body, "w:sectPr")

    package = io.BytesIO()
    with ZipFile(package, "w", ZIP_DEFLATED) as archive:
        for path, node in {
            "[Content_Types].xml": types, "_rels/.rels": root_rels,
            "word/document.xml": document, "word/_rels/document.xml.rels": document_rels,
            "word/styles.xml": heading_styles(),
        }.items():
            archive.writestr(path, ET.tostring(node, encoding="utf-8", xml_declaration=True))
        for path, png in media.items():
            archive.writestr(path, png)
    return package.getvalue()


def verify_fixture():
    png = base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAACXBIWXMAAAPoAAAD6AG1e1Jr"
        "AAAAGUlEQVQokWPwd3tKEmIY1eA2Gkr+wzVpAABe7noQqQ0f8gAAAABJRU5ErkJggg=="
    )
    page = {
        "fileId": "fixture!012345", "revisionId": "fixture-revision", "path": "fixture",
        "metadata": {},
        "sections": [{"id": "section_1", "style": [], "children": [
            {"kind": "prose", "id": "n_heading-v1", "tag": "h1", "text": "Stable <title> & text"},
            {"kind": "prose", "id": "n_body", "tag": "p", "text": "A plain paragraph."},
            {"kind": "prose", "id": "n_image", "tag": "img",
             "image": {"driveFileId": "fixture_image", "alt": "Square & sample"}},
        ]}],
    }
    payload = export_page(page, {"fixture_image": png})
    with ZipFile(io.BytesIO(payload)) as archive:
        assert archive.testzip() is None
        document = ET.fromstring(archive.read("word/document.xml"))
        id_attribute = qname("w:val")
        tags = document.findall(".//w:sdtPr/w:tag", NS)
        assert [tag.get(id_attribute) for tag in tags] == ["n_heading-v1", "n_body", "n_image"]
        assert [text.text for text in document.findall(".//w:t", NS)] == ["Stable <title> & text", "A plain paragraph."]
        assert document.find(".//wp:docPr", NS).get("descr") == "Square & sample"
        image = document.find(".//a:blip", NS)
        embed = image.get(qname("r:embed"))
        relationships = ET.fromstring(archive.read("word/_rels/document.xml.rels"))
        relationship_ = relationships.find(f"{{{PACKAGE_REL}}}Relationship[@Id='{embed}']")
        assert relationship_.get("Type") == f"{NS['r']}/image"
        target = relationship_.get("Target")
        assert target.startswith("media/")
        assert archive.read(f"word/{target}") == png
    return payload


EXPECTED_TAGS = ["n_heading-v1", "n_body", "n_image"]
EXPECTED_ALT = "Square & sample"
FIXTURE_PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAACXBIWXMAAAPoAAAD6AG1e1Jr"
    "AAAAGUlEQVQokWPwd3tKEmIY1eA2Gkr+wzVpAABe7noQqQ0f8gAAAABJRU5ErkJggg=="
)


def resolve_word_part(target):
    if not target or "\x00" in target or "\\" in target:
        return None
    trimmed = target.lstrip("/")
    segments = trimmed.split("/")
    if any(seg in ("", ".", "..") for seg in segments):
        return None
    return trimmed if trimmed.startswith("word/") else f"word/{trimmed}"


def verify_docx_file(path):
    """Verify an arbitrary fixture (including after Word for the web saves it)."""
    data = Path(path).read_bytes()
    with ZipFile(io.BytesIO(data)) as archive:
        bad_member = archive.testzip()
        if bad_member is not None:
            raise SystemExit(f"FAIL: corrupt ZIP entry: {bad_member}")
        names = set(archive.namelist())
        if "word/document.xml" not in names:
            raise SystemExit("FAIL: missing word/document.xml")

        document = ET.fromstring(archive.read("word/document.xml"))
        id_attribute = qname("w:val")
        found_tags = [tag.get(id_attribute) for tag in document.findall(".//w:sdtPr/w:tag", NS) if tag.get(id_attribute)]
        missing_tags = [tag for tag in EXPECTED_TAGS if tag not in found_tags]
        extra_tags = [tag for tag in dict.fromkeys(found_tags) if tag not in EXPECTED_TAGS]

        tracked_changes = bool(document.findall(".//w:ins", NS) or document.findall(".//w:del", NS))
        texts = [node.text or "" for node in document.findall(".//w:t", NS)]
        doc_pr = document.find(".//wp:docPr", NS)
        alt_found = doc_pr.get("descr") if doc_pr is not None else None
        alt_ok = alt_found == EXPECTED_ALT

        image = document.find(".//a:blip", NS)
        image_target = None
        image_present = False
        image_exact = False
        if image is not None and "word/_rels/document.xml.rels" in names:
            embed = image.get(qname("r:embed"))
            relationships = ET.fromstring(archive.read("word/_rels/document.xml.rels"))
            rel = relationships.find(f"{{{PACKAGE_REL}}}Relationship[@Id='{embed}']") if embed else None
            if rel is not None:
                image_target = rel.get("Target")
                part = resolve_word_part(image_target)
                if part and part in names:
                    embedded = archive.read(part)
                    image_present = len(embedded) > 0
                    image_exact = embedded == FIXTURE_PNG

        print(f"tags found: {found_tags}")
        print(f"missing tags: {missing_tags}")
        if extra_tags:
            print(f"extra tags: {extra_tags}")
        print(f"tracked changes (w:ins/w:del): {tracked_changes}")
        print(f"alt text: {alt_found!r} (matches fixture: {alt_ok})")
        print(f"image target: {image_target!r} (present: {image_present}, exact bytes: {image_exact})")
        if not image_exact and image_present:
            print("note: Word may have re-encoded the embedded PNG.")
        print(f"text runs ({len(texts)}): {texts}")

        if missing_tags or not image_present:
            raise SystemExit("FAIL: required content-control tags or embedded image missing.")
        print("PASS: required content-control tags and embedded image are present.")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--output", type=Path, help="Write the verified fixture for a disposable staging upload.")
    cli.add_argument("--verify", type=Path, help="Verify a downloaded DOCX after saving in Word.")
    args = cli.parse_args()
    if args.verify:
        verify_docx_file(args.verify)
    else:
        result = verify_fixture()
        if args.output:
            args.output.write_bytes(result)
        print("DOCX fixture retains the node IDs, text, image relationship, image bytes, and alt text.")
