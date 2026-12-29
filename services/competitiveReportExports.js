const fs = require("fs");
const path = require("path");

const LOGO = path.resolve(__dirname, "../public/mediatrak-logo.jpeg");
const C = { navy: "171D39", green: "008C45", purple: "37256F", ink: "202842", muted: "66728A", light: "F2F5F8", line: "DCE3EB", white: "FFFFFF" };
const pct = (n) => n === null || n === undefined ? "N/A" : `${n.toFixed(1)}%`;
const change = (n) => n === null || n === undefined ? "N/A" : `${n > 0 ? "+" : ""}${n.toFixed(1)} pp`;
const shortDate = (value) => value ? new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", dateStyle: "medium" }).format(new Date(value)) : "Not available";
const chunks = (array, size) => Array.from({ length: Math.ceil(array.length / size) }, (_, i) => array.slice(i * size, (i + 1) * size));
const short = (text, max) => String(text ?? "").length > max ? `${String(text).slice(0, max - 3)}...` : String(text ?? "");
// Explicit line breaks and bounded text boxes keep the PDF and slide layouts identical.
function wrap(text, width, font, maxLines = 99) {
  const limit = Math.max(8, Math.floor(width / (font * 0.54)));
  const lines = [];
  for (const paragraph of String(text ?? "").split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/)) {
      if (line && `${line} ${word}`.length > limit) { lines.push(line); line = word; }
      else line = line ? `${line} ${word}` : word;
    }
    lines.push(line);
  }
  if (lines.length > maxLines) return [...lines.slice(0, maxLines - 1), short(lines[maxLines - 1], limit - 3) + "..."].join("\n");
  return lines.join("\n");
}

