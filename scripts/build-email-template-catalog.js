/**
 * Builds docs/Starlynx-Email-Templates.pdf from the live email templates.
 * Run: node scripts/build-email-template-catalog.js
 */
const fs = require("fs");
const path = require("path");
const PDFDocument = require("pdfkit");
const { wrapLifecycleHtmlReady } = require("./email-catalog-render");
const { importantRuns } = require("../api/utils/emailLayout");

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "docs", "Starlynx-Email-Templates.pdf");

const C = {
  page: "#f3f6f7",
  card: "#ffffff",
  ink: "#12343d",
  muted: "#5c6b73",
  faint: "#8a989e",
  line: "#e6ecee",
  brand: "#0e4858",
  white: "#ffffff",
};

const TONE = {
  brand: "#0e4858",
  success: "#0f6e56",
  warning: "#8a5a00",
  danger: "#9b2c2c",
};

function loadFonts(doc) {
  const regular = "C:/Windows/Fonts/segoeui.ttf";
  const bold = "C:/Windows/Fonts/segoeuib.ttf";
  if (fs.existsSync(regular) && fs.existsSync(bold)) {
    doc.registerFont("Body", regular);
    doc.registerFont("BodyBold", bold);
    return { body: "Body", bold: "BodyBold" };
  }
  return { body: "Helvetica", bold: "Helvetica-Bold" };
}

