import zlib from "node:zlib";

/**
 * Document generation for OCEAN AI.
 *
 * Everything here is written from scratch with node built-ins: a ZIP writer for
 * the Office formats, a small PDF writer for text documents, and plain-text
 * serialisers for the rest. No dependencies, no external service, so a file
 * request works even when every model provider is down.
 */

export const DOCUMENT_FORMATS = {
  pdf: { label: "PDF", mime: "application/pdf", ext: "pdf", kind: "document" },
  docx: { label: "Word document", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ext: "docx", kind: "document" },
  xlsx: { label: "Excel workbook", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ext: "xlsx", kind: "sheet" },
  pptx: { label: "PowerPoint deck", mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", ext: "pptx", kind: "deck" },
  csv: { label: "CSV", mime: "text/csv", ext: "csv", kind: "text" },
  tsv: { label: "TSV", mime: "text/tab-separated-values", ext: "tsv", kind: "text" },
  md: { label: "Markdown", mime: "text/markdown", ext: "md", kind: "text" },
  txt: { label: "Text", mime: "text/plain", ext: "txt", kind: "text" },
  html: { label: "HTML page", mime: "text/html", ext: "html", kind: "text" },
  json: { label: "JSON", mime: "application/json", ext: "json", kind: "text" },
  svg: { label: "SVG image", mime: "image/svg+xml", ext: "svg", kind: "text" },
  ics: { label: "Calendar", mime: "text/calendar", ext: "ics", kind: "text" },
  vcf: { label: "Contact card", mime: "text/vcard", ext: "vcf", kind: "text" },
  zip: { label: "ZIP archive", mime: "application/zip", ext: "zip", kind: "archive" },
};

export function normalizeFormat(value) {
  const raw = String(value || "").toLowerCase().replace(/^\./, "").trim();
  const aliases = {
    markdown: "md", text: "txt", word: "docx", doc: "docx", excel: "xlsx", spreadsheet: "xlsx",
    powerpoint: "pptx", slides: "pptx", deck: "pptx", "json file": "json", webpage: "html",
    page: "html", calendar: "ics", contact: "vcf", archive: "zip",
  };
  const format = aliases[raw] || raw;
  return DOCUMENT_FORMATS[format] ? format : null;
}

export function safeFilename(title, ext) {
  const base = String(title || "ocean-file")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80) || "ocean-file";
  const clean = base.endsWith("." + ext) ? base.slice(0, -(ext.length + 1)) : base;
  return clean + "." + ext;
}

/* ---------------- text helpers ---------------- */

export function escapeXml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
}

function stripControls(value) {
  return String(value ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
}

function csvCell(value, delimiter = ",") {
  const text = stripControls(value);
  if (/["\n\r]/.test(text) || text.includes(delimiter)) return '"' + text.replace(/"/g, '""') + '"';
  return text;
}

export function toCsv(rows, delimiter = ",") {
  return rows.map((row) => (Array.isArray(row) ? row : [row]).map((cell) => csvCell(cell, delimiter)).join(delimiter)).join("\r\n") + "\r\n";
}

/* ---------------- CRC32 + ZIP ---------------- */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let crc = -1;
  for (let i = 0; i < buffer.length; i += 1) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buffer[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}

function dosTime(date = new Date()) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

/**
 * Build a ZIP archive from { name, data } entries. Entries are deflated unless
 * compress is false. Returns a Buffer.
 */
export function zip(entries, { compress = true, date = new Date() } = {}) {
  const { time, day } = dosTime(date);
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name.replace(/\\/g, "/"), "utf8");
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data), "utf8");
    const deflated = compress ? zlib.deflateRawSync(raw, { level: 6 }) : raw;
    const body = compress ? deflated : raw;
    const method = compress ? 8 : 0;
    const crc = crc32(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(day, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += local.length + name.length + body.length;
  }
  const centralBuffer = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuffer, eocd]);
}

export function unzip(buffer) {
  const out = new Map();
  let pointer = 0;
  while (pointer + 4 <= buffer.length && buffer.readUInt32LE(pointer) === 0x04034b50) {
    const method = buffer.readUInt16LE(pointer + 8);
    const compressedSize = buffer.readUInt32LE(pointer + 18);
    const nameLength = buffer.readUInt16LE(pointer + 26);
    const extraLength = buffer.readUInt16LE(pointer + 28);
    const name = buffer.toString("utf8", pointer + 30, pointer + 30 + nameLength);
    const start = pointer + 30 + nameLength + extraLength;
    const body = buffer.subarray(start, start + compressedSize);
    out.set(name, method === 8 ? zlib.inflateRawSync(body) : body);
    pointer = start + compressedSize;
  }
  return out;
}