function buildPresentation(report) {
  const pages = [];
  const text = (page, value, x, y, w, size = 13, options = {}) => {
    const lines = options.lines || 2;
    page.items.push({ type: "text", value: wrap(value, w, size, lines), x, y, w,
      h: options.h || size * 1.3 * lines + 3, size, color: C.ink, ...options });
  };
  const rect = (page, x, y, w, h, color) => page.items.push({ type: "rect", x, y, w, h, color });
  const page = (title, section, subtitle = "") => {
    const p = { items: [] };
    rect(p, 0, 0, 960, 540, C.white);
    rect(p, 0, 0, 960, 6, C.green);
    p.items.push({ type: "image", path: LOGO, x: 40, y: 20, w: 104, h: 74 });
    text(p, `${section.toUpperCase()}  /  ${report.period.label.toUpperCase()}`, 172, 29, 720, 10, { color: C.muted, bold: true, lines: 1 });
    text(p, title, 172, 49, 735, 24, { bold: true, lines: 2, h: 60 });
    if (subtitle) text(p, subtitle, 48, 112, 864, 10, { color: C.muted, lines: 1 });
    rect(p, 48, 503, 864, 1, C.line);
    text(p, short(report.advertiser.name, 60), 48, 513, 450, 8, { color: C.muted, lines: 1 });
    text(p, "RECORDED ACTIVITY | NOT MARKET SHARE", 535, 513, 340, 8, { color: C.muted, lines: 1 });
    pages.push(p);
    return p;
  };
  const card = (p, label, value, note, x, y, w = 205) => {
    rect(p, x, y, w, 86, C.light);
    text(p, label.toUpperCase(), x + 14, y + 12, w - 28, 9, { color: C.muted, bold: true, lines: 1 });
    text(p, value, x + 14, y + 29, w - 28, 27, { bold: true, color: C.green, lines: 1 });
    text(p, note, x + 14, y + 66, w - 28, 8, { color: C.muted, lines: 1 });
  };
  const bars = (p, title, entries, x, y, w, options = {}) => {
    text(p, title, x, y, w, 14, { bold: true, lines: 1 });
    const max = Math.max(1, ...entries.map((r) => r.value));
    entries.forEach((entry, index) => {
      const top = y + 32 + index * (options.rowHeight || 29);
      text(p, entry.label, x, top, w * 0.46, 10, { bold: entry.subject, lines: 1 });
      rect(p, x + w * 0.48, top + 1, w * 0.39, 12, C.light);
      if (entry.value > 0) rect(p, x + w * 0.48, top + 1, w * 0.39 * entry.value / max, 12, entry.subject ? C.green : C.purple);
      text(p, String(entry.value), x + w * 0.89, top - 1, w * 0.11, 10, { lines: 1, bold: true });
    });
    if (!entries.length) text(p, "No observations available", x, y + 40, w, 12, { color: C.muted });
  };
  const splitBars = (p, title, entries, x, y, w) => {
    text(p, title, x, y, w, 14, { bold: true, lines: 1 });
    const max = Math.max(1, ...entries.map((r) => r.total));
    entries.forEach((r, i) => {
      const top = y + 33 + i * 31;
      text(p, r.name, x, top, w * 0.43, 10, { lines: 1 });
      const bx = x + w * 0.46;
      const scale = w * 0.4 / max;
      rect(p, bx, top + 1, w * 0.4, 11, C.light);
      if (r.subject) rect(p, bx, top + 1, r.subject * scale, 11, C.green);
      if (r.competitors) rect(p, bx + r.subject * scale, top + 1, r.competitors * scale, 11, C.purple);
      text(p, String(r.total), x + w * 0.89, top - 1, w * 0.11, 10, { lines: 1 });
    });
    if (!entries.length) text(p, "No observations available", x, y + 40, w, 12, { color: C.muted });
  };
  const table = (p, headings, rows, widths, y = 152, rowHeight = 28) => {
    rect(p, 48, y, 864, 27, C.navy);
    let x = 48;
    headings.forEach((h, i) => { text(p, h, x + 9, y + 8, widths[i] - 18, 9, { color: C.white, bold: true, lines: 1 }); x += widths[i]; });
    rows.forEach((row, index) => {
      const top = y + 27 + index * rowHeight;
      if (index % 2 === 0) rect(p, 48, top, 864, rowHeight, C.light);
      let left = 48;
      row.forEach((cell, column) => {
        const options = typeof cell === "object" ? cell : { value: cell };
        text(p, options.value, left + 9, top + 7, widths[column] - 18, 10, { lines: 1, bold: options.bold, color: options.color || C.ink, link: options.link });
        left += widths[column];
      });
    });
  };

  const cover = { items: [] };
  pages.push(cover);
  rect(cover, 0, 0, 960, 540, C.navy);
  rect(cover, 0, 0, 12, 540, C.green);
  rect(cover, 48, 30, 150, 106, C.white);
  cover.items.push({ type: "image", path: LOGO, x: 51, y: 32, w: 144, h: 102 });
  text(cover, "MONTHLY ADVERTISER INTELLIGENCE", 235, 49, 650, 12, { color: "8ED8B0", bold: true, lines: 1 });
  text(cover, report.period.label, 235, 77, 650, 25, { color: C.white, lines: 1 });
  text(cover, "Competitive\nlandscape", 48, 177, 560, 45, { color: C.white, bold: true, lines: 2, h: 120 });
  text(cover, report.advertiser.name, 48, 316, 555, 25, { color: C.white, bold: true, lines: 3, h: 100 });
  text(cover, "Category intelligence. Competitive context. Evidence-led decisions.", 48, 437, 550, 12, { color: "B9C4D6", lines: 2 });
  rect(cover, 636, 177, 276, 275, C.white);
  text(cover, "SUBJECT OBSERVATIONS", 657, 201, 235, 10, { color: C.muted, bold: true, lines: 1 });
  text(cover, String(report.summary.subject.observations), 657, 230, 235, 57, { bold: true, color: C.green, lines: 1 });
  text(cover, `${pct(report.summary.subject.shareOfObservations)} of the classified dataset`, 657, 311, 235, 13, { lines: 2 });
  text(cover, `${report.summary.categories} categories\n${report.summary.competitorsObserved} observed competitors`, 657, 366, 235, 13, { lines: 2 });
  text(cover, report.period.isPartialMonth ? "MONTH IN PROGRESS | Previous-month comparisons use a full month" : "Monthly observation review | Africa/Lagos", 48, 501, 850, 10, { color: "B9C4D6", lines: 1 });

  let p = page("Executive perspective", "01 / Overview", "All metrics below refer to recorded report observations within the advertiser's categories.");
  const s = report.summary.subject;
  card(p, "Subject observations", String(s.observations), `${s.compliance} compliance / ${s.competitive} competitive`, 48, 143);
  card(p, "Share of observations", pct(s.shareOfObservations), `${change(s.shareChangePoints)} vs previous month`, 268, 143);
  card(p, "Observed competitors", String(report.summary.competitorsObserved), "Other advertisers with monthly activity", 488, 143);
  card(p, "Category coverage", String(report.summary.categories), "Includes categories with no observations", 708, 143);
  text(p, "What the evidence says", 48, 255, 520, 17, { bold: true, lines: 1 });
  const lead = report.ranking.find((r) => !r.isSubject && r.observations > 0);
  const conclusions = [
    `${report.summary.observations} classified observations were recorded across the selected categories, compared with ${report.summary.previousObservations} in the previous month.`,
    lead ? `${lead.advertiser} was the most observed competitor overall (${lead.observations} observations). Category-level results should guide interpretation.` : "No competitor activity was identified in the classified monthly data. This does not establish an uncontested market.",
    `${s.states} states and ${s.cities} cities had subject observations. Geographic absence in this dataset should be validated before changing investment.`,
  ];
  conclusions.forEach((value, i) => text(p, value, 48, 291 + i * 57, 510, 12, { lines: 3, h: 51 }));
  rect(p, 601, 254, 311, 230, C.light);
  text(p, "DATA CONFIDENCE", 621, 275, 270, 11, { bold: true, color: C.green, lines: 1 });
  text(p, `${report.summary.compliance} compliance records\n${report.summary.competitive} competitive records\n${report.summary.subjectUnclassifiedCompliance} unclassified subject records`, 621, 305, 270, 13, { lines: 4, h: 79 });
  text(p, report.period.isPartialMonth ? "Month in progress: prior-month changes are provisional and not like-for-like." : "Observation shares reflect collection coverage, not spend or audience share.", 621, 407, 270, 11, { color: C.muted, lines: 4 });

  for (const [i, group] of chunks(report.categories, 10).entries()) {
    p = page("Category performance scorecard", "02 / Portfolio", `Category summary ${i + 1} | N/A indicates an unavailable denominator or prior baseline.`);
    table(p, ["Category", "Subject", "All records", "Share", "Change", "Rank", "Rivals"], group.map((c) => [
      c.name, c.subject.observations, c.observations, pct(c.subject.shareOfObservations), change(c.subject.shareChangePoints), c.subject.rank || "N/A", c.competitorsObserved,
    ]), [282, 87, 103, 105, 105, 77, 105]);
  }
  if (!report.categories.length) {
    p = page("Category mapping required", "02 / Portfolio");
    text(p, "No categories are linked to this advertiser. Connect advertiser categories or brand categories before a meaningful comparison can be produced.", 48, 170, 800, 22, { lines: 5 });
  }

  for (const category of report.categories) {
    p = page(category.name, "03 / Category intelligence", "Green identifies the subject advertiser; purple identifies other advertisers. Bars show report counts.");
    card(p, "Subject activity", String(category.subject.observations), `${pct(category.subject.shareOfObservations)} share of observations`, 48, 142, 270);
    card(p, "Observed competitors", String(category.competitorsObserved), `${category.observations} total category observations`, 345, 142, 270);
    card(p, "Monthly movement", change(category.subject.shareChangePoints), `${category.previousObservations} prior-month observations`, 642, 142, 270);
    const top = category.ranking.filter((r) => r.observations > 0).slice(0, 7);
    if (category.subject.observations && !top.some((r) => r.isSubject)) top.push(category.subject);
    bars(p, "Advertiser comparison", top.map((r) => ({ label: r.advertiser, value: r.observations, subject: r.isSubject })), 48, 252, 470, { rowHeight: 25 });
    text(p, "Category interpretation", 563, 252, 349, 15, { bold: true, lines: 1 });
    category.insights.forEach((value, i) => text(p, value, 563, 284 + i * 63, 349, 11, { lines: 4, h: 58 }));
    if (category.ranking.length > top.length) text(p, "Chart shows leading advertisers; full rankings follow.", 48, 477, 470, 9, { color: C.muted, lines: 1 });

    p = page(`${category.name}: footprint & formats`, "04 / Deployment", "Top eight observed states and formats | Green = subject; purple = competitors combined.");
    splitBars(p, "State distribution", category.geography.slice(0, 8), 48, 151, 410);
    splitBars(p, "Board format distribution", category.formats.slice(0, 8), 502, 151, 410);
    text(p, "Opportunity to validate", 48, 448, 864, 12, { bold: true, color: C.green, lines: 1 });
    text(p, category.recommendedActions[0], 48, 470, 864, 10, { lines: 2, h: 28 });

    for (const [index, group] of chunks(category.ranking, 10).entries()) {
      p = page(`${category.name}: advertiser ranking`, "05 / Competitive detail", `Ranking table ${index + 1} | Includes prior-month advertisers with zero current observations. Ties share a rank.`);
      table(p, ["Advertiser", "Rank", "Current", "Previous", "Share", "Change", "States"], group.map((r) => [
        { value: `${r.isSubject ? "[Subject] " : ""}${r.advertiser}`, bold: r.isSubject, color: r.isSubject ? C.green : C.ink },
        r.rank || "N/A", r.observations, r.previousObservations, pct(r.shareOfObservations), change(r.shareChangePoints), r.states,
      ]), [309, 65, 85, 95, 105, 110, 95]);
    }
  }

  const actionRows = report.categories.flatMap((c) => c.recommendedActions.map((action) => ({ category: c.name, action })));
  for (const group of chunks(actionRows, 3)) {
    p = page("Decision agenda", "06 / Recommended next steps", "Recommendations are hypotheses grounded in the observed dataset; validate before committing budget.");
    group.forEach((r, i) => {
      const y = 147 + i * 112;
      rect(p, 48, y, 864, 100, C.light);
      text(p, r.category, 64, y + 12, 831, 13, { bold: true, color: C.green, lines: 1 });
      text(p, r.action, 64, y + 38, 831, 12, { lines: 3, h: 53 });
    });
  }

  // Representative evidence is deliberately bounded; Excel contains the complete register.
  const own = report.observations.filter((r) => r.advertiserId === report.advertiser.id);
  const rival = report.observations.filter((r) => r.advertiserId !== report.advertiser.id);
  const selectedEvidence = [...own.slice(0, 6), ...rival.slice(0, 6)];
  for (const group of chunks(selectedEvidence, 8)) {
    p = page("Evidence register: selected observations", "07 / Traceability", "Up to six subject and six competitor records. Download Excel for the complete register and all image URLs.");
    table(p, ["Reference", "Advertiser", "Category", "Brand", "State", "Photo"], group.map((r) => [
      `${r.source === "compliance" ? "COM" : "CMP"}-${r.id}`, r.advertiser, r.category, r.brand, r.state || "Unspecified",
      { value: r.imageUrls[0] ? "Open image" : "No image", color: C.green, link: r.imageUrls[0] },
    ]), [100, 208, 172, 172, 122, 90], 153, 34);
    text(p, "Photo links open the stored evidence. Monthly grouping uses upload date, not photo capture date.", 48, 475, 864, 10, { color: C.muted, lines: 1 });
  }

  const quality = [
    ...report.dataQuality.warnings,
    `Compliance status mix in the classified month: ${Object.entries(report.summary.complianceStatusCounts).map(([key, value]) => `${key}: ${value}`).join("; ") || "none"}.`,
    `${report.dataQuality.disapprovedExcludedAcrossTwoMonths} disapproved compliance records excluded across the two scanned months.`,
  ];
  for (const group of chunks(quality, 4)) {
    p = page("Coverage & interpretation", "08 / Data quality");
    group.forEach((value, i) => {
      rect(p, 48, 150 + i * 82, 5, 64, C.green);
      text(p, value, 72, 155 + i * 82, 826, 13, { lines: 3, h: 66 });
    });
  }
  for (const group of chunks(report.methodology, 4)) {
    p = page("How to read this report", "09 / Methodology");
    group.forEach((value, i) => text(p, value, 48, 150 + i * 83, 864, 13, { lines: 4, h: 75 }));
  }
  pages.forEach((p, i) => {
    if (i) text(p, String(i + 1).padStart(2, "0"), 888, 511, 28, 9, { color: C.muted, lines: 1 });
  });
  return pages;
}