function decode(html) {
  return String(html || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\u00a0/g, " ")
    .replace(/\r/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function htmlToBlocks(html) {
  const blocks = [];
  const re = /<(p|table|ol|ul)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  let match;
  while ((match = re.exec(String(html || "")))) {
    const tag = match[1].toLowerCase();
    const attrs = match[2] || "";
    const inner = match[3];
    if (tag === "table") {
      const rows = [];
      const tr = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
      let rowMatch;
      while ((rowMatch = tr.exec(inner))) {
        const cells = [];
        const cell = /<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi;
        let cellMatch;
        while ((cellMatch = cell.exec(rowMatch[1]))) {
          cells.push(
            decode(cellMatch[1])
              .replace(/[ \t]+\n/g, "\n")
              .replace(/\n[ \t]+/g, "\n")
              .replace(/[ \t]{2,}/g, " ")
              .trim()
          );
        }
        if (cells.length) rows.push(cells);
      }
      if (rows.length === 1 && rows[0].length === 1 && /<a\b/i.test(inner)) {
        blocks.push({ type: "button", text: rows[0][0] || "Open" });
      } else if (rows.length === 1 && rows[0].length === 1) {
        blocks.push({ type: "code", text: rows[0][0] });
      } else if (rows.length && rows.every((row) => row.length === 2) && !/<th\b/i.test(inner)) {
        blocks.push({ type: "facts", rows });
      } else if (rows.length) {
        const lines = rows.map((row) => row.filter(Boolean).join("   ·   ")).filter(Boolean);
        if (lines.length) blocks.push({ type: "lines", lines });
      }
      continue;
    }
    if (tag === "ol" || tag === "ul") {
      const items = [];
      const li = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
      let item;
      while ((item = li.exec(inner))) {
        const text = decode(item[1]);
        if (text) items.push(text);
      }
      if (items.length) blocks.push({ type: "list", ordered: tag === "ol", items });
      continue;
    }
    const text = decode(inner);
    if (!text) continue;
    if (/this is a no-reply email/i.test(text) || /^thank you,/i.test(text)) {
      blocks.push({ type: "footer", text });
    } else if (/border-left/i.test(attrs)) {
      blocks.push({ type: "note", text });
    } else if (/monospace|Consolas/i.test(attrs)) {
      blocks.push({ type: "code", text });
    } else {
      blocks.push({ type: "p", text });
    }
  }
  return blocks;
}

function textHeight(doc, font, size, text, width) {
  doc.font(font).fontSize(size);
  return doc.heightOfString(String(text || " "), { width, lineGap: 2 });
}

function measureBlocks(doc, fonts, blocks, width) {
  let height = 0;
  for (const block of blocks) {
    if (block.type === "p") height += textHeight(doc, fonts.body, 11, block.text, width) + 12;
    else if (block.type === "note") height += textHeight(doc, fonts.body, 10.5, block.text, width - 16) + 18;
    else if (block.type === "code") height += 64;
    else if (block.type === "button") height += 46;
    else if (block.type === "footer") height += textHeight(doc, fonts.body, 8.5, block.text, width) + 6;
    else if (block.type === "list") {
      block.items.forEach((item, index) => {
        const prefix = block.ordered ? `${index + 1}. ` : "• ";
        height += textHeight(doc, fonts.body, 10.5, prefix + item, width) + 3;
      });
      height += 6;
    } else if (block.type === "facts") {
      for (const [label, value] of block.rows) {
        const labelW = width * 0.42;
        const valueW = width * 0.54;
        const lh = textHeight(doc, fonts.body, 9, label, labelW);
        const vh = textHeight(doc, fonts.bold, 10, value, valueW);
        height += Math.max(lh, vh, 12) + 10;
      }
      height += 4;
    } else if (block.type === "lines") {
      for (const line of block.lines) {
        height += textHeight(doc, fonts.body, 9, line, width) + 6;
      }
      height += 4;
    }
  }
  return height;
}

function drawInline(doc, fonts, text, x, y, width, { size, color, lineGap }) {
  const runs = importantRuns(text).filter((run) => run.text);
  if (!runs.length) {
    doc.font(fonts.body).fontSize(size).fillColor(color);
    doc.text(" ", x, y, { width, align: "left", lineGap, height: size });
    return y + size;
  }
  runs.forEach((run, index) => {
    doc.font(run.bold ? fonts.bold : fonts.body).fontSize(size).fillColor(color);
    const opts = { width, align: "left", lineGap, continued: index < runs.length - 1 };
    if (index === 0) doc.text(run.text, x, y, opts);
    else doc.text(run.text, opts);
  });
  return doc.y;
}

function drawBlocks(doc, fonts, blocks, x, y, width) {
  for (const block of blocks) {
    if (block.type === "p") {
      y = drawInline(doc, fonts, block.text, x, y, width, {
        size: 11,
        color: "#3c3c3c",
        lineGap: 2,
      });
      y += 12;
    } else if (block.type === "note") {
      const h = textHeight(doc, fonts.body, 10.5, block.text, width - 16) + 14;
      doc.save();
      doc.rect(x, y, 3, h).fill(C.brand);
      doc.rect(x + 3, y, width - 3, h).fill("#f4f7f8");
      doc.restore();
      doc.font(fonts.body).fontSize(10.5).fillColor(C.ink);
      doc.text(block.text, x + 12, y + 7, { width: width - 20, lineGap: 2 });
      y += h + 8;
    } else if (block.type === "code") {
      doc.roundedRect(x, y, width, 48, 8).lineWidth(1).fillAndStroke("#fafafa", "#e7e7e7");
      doc.font(fonts.bold).fontSize(16).fillColor("#111111");
      doc.text(block.text, x + 8, y + 15, { width: width - 16, align: "center", height: 22 });
      y += 64;
    } else if (block.type === "button") {
      const label = block.text || "Open";
      doc.font(fonts.bold).fontSize(10);
      const bw = Math.min(width, doc.widthOfString(label) + 36);
      const bx = x;
      doc.roundedRect(bx, y, bw, 30, 6).fill(C.brand);
      doc.fillColor(C.white).text(label, bx, y + 8, { width: bw, align: "center", height: 16 });
      y += 46;
    } else if (block.type === "footer") {
      doc.font(fonts.body).fontSize(8.5).fillColor(C.muted);
      doc.text(block.text, x, y, { width, align: "left", lineGap: 1 });
      y = doc.y + 6;
    } else if (block.type === "list") {
      block.items.forEach((item, index) => {
        const prefix = block.ordered ? `${index + 1}. ` : "• ";
        doc.font(fonts.body).fontSize(10.5).fillColor(C.ink);
        doc.text(prefix + item, x, y, { width, lineGap: 2 });
        y = doc.y + 3;
      });
      y += 4;
    } else if (block.type === "facts") {
      for (const [label, value] of block.rows) {
        const labelW = width * 0.42;
        const valueW = width * 0.54;
        const lh = textHeight(doc, fonts.body, 9, label, labelW);
        const vh = textHeight(doc, fonts.bold, 10, value, valueW);
        const rowH = Math.max(lh, vh, 12) + 10;
        doc.font(fonts.body).fontSize(9).fillColor(C.muted);
        doc.text(label, x, y + 4, { width: labelW, lineGap: 1 });
        const valueBold = importantRuns(value).some((run) => run.bold);
        doc.font(valueBold ? fonts.bold : fonts.body).fontSize(10).fillColor("#111111");
        doc.text(value, x + width - valueW, y + 3, { width: valueW, align: "right", lineGap: 1 });
        doc.moveTo(x, y + rowH - 1).lineTo(x + width, y + rowH - 1).strokeColor(C.line).lineWidth(0.6).stroke();
        y += rowH;
      }
      y += 6;
    } else if (block.type === "lines") {
      for (const line of block.lines) {
        doc.font(fonts.body).fontSize(9).fillColor(C.ink);
        doc.text(line, x, y, { width, lineGap: 1 });
        y = doc.y + 4;
      }
      y += 4;
    }
  }
  return y;
}

function paintPage(doc) {
  doc.save();
  doc.rect(0, 0, doc.page.width, doc.page.height).fill(C.page);
  doc.restore();
}

function drawCover(doc, fonts, templates) {
  paintPage(doc);
  doc.rect(0, 0, 8, doc.page.height).fill(C.brand);
  doc.font(fonts.bold).fontSize(11).fillColor(C.brand);
  doc.text("STARLYNX", 48, 48, { characterSpacing: 1.4 });
  doc.font(fonts.bold).fontSize(26).fillColor(C.ink);
  doc.text("Email templates", 48, 72, { width: 500 });
  doc.font(fonts.body).fontSize(12).fillColor(C.muted);
  doc.text(
    "Updated layouts for customer, billing, invoice, and staff mail. Sample details are filled in so each page reads the way the message will.",
    48,
    112,
    { width: 500, lineGap: 2 }
  );

  const rules = [
    ["Logo", "Each message opens with the Starlynx Utility mark, one small image."],
    ["Left aligned", "The headline and message line up on the left. Amounts stay on the right."],
    ["Light files", "No web fonts or stylesheets, so the note still loads quickly in Gmail, Outlook, Apple Mail, Yahoo, and Zoho."],
  ];
  let y = 176;
  for (const [title, copy] of rules) {
    doc.roundedRect(48, y, 500, 58, 6).fill(C.card);
    doc.rect(48, y, 4, 58).fill(C.brand);
    doc.font(fonts.bold).fontSize(11).fillColor(C.ink).text(title, 66, y + 10, { width: 460 });
    doc.font(fonts.body).fontSize(9.5).fillColor(C.muted).text(copy, 66, y + 28, { width: 460 });
    y += 68;
  }

  doc.font(fonts.bold).fontSize(12).fillColor(C.ink).text("In this file", 48, y + 8);
  y += 30;
  const groups = new Map();
  for (const item of templates) {
    if (!groups.has(item.section)) groups.set(item.section, []);
    groups.get(item.section).push(item.name);
  }
  for (const [section, names] of groups) {
    doc.font(fonts.bold).fontSize(9).fillColor(C.brand).text(section.toUpperCase(), 48, y, {
      characterSpacing: 0.6,
    });
    y += 14;
    doc.font(fonts.body).fontSize(9).fillColor(C.ink);
    doc.text(names.join("   ·   "), 48, y, { width: 500, lineGap: 2 });
    y = doc.y + 12;
  }

  doc.font(fonts.body).fontSize(8.5).fillColor(C.faint);
  doc.text(
    "Messages staff have edited keep their own wording. Unedited automatic emails pick up this layout the next time they are sent.",
    48,
    doc.page.height - 48,
    { width: 500, height: 28 }
  );
}

function drawTemplatePage(doc, fonts, spec) {
  paintPage(doc);
  const accent = TONE[spec.tone] || TONE.brand;
  doc.rect(0, 0, doc.page.width, 6).fill(accent);
  doc.font(fonts.bold).fontSize(8).fillColor(accent);
  doc.text(spec.section.toUpperCase(), 40, 22, { characterSpacing: 0.8 });
  doc.font(fonts.bold).fontSize(16).fillColor(C.ink);
  doc.text(spec.name, 40, 36, { width: 515 });
  doc.font(fonts.body).fontSize(9).fillColor(C.muted);
  doc.text(`Subject: ${spec.subject}`, 40, 58, { width: 515 });
  doc.font(fonts.body).fontSize(8).fillColor(C.faint);
  doc.text(spec.when, 40, 74, { width: 370, lineGap: 1 });
  const cardY = Math.max(doc.y + 12, 100);
  doc.font(fonts.body).fontSize(8).fillColor(C.faint);
  doc.text(spec.weight, 420, 74, { width: 140, align: "right", height: 20, lineGap: 0 });

  const blocks = htmlToBlocks(spec.bodyHtml);
  const cardX = 58;
  const cardW = 480;
  const innerX = cardX + 28;
  const innerW = cardW - 56;
  const logoW = 132;
  const logoH = 36;
  const titleH = spec.title ? 34 : 0;
  const contentH = measureBlocks(doc, fonts, blocks, innerW);
  const cardH = Math.min(28 + logoH + 16 + titleH + contentH + 18, doc.page.height - cardY - 36);

  doc.roundedRect(cardX, cardY, cardW, cardH, 10).fill(C.card);
  doc.roundedRect(cardX, cardY, cardW, cardH, 10).lineWidth(0.6).strokeColor("#ececec").stroke();

  let y = cardY + 22;
  const logoPath = path.join(ROOT, "public", "email-images", "starlynx-logo.png");
  if (fs.existsSync(logoPath)) {
    doc.image(logoPath, cardX + (cardW - logoW) / 2, y, { width: logoW, height: logoH });
  }
  y += logoH + 16;
  if (spec.title) {
    doc.font(fonts.bold).fontSize(18).fillColor("#111111");
    doc.text(spec.title, innerX, y, { width: innerW, align: "left" });
    y = doc.y + 14;
  }
  const endY = drawBlocks(doc, fonts, blocks, innerX, y, innerW);
  if (endY > cardY + cardH - 8) {
    throw new Error(`${spec.name} overflows the card (${Math.round(endY)} > ${Math.round(cardY + cardH)})`);
  }

  doc.font(fonts.body).fontSize(8).fillColor(C.faint);
  doc.text(spec.foot, 40, doc.page.height - 28, { width: 515, height: 14, lineGap: 0 });
}

function main() {
  const templates = wrapLifecycleHtmlReady();
  const doc = new PDFDocument({
    size: "A4",
    margin: 0,
    info: {
      Title: "Starlynx email templates",
      Author: "Starlynx",
      Subject: "Updated lightweight email templates",
    },
  });
  const fonts = loadFonts(doc);
  const out = fs.createWriteStream(OUT);
  doc.pipe(out);

  drawCover(doc, fonts, templates);
  templates.forEach((spec) => {
    doc.addPage();
    doc.outline.addItem(spec.name);
    drawTemplatePage(doc, fonts, spec);
  });

  doc.end();
  return new Promise((resolve, reject) => {
    out.on("finish", () => resolve(templates.length));
    out.on("error", reject);
  });
}

main()
  .then((count) => {
    console.log(`Wrote ${OUT} (${count} templates)`);
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