/* ---------------- PDF ---------------- */

function pdfEscape(text) {
  return String(text)
    .replace(/\u2022/g, "-")
    .replace(/\u2014|\u2013/g, "-")
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201c|\u201d/g, '"')
    .replace(/[^\u0000-\u00ff]/g, "?")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)")
    .replace(/\r/g, "");
}

function wrapText(text, maxChars) {
  const lines = [];
  for (const paragraph of String(text ?? "").split(/\r?\n/)) {
    if (!paragraph.trim()) {
      lines.push("");
      continue;
    }
    let line = "";
    for (const word of paragraph.split(/\s+/)) {
      if (!line) {
        line = word;
      } else if ((line + " " + word).length <= maxChars) {
        line += " " + word;
      } else {
        lines.push(line);
        line = word;
      }
      while (line.length > maxChars) {
        lines.push(line.slice(0, maxChars));
        line = line.slice(maxChars);
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

function buildPdf({ title, subtitle, sections = [] }) {
  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const margin = 64;
  const maxChars = 88;
  const bodySize = 10.5;

  const blocks = [];
  blocks.push({ size: 22, gapBefore: 0, gapAfter: 10, text: title || "Document" });
  if (subtitle) blocks.push({ size: 11, gapBefore: 0, gapAfter: 18, text: subtitle, color: "0.42 0.45 0.43" });
  for (const section of sections) {
    if (section.heading) blocks.push({ size: 13.5, gapBefore: 12, gapAfter: 5, text: section.heading });
    for (const line of String(section.body || "").split(/\r?\n/)) {
      for (const wrapped of wrapText(line, maxChars)) blocks.push({ size: bodySize, gapBefore: 0, gapAfter: 0, text: wrapped });
    }
    for (const bullet of section.bullets || []) {
      const wrapped = wrapText("•  " + bullet, maxChars);
      wrapped.forEach((line, index) => blocks.push({ size: bodySize, gapBefore: index === 0 ? 2 : 0, gapAfter: 0, text: line }));
    }
  }

  const pages = [];
  let current = [];
  let y = pageHeight - margin;
  for (const block of blocks) {
    const height = block.size * 1.32 + block.gapBefore + block.gapAfter;
    if (y - height < margin + 24) {
      pages.push(current);
      current = [];
      y = pageHeight - margin;
    }
    y -= block.gapBefore;
    block.y = y;
    y -= block.size * 1.32 + block.gapAfter;
    current.push(block);
  }
  if (current.length || !pages.length) pages.push(current);

  const objects = [];
  const add = (body) => {
    objects.push(body);
    return objects.length;
  };
  const catalogId = add(null);
  const pagesId = add(null);
  const fontId = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const boldId = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");

  const pageIds = [];
  pages.forEach((blocksOnPage, index) => {
    let stream = "";
    for (const block of blocksOnPage) {
      const font = block.size >= 13 ? "/F2" : "/F1";
      const color = block.color || "0.09 0.10 0.09";
      stream += "BT\n";
      stream += color + " rg\n";
      stream += font + " " + block.size.toFixed(2) + " Tf\n";
      stream += "1 0 0 1 " + margin + " " + block.y.toFixed(2) + " Tm\n";
      stream += "(" + pdfEscape(block.text) + ") Tj\n";
      stream += "ET\n";
    }
    stream += "BT\n0.55 0.57 0.55 rg\n/F1 8.5 Tf\n1 0 0 1 " + margin + " 28 Tm\n(" + pdfEscape((title || "OCEAN AI") + "  ·  page " + (index + 1) + " of " + pages.length) + ") Tj\nET\n";
    const contentId = add("<< /Length " + Buffer.byteLength(stream) + " >>\nstream\n" + stream + "endstream");
    pageIds.push(add("<< /Type /Page /Parent " + pagesId + " 0 R /MediaBox [0 0 " + pageWidth + " " + pageHeight + "] /Resources << /Font << /F1 " + fontId + " 0 R /F2 " + boldId + " 0 R >> >> /Contents " + contentId + " 0 R >>"));
  });

  objects[catalogId - 1] = "<< /Type /Catalog /Pages " + pagesId + " 0 R >>";
  objects[pagesId - 1] = "<< /Type /Pages /Kids [" + pageIds.map((id) => id + " 0 R").join(" ") + "] /Count " + pageIds.length + " >>";
  const infoId = add("<< /Title (" + pdfEscape(title || "Document") + ") /Producer (OCEAN AI) /Creator (OCEAN AI) >>");

  let pdf = "%PDF-1.4\n%âãÏÓ\n";
  const offsets = [0];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += index + 1 + " 0 obj\n" + body + "\nendobj\n";
  });
  const xrefOffset = Buffer.byteLength(pdf);
  pdf += "xref\n0 " + (objects.length + 1) + "\n";
  pdf += "0000000000 65535 f \n";
  for (let i = 1; i <= objects.length; i += 1) pdf += String(offsets[i]).padStart(10, "0") + " 00000 n \n";
  pdf += "trailer\n<< /Size " + (objects.length + 1) + " /Root " + catalogId + " 0 R /Info " + infoId + " 0 R >>\nstartxref\n" + xrefOffset + "\n%%EOF\n";
  return Buffer.from(pdf, "latin1");
}


/* ---------------- DOCX ---------------- */

function docxParagraph(text, { style = null, bold = false, bullet = false, size = null } = {}) {
  const props = [];
  if (style) props.push('<w:pStyle w:val="' + style + '"/>');
  if (bullet) props.push('<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>');
  const runProps = [];
  if (bold) runProps.push("<w:b/>");
  if (size) runProps.push('<w:sz w:val="' + size + '"/>');
  const rPr = runProps.length ? "<w:rPr>" + runProps.join("") + "</w:rPr>" : "";
  const pPr = props.length ? "<w:pPr>" + props.join("") + "</w:pPr>" : "";
  return "<w:p>" + pPr + "<w:r>" + rPr + '<w:t xml:space="preserve">' + escapeXml(text) + "</w:t></w:r></w:p>";
}

function buildDocx({ title, subtitle, sections = [] }) {
  const body = [];
  if (title) body.push(docxParagraph(title, { style: "Title" }));
  if (subtitle) body.push(docxParagraph(subtitle, { style: "Subtitle" }));
  for (const section of sections) {
    if (section.heading) body.push(docxParagraph(section.heading, { style: "Heading1" }));
    for (const paragraph of String(section.body || "").split(/\r?\n/)) {
      if (paragraph.trim()) body.push(docxParagraph(paragraph));
    }
    for (const bullet of section.bullets || []) body.push(docxParagraph(bullet, { bullet: true }));
  }
  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    "<w:body>" + body.join("") +
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>' +
    "</w:body></w:document>";

  const styles =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault>' +
    '<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="52"/><w:color w:val="111814"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:rPr><w:sz w:val="26"/><w:color w:val="6B7A70"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:rPr><w:b/><w:sz w:val="32"/><w:color w:val="1E2A22"/></w:rPr><w:pPr><w:spacing w:before="280" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr></w:style>' +
    "</w:styles>";

  const numbering =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/></w:rPr></w:lvl></w:abstractNum>' +
    '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>';

  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>' +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
    "</Types>";

  const rootRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>' +
    "</Relationships>";

  const documentRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>' +
    "</Relationships>";

  const now = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const core =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    "<dc:title>" + escapeXml(title || "Document") + "</dc:title>" +
    "<dc:creator>OCEAN AI</dc:creator>" +
    '<dcterms:created xsi:type="dcterms:W3CDTF">' + now + "</dcterms:created>" +
    '<dcterms:modified xsi:type="dcterms:W3CDTF">' + now + "</dcterms:modified>" +
    "</cp:coreProperties>";

  const app =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">' +
    "<Application>OCEAN AI</Application></Properties>";

  return zip([
    { name: "[Content_Types].xml", data: contentTypes },
    { name: "_rels/.rels", data: rootRels },
    { name: "docProps/core.xml", data: core },
    { name: "docProps/app.xml", data: app },
    { name: "word/document.xml", data: documentXml },
    { name: "word/styles.xml", data: styles },
    { name: "word/numbering.xml", data: numbering },
    { name: "word/_rels/document.xml.rels", data: documentRels },
  ]);
}

/* ---------------- XLSX ---------------- */

function columnName(index) {
  let name = "";
  let n = index + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    name = String.fromCharCode(65 + rem) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

function buildXlsx({ title, sheets = [] }) {
  const book = sheets.length ? sheets : [{ name: "Sheet1", rows: [] }];
  const sheetXml = book.map((sheet) => {
    const rows = (sheet.rows || []).map((row, rowIndex) => {
      const cells = (Array.isArray(row) ? row : [row]).map((value, colIndex) => {
        const ref = columnName(colIndex) + (rowIndex + 1);
        const numeric = typeof value === "number";
        if (numeric) return '<c r="' + ref + '"><v>' + Number(value) + "</v></c>";
        return '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + escapeXml(value == null ? "" : value) + "</t></is></c>";
      }).join("");
      return '<row r="' + (rowIndex + 1) + '">' + cells + "</row>";
    }).join("");
    return {
      name: String(sheet.name || "Sheet").replace(/[\\/*?:[\]]/g, " ").slice(0, 31) || "Sheet",
      xml:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        (rows ? "<sheetData>" + rows + "</sheetData>" : "<sheetData/>") +
        "</worksheet>",
    };
  });

  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    sheetXml.map((_, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join("") +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    "</Types>";

  const rootRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
    "</Relationships>";

  const workbook =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    "<sheets>" + sheetXml.map((sheet, i) => '<sheet name="' + escapeXml(sheet.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join("") + "</sheets>" +
    "</workbook>";

  const workbookRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    sheetXml.map((_, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join("") +
    '<Relationship Id="rId' + (sheetXml.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    "</Relationships>";

  const styles =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>' +
    '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>' +
    "</styleSheet>";

  const now = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const core =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    "<dc:title>" + escapeXml(title || "Workbook") + "</dc:title><dc:creator>OCEAN AI</dc:creator>" +
    '<dcterms:created xsi:type="dcterms:W3CDTF">' + now + "</dcterms:created>" +
    "</cp:coreProperties>";

  return zip([
    { name: "[Content_Types].xml", data: contentTypes },
    { name: "_rels/.rels", data: rootRels },
    { name: "docProps/core.xml", data: core },
    { name: "xl/workbook.xml", data: workbook },
    { name: "xl/_rels/workbook.xml.rels", data: workbookRels },
    { name: "xl/styles.xml", data: styles },
    ...sheetXml.map((sheet, i) => ({ name: "xl/worksheets/sheet" + (i + 1) + ".xml", data: sheet.xml })),
  ]);
}


/* ---------------- PPTX ---------------- */

const EMU_PER_INCH = 914400;

function buildPptx({ title, subtitle, sections = [] }) {
  const slides = [];
  slides.push({ title: title || "Untitled", body: subtitle ? [subtitle] : [] });
  for (const section of sections) {
    const bullets = [];
    if (section.body) {
      for (const line of String(section.body).split(/\r?\n/)) if (line.trim()) bullets.push(line.trim());
    }
    for (const bullet of section.bullets || []) bullets.push(String(bullet));
    slides.push({ title: section.heading || "Section", body: bullets });
  }
  const total = slides.length;
  const emu = (inches) => Math.round(inches * EMU_PER_INCH);

  const slideXml = (slide, index) => {
    const paragraphs = slide.body.length
      ? slide.body.map((line) => (
          '<a:p><a:r><a:rPr lang="en-US" sz="1800" dirty="0"/><a:t>' + escapeXml(line) + "</a:t></a:r></a:p>"
        )).join("")
      : '<a:p><a:r><a:rPr lang="en-US" sz="1800" dirty="0"/><a:t> </a:t></a:r></a:p>';
    return (
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
      '<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>' +
      '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>' +
      '<p:spPr><a:xfrm><a:off x="' + emu(0.7) + '" y="' + emu(0.45) + '"/><a:ext cx="' + emu(8.6) + '" cy="' + emu(0.9) + '"/></a:xfrm></p:spPr>' +
      '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="3000" b="1" dirty="0"/><a:t>' + escapeXml(slide.title) + "</a:t></a:r></a:p></p:txBody></p:sp>" +
      '<p:sp><p:nvSpPr><p:cNvPr id="3" name="Body"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph idx="1" type="body"/></p:nvPr></p:nvSpPr>' +
      '<p:spPr><a:xfrm><a:off x="' + emu(0.7) + '" y="' + emu(1.55) + '"/><a:ext cx="' + emu(8.6) + '" cy="' + emu(4.9) + '"/></a:xfrm></p:spPr>' +
      "<p:txBody><a:bodyPr/><a:lstStyle/>" + paragraphs + "</p:txBody></p:sp>" +
      '<p:sp><p:nvSpPr><p:cNvPr id="4" name="Footer"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="' + emu(0.7) + '" y="' + emu(6.85) + '"/><a:ext cx="' + emu(8.6) + '" cy="' + emu(0.3) + '"/></a:xfrm></p:spPr>' +
      '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="1000" dirty="0"/><a:t>' + escapeXml((title || "OCEAN AI") + "  ·  " + (index + 1) + " / " + total) + "</a:t></a:r></a:p></p:txBody></p:sp>" +
      "</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>"
    );
  };

  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' +
    '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>' +
    '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>' +
    '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' +
    slides.map((_, i) => '<Override PartName="/ppt/slides/slide' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>').join("") +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    "</Types>";

  const rootRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
    "</Relationships>";

  const presentation =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
    '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>' +
    "<p:sldIdLst>" + slides.map((_, i) => '<p:sldId id="' + (256 + i) + '" r:id="rId' + (i + 2) + '"/>').join("") + "</p:sldIdLst>" +
    '<p:sldSz cx="' + emu(10) + '" cy="' + emu(7.5) + '" type="screen4x3"/>' +
    '<p:notesSz cx="6858000" cy="9144000"/>' +
    "</p:presentation>";

  const presentationRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>' +
    slides.map((_, i) => '<Relationship Id="rId' + (i + 2) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide' + (i + 1) + '.xml"/>').join("") +
    '<Relationship Id="rId' + (slides.length + 2) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>' +
    "</Relationships>";

  const slideMaster =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
    '<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>' +
    '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title Placeholder"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>Title</a:t></a:r></a:p></p:txBody></p:sp>' +
    '<p:sp><p:nvSpPr><p:cNvPr id="3" name="Body Placeholder"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph idx="1" type="body"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>Body</a:t></a:r></a:p></p:txBody></p:sp>' +
    "</p:spTree></p:cSld>" +
    '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>' +
    '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>' +
    "</p:sldMaster>";

  const slideMasterRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>' +
    "</Relationships>";

  const slideLayout =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="obj" preserve="1">' +
    '<p:cSld name="Title and Content"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>' +
    '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>Click to edit</a:t></a:r></a:p></p:txBody></p:sp>' +
    '<p:sp><p:nvSpPr><p:cNvPr id="3" name="Content 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>Click to edit</a:t></a:r></a:p></p:txBody></p:sp>' +
    "</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>";

  const slideLayoutRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>' +
    "</Relationships>";

  const theme =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Ocean"><a:themeElements>' +
    '<a:clrScheme name="Ocean"><a:dk1><a:srgbClr val="111814"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1B2A22"/></a:dk2><a:lt2><a:srgbClr val="EFEADF"/></a:lt2><a:accent1><a:srgbClr val="F2A93B"/></a:accent1><a:accent2><a:srgbClr val="5AD6A2"/></a:accent2><a:accent3><a:srgbClr val="7FAEFF"/></a:accent3><a:accent4><a:srgbClr val="E5675C"/></a:accent4><a:accent5><a:srgbClr val="B78BE8"/></a:accent5><a:accent6><a:srgbClr val="8C9A90"/></a:accent6><a:hlink><a:srgbClr val="7FAEFF"/></a:hlink><a:folHlink><a:srgbClr val="B78BE8"/></a:folHlink></a:clrScheme>' +
    '<a:fontScheme name="Ocean"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>' +
    '<a:fmtScheme name="Ocean"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>' +
    "</a:themeElements></a:theme>";

  const now = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const core =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    "<dc:title>" + escapeXml(title || "Deck") + "</dc:title><dc:creator>OCEAN AI</dc:creator>" +
    '<dcterms:created xsi:type="dcterms:W3CDTF">' + now + "</dcterms:created>" +
    "</cp:coreProperties>";

  const slideRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>' +
    "</Relationships>";

  return zip([
    { name: "[Content_Types].xml", data: contentTypes },
    { name: "_rels/.rels", data: rootRels },
    { name: "docProps/core.xml", data: core },
    { name: "ppt/presentation.xml", data: presentation },
    { name: "ppt/_rels/presentation.xml.rels", data: presentationRels },
    { name: "ppt/slideMasters/slideMaster1.xml", data: slideMaster },
    { name: "ppt/slideMasters/_rels/slideMaster1.xml.rels", data: slideMasterRels },
    { name: "ppt/slideLayouts/slideLayout1.xml", data: slideLayout },
    { name: "ppt/slideLayouts/_rels/slideLayout1.xml.rels", data: slideLayoutRels },
    { name: "ppt/theme/theme1.xml", data: theme },
    ...slides.map((slide, i) => ({ name: "ppt/slides/slide" + (i + 1) + ".xml", data: slideXml(slide, i) })),
    ...slides.map((_, i) => ({ name: "ppt/slides/_rels/slide" + (i + 1) + ".xml.rels", data: slideRels })),
  ]);
}


/* ---------------- plain formats ---------------- */

function buildHtml({ title, subtitle, sections = [] }) {
  const body = sections.map((section) => {
    const heading = section.heading ? "<h2>" + escapeXml(section.heading) + "</h2>" : "";
    const paragraphs = String(section.body || "")
      .split(/\r?\n/)
      .filter((line) => line.trim())
      .map((line) => "<p>" + escapeXml(line) + "</p>")
      .join("");
    const bullets = (section.bullets || []).length
      ? "<ul>" + section.bullets.map((bullet) => "<li>" + escapeXml(bullet) + "</li>").join("") + "</ul>"
      : "";
    return "<section>" + heading + paragraphs + bullets + "</section>";
  }).join("\n");
  return (
    '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    "<title>" + escapeXml(title || "Document") + "</title>\n<style>\n" +
    ":root{color-scheme:light}body{margin:0;background:#f6f4ee;color:#1b211d;font:16px/1.65 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif}" +
    "main{max-width:760px;margin:0 auto;padding:56px 24px 80px}h1{font-size:40px;line-height:1.1;letter-spacing:-.03em;margin:0 0 8px}" +
    ".sub{color:#6b7a70;font-size:18px;margin:0 0 36px}h2{font-size:22px;margin:36px 0 10px;letter-spacing:-.01em}" +
    "p{margin:0 0 12px}ul{margin:0 0 16px;padding-left:22px}li{margin:4px 0}footer{margin-top:48px;color:#8b978f;font-size:12px;border-top:1px solid #ddd8cc;padding-top:14px}" +
    "</style>\n</head>\n<body>\n<main>\n<h1>" + escapeXml(title || "Document") + "</h1>\n" +
    (subtitle ? '<p class="sub">' + escapeXml(subtitle) + "</p>\n" : "") +
    body +
    "\n<footer>Made with OCEAN AI</footer>\n</main>\n</body>\n</html>\n"
  );
}

function buildMarkdown({ title, subtitle, sections = [] }) {
  const lines = [];
  if (title) lines.push("# " + title, "");
  if (subtitle) lines.push("_" + subtitle + "_", "");
  for (const section of sections) {
    if (section.heading) lines.push("## " + section.heading, "");
    if (section.body) lines.push(String(section.body), "");
    for (const bullet of section.bullets || []) lines.push("- " + bullet);
    if ((section.bullets || []).length) lines.push("");
  }
  return lines.join("\n").trimEnd() + "\n";
}

function buildIcs({ title, sections = [] }) {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//OCEAN AI//EN", "CALSCALE:GREGORIAN"];
  for (const section of sections) {
    lines.push("BEGIN:VEVENT");
    lines.push("UID:" + Date.now() + "-" + Math.random().toString(36).slice(2) + "@ocean.ai");
    lines.push("DTSTAMP:" + stamp);
    lines.push("SUMMARY:" + String(section.heading || title || "Event").replace(/[\r\n]/g, " "));
    if (section.body) lines.push("DESCRIPTION:" + String(section.body).replace(/\r?\n/g, "\\n"));
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}

function buildVcf({ title, sections = [] }) {
  const lines = ["BEGIN:VCARD", "VERSION:3.0", "FN:" + String(title || "Contact").replace(/[\r\n]/g, " ")];
  for (const section of sections) {
    if (/email/i.test(section.heading || "") && section.body) lines.push("EMAIL:" + String(section.body).split(/\r?\n/)[0]);
    else if (/phone|tel/i.test(section.heading || "") && section.body) lines.push("TEL:" + String(section.body).split(/\r?\n/)[0]);
  }
  lines.push("NOTE:Made with OCEAN AI", "END:VCARD");
  return lines.join("\r\n") + "\r\n";
}

/**
 * Build a document from a spec: { format, title, subtitle, sections, sheets,
 * rows, text, files }. Returns { buffer, filename, mime, format }.
 */
export function buildDocument(spec = {}) {
  const format = normalizeFormat(spec.format) || "txt";
  const info = DOCUMENT_FORMATS[format];
  const title = String(spec.title || "Ocean file").slice(0, 200);
  const sections = Array.isArray(spec.sections) && spec.sections.length
    ? spec.sections
    : spec.text != null
      ? sectionsFromText(spec.text)
      : [];
  let buffer;
  let filename = safeFilename(spec.filename || title, info.ext);

  switch (format) {
    case "pdf":
      buffer = buildPdf({ title, subtitle: spec.subtitle, sections });
      break;
    case "docx":
      buffer = buildDocx({ title, subtitle: spec.subtitle, sections });
      break;
    case "xlsx":
      buffer = buildXlsx({ title, sheets: normalizeSheets(spec) });
      break;
    case "pptx":
      buffer = buildPptx({ title, subtitle: spec.subtitle, sections });
      break;
    case "html":
      buffer = Buffer.from(String(spec.text != null ? spec.text : buildHtml({ title, subtitle: spec.subtitle, sections })), "utf8");
      break;
    case "md":
      buffer = Buffer.from(String(spec.text != null ? spec.text : buildMarkdown({ title, subtitle: spec.subtitle, sections })), "utf8");
      break;
    case "csv":
      buffer = Buffer.from(String(spec.text != null ? spec.text : toCsv(normalizeSheets(spec)[0]?.rows || [])), "utf8");
      break;
    case "tsv":
      buffer = Buffer.from(String(spec.text != null ? spec.text : toCsv(normalizeSheets(spec)[0]?.rows || [], "\t")), "utf8");
      break;
    case "json":
      buffer = Buffer.from(typeof spec.text === "string" ? spec.text : JSON.stringify(spec.json ?? { title, sections }, null, 2) + "\n", "utf8");
      break;
    case "svg":
      buffer = Buffer.from(String(spec.text || ""), "utf8");
      if (!buffer.length) throw new Error("An SVG needs text: the SVG markup itself.");
      break;
    case "ics":
      buffer = Buffer.from(buildIcs({ title, sections }), "utf8");
      break;
    case "vcf":
      buffer = Buffer.from(buildVcf({ title, sections }), "utf8");
      break;
    case "zip": {
      const files = Array.isArray(spec.files) && spec.files.length
        ? spec.files
        : [{ name: safeFilename(title, "txt"), data: String(spec.text || buildMarkdown({ title, subtitle: spec.subtitle, sections })) }];
      buffer = zip(files.map((file) => ({
        name: String(file.name || "file.txt").replace(/^\/+/, ""),
        data: Buffer.isBuffer(file.data) ? file.data : String(file.data ?? ""),
      })));
      filename = safeFilename(spec.filename || title, "zip");
      break;
    }
    default:
      buffer = Buffer.from(String(spec.text != null ? spec.text : buildMarkdown({ title, subtitle: spec.subtitle, sections })), "utf8");
  }
  return { buffer, filename, mime: info.mime, format };
}

function sectionsFromText(text) {
  const sections = [];
  let current = { heading: "", body: "" };
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const heading = /^#{1,4}\s+(.+)$/.exec(line);
    if (heading) {
      if (current.heading || current.body.trim()) sections.push(current);
      current = { heading: heading[1].trim(), body: "" };
    } else {
      current.body += (current.body ? "\n" : "") + line;
    }
  }
  if (current.heading || current.body.trim()) sections.push(current);
  return sections.length ? sections : [{ heading: "", body: String(text ?? "") }];
}

function normalizeSheets(spec) {
  if (Array.isArray(spec.sheets) && spec.sheets.length) {
    return spec.sheets.map((sheet, index) => ({
      name: sheet.name || "Sheet" + (index + 1),
      rows: Array.isArray(sheet.rows) ? sheet.rows : [],
    }));
  }
  if (Array.isArray(spec.rows)) return [{ name: spec.sheetName || "Sheet1", rows: spec.rows }];
  const sections = Array.isArray(spec.sections) ? spec.sections : [];
  const rows = [["Section", "Detail"]];
  for (const section of sections) {
    rows.push([section.heading || "", section.body || ""]);
    for (const bullet of section.bullets || []) rows.push([section.heading || "", bullet]);
  }
  return [{ name: "Sheet1", rows }];
}