async function exportPdf(report) {
  const PDFDocument = require("pdfkit");
  const doc = new PDFDocument({ size: [960, 540], margin: 0, autoFirstPage: false,
    info: { Title: `${report.advertiser.name} | ${report.period.label} | Competitive intelligence`, Author: "MediaTrak", Subject: "Monthly recorded activity comparison" } });
  const regular = "C:/Windows/Fonts/arial.ttf";
  const bold = "C:/Windows/Fonts/arialbd.ttf";
  if (fs.existsSync(regular) && fs.existsSync(bold)) { doc.registerFont("Report", regular); doc.registerFont("ReportBold", bold); }
  const font = fs.existsSync(regular) && fs.existsSync(bold) ? "Report" : "Helvetica";
  const fontBold = font === "Report" ? "ReportBold" : "Helvetica-Bold";
  const buffers = [];
  const done = new Promise((resolve, reject) => { doc.on("data", (b) => buffers.push(b)); doc.on("end", () => resolve(Buffer.concat(buffers))); doc.on("error", reject); });
  for (const page of buildPresentation(report)) {
    doc.addPage();
    for (const item of page.items) {
      if (item.type === "rect") doc.rect(item.x, item.y, item.w, item.h).fill(`#${item.color}`);
      if (item.type === "image") doc.image(item.path, item.x, item.y, { fit: [item.w, item.h], align: "center", valign: "center" });
      if (item.type === "text") doc.font(item.bold ? fontBold : font).fontSize(item.size).fillColor(`#${item.color}`)
        .text(item.value, item.x, item.y, { width: item.w, height: item.h, lineGap: item.size * 0.15, lineBreak: false, link: item.link, ellipsis: true });
    }
  }
  doc.end();
  return done;
}

