// Read-only preview: node -r dotenv/config scripts/preview-monthly-competitive-report.js 1 2026-12
const fs = require("fs");
const path = require("path");
const prisma = require("../lib/prisma");
const { monthWindow, loadMonthlyReport } = require("../services/monthlyCompetitiveReport");
const { exportMonthlyReport } = require("../services/competitiveReportExports");

async function main() {
  const id = Number(process.argv[2]);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Supply a positive advertiser ID and optional YYYY-MM month.");
  const report = await loadMonthlyReport(prisma, id, monthWindow(process.argv[3]));
  const directory = path.resolve("report-previews", `${id}-${report.period.month}`);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "report.json"), JSON.stringify(report, null, 2));
  for (const format of ["xlsx", "pdf", "pptx"]) {
    const file = path.join(directory, `MediaTrak-competitive-report.${format}`);
    const data = await exportMonthlyReport(report, format);
    fs.writeFileSync(file, data);
    console.log(`${format}: ${data.length} bytes -> ${file}`);
  }
  console.log(JSON.stringify({ advertiser: report.advertiser, period: report.period.month,
    observations: report.summary.observations, subject: report.summary.subject.observations,
    categories: report.categories.length, competitors: report.summary.competitorsObserved,
    unclassifiedSubject: report.summary.subjectUnclassifiedCompliance }));
}
main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