async function exportPowerPoint(report) {
  const PptxGenJS = require("pptxgenjs");
  const deck = new PptxGenJS();
  deck.layout = "LAYOUT_WIDE";
  deck.author = "MediaTrak";
  deck.subject = "Monthly recorded activity comparison";
  deck.title = `${report.advertiser.name} | ${report.period.label}`;
  deck.company = "MediaTrak";
  deck.lang = "en-GB";
  deck.theme = { headFontFace: "Arial", bodyFontFace: "Arial", lang: "en-GB" };
  for (const page of buildPresentation(report)) {
    const slide = deck.addSlide();
    for (const item of page.items) {
      const box = { x: item.x / 72, y: item.y / 72, w: item.w / 72, h: item.h / 72 };
      if (item.type === "rect") slide.addShape(deck.ShapeType.rect, { ...box, line: { color: item.color, transparency: 100 }, fill: { color: item.color } });
      if (item.type === "image") slide.addImage({ path: item.path, ...box });
      if (item.type === "text") slide.addText(item.value, { ...box, fontFace: "Arial", fontSize: item.size,
        color: item.color, bold: !!item.bold, margin: 0, breakLine: false, valign: "top",
        lineSpacingMultiple: 1.1, ...(item.link ? { hyperlink: { url: item.link } } : {}) });
    }
  }
  return deck.write({ outputType: "nodebuffer" });
}

async function exportExcel(report) {
  const ExcelJS = require("exceljs");
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "MediaTrak";
  workbook.title = `${report.advertiser.name} - ${report.period.label}`;
  workbook.subject = "Monthly competitive observation analysis";
  workbook.created = new Date(report.period.generatedAt);
  const logo = workbook.addImage({ filename: LOGO, extension: "jpeg" });
  let index = 0;
  const sheet = (name, headers, rows, widths = []) => {
    const ws = workbook.addWorksheet(name, { views: [{ state: "frozen", ySplit: 7 }], properties: { defaultRowHeight: 23 } });
    const columns = Math.max(6, headers.length);
    ws.mergeCells(1, 1, 2, Math.max(3, columns - 2));
    ws.getCell("A1").value = `MediaTrak | ${name}`;
    ws.getCell("A1").font = { name: "Calibri", size: 20, bold: true, color: { argb: `FF${C.navy}` } };
    ws.getCell("A1").alignment = { vertical: "middle" };
    ws.mergeCells(3, 1, 3, columns);
    ws.getCell("A3").value = `${report.advertiser.name} | ${report.period.label} | Africa/Lagos`;
    ws.getCell("A3").font = { name: "Calibri", size: 12, color: { argb: `FF${C.muted}` } };
    ws.mergeCells(4, 1, 5, columns);
    ws.getCell("A4").value = "Monthly recorded observations for the advertiser and competitors in its categories. Counts represent submitted reports, not market share.";
    ws.getCell("A4").alignment = { wrapText: true, vertical: "middle" };
    ws.getCell("A4").font = { name: "Calibri", size: 11, italic: true, color: { argb: `FF${C.muted}` } };
    ws.addImage(logo, { tl: { col: columns - 1.8, row: 0 }, ext: { width: 105, height: 74 } });
    ws.addTable({ name: `ReportTable${++index}`, ref: "A7", headerRow: true,
      style: { theme: "TableStyleMedium2", showRowStripes: true },
      columns: headers.map((h) => ({ name: h, filterButton: true })), rows: rows.length ? rows : [headers.map(() => null)] });
    ws.getRow(7).height = 28;
    headers.forEach((h, i) => { ws.getColumn(i + 1).width = widths[i] || (h.length > 18 ? 32 : 24); });
    ws.eachRow((row, rowIndex) => {
      if (rowIndex < 8) return;
      let lines = 1;
      row.eachCell((cell) => {
        cell.font = { name: "Calibri", size: 11, color: { argb: `FF${C.ink}` } };
        cell.alignment = { vertical: "top", wrapText: true };
        const width = ws.getColumn(cell.col).width || 24;
        lines = Math.max(lines, Math.ceil(String(cell.value ?? "").length / Math.max(8, width - 2)));
        if (typeof cell.value === "string" && /^https:\/\//i.test(cell.value)) {
          cell.value = { text: cell.value, hyperlink: cell.value };
        }
        if (cell.value && typeof cell.value === "object" && cell.value.hyperlink) {
          cell.font = { name: "Calibri", size: 11, color: { argb: `FF${C.green}` }, underline: true };
        }
      });
      row.height = Math.min(100, Math.max(24, lines * 15));
    });
    ws.pageSetup = { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: "7:7" };
    ws.headerFooter.oddFooter = "&LMediaTrak | Recorded activity&RP &P of &N";
    return ws;
  };
  const complianceHeaders = ["SN", "Code", "Advertiser", "Category", "Region", "State", "City", "Address", "Brand",
    "Board Type", "Media Owner", "Message", "Latitude", "Longitude", "Close Shot URL", "Long Shot URL",
    "Poster", "Structure", "Route", "Illumination", "Side", "BSV", "Remark", "Date Captured"];
  const photo = (url) => url ? { text: "View Photo", hyperlink: url } : "";
  const capturedDate = (value) => {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return `${date.toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "Africa/Lagos" })} at ${date
      .toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Africa/Lagos" })
      .replace(" AM", ":am").replace(" PM", ":pm")}`;
  };
  sheet("Competitive Report", complianceHeaders, report.observations.map((r, i) => [
    i + 1, r.siteCode ?? "", r.advertiser ?? "", r.category ?? "", r.region ?? "", r.state ?? "", r.city ?? "",
    r.address ?? "", r.brand ?? "", r.boardType ?? "", r.mediaOwner ?? "", r.message ?? r.comment ?? "",
    r.latitude ?? "", r.longitude ?? "", photo(r.closeShotUrl), photo(r.longShotUrl),
    r.poster ?? "", r.structure ?? "", r.route ?? "", r.illumination ?? "", r.side ?? "", r.bsv ?? "",
    r.comment ?? "", capturedDate(r.dateCaptured),
  ]));
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

async function exportMonthlyReport(report, format) {
  if (format === "xlsx") return exportExcel(report);
  if (format === "pdf") return exportPdf(report);
  if (format === "pptx") return exportPowerPoint(report);
  throw new Error("Unsupported export format");
}

module.exports = { exportMonthlyReport, buildPresentation, wrap };
