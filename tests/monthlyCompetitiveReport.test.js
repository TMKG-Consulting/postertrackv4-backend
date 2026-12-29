const test = require("node:test");
const assert = require("node:assert/strict");
const { monthWindow, buildMonthlyReport } = require("../services/monthlyCompetitiveReport");
const { exportMonthlyReport, buildPresentation } = require("../services/competitiveReportExports");
const { authorizeAdvertiser, monthlyReport } = require("../controllers/monthlyCompetitiveController");

function fixture() {
  const advertisers = [{ id: 1, name: "Subject" }, { id: 2, name: "Rival" }, { id: 3, name: "Outside" }];
  const categories = [{ id: 10, name: "Beer" }, { id: 11, name: " beer " }, { id: 20, name: "Spirits" }, { id: 30, name: "Juice" }, { id: 40, name: "No activity" }];
  const brands = [{ id: 1, name: "Subject Lager", advertiserId: 1, categoryId: 10 },
    { id: 2, name: "Rival Lager", advertiserId: 2, categoryId: 11 },
    { id: 3, name: "Subject Spirit", advertiserId: 1, categoryId: 20 }];
  const categoryLinks = [{ advertiserId: 1, categoryId: 10 }, { advertiserId: 1, categoryId: 20 },
    { advertiserId: 1, categoryId: 40 }, { advertiserId: 2, categoryId: 11 }];
  const complianceRow = (id, advertiserId, brand, status = "approved", date = "2026-12-10T12:00:00Z") => ({
    id, advertiser: advertisers.find((a) => a.id === advertiserId).name, brand, status,
    uploadedAt: new Date(date), boardType: "LED", state: "Lagos", city: "Ikeja", siteCode: `SITE-${id}`,
    campaign: { client: { advertiserId } }, imageUrls: [`https://storage.googleapis.com/example/close-${id}.jpg`],
    capturedTimestamps: JSON.stringify([{ timestamp: null, filename: `close-${id}.jpg` }]),
    geolocations: JSON.stringify([{ latitude: 6.5, longitude: 3.3 }]),
  });
  const competitiveRow = (id, advertiserId, categoryId, date = "2026-12-12T12:00:00Z") => ({
    id, advertiserId, categoryId, createdAt: new Date(date), images: [], brand: { name: "Competitive Brand" },
    boardType: { name: "Unipole" }, state: { name: "Oyo" }, city: { name: "Ibadan" }, region: { name: "South West" },
    capturedTimestamps: "[]", geolocations: "[]",
  });
  return {
    advertiserId: 1, window: monthWindow("2026-12", new Date("2027-01-04T00:00:00Z")),
    advertisers, categories, brands, categoryLinks, historicalCategoryIds: [30],
    compliance: [complianceRow(1, 1, "Subject Lager", "pending", "2026-11-30T23:00:00Z"),
      complianceRow(2, 2, "Rival Lager"), complianceRow(3, 1, "Subject Spirit"),
      complianceRow(4, 1, "Unknown brand"), complianceRow(5, 1, "Subject Lager", "disapproved"),
      complianceRow(6, 1, "Subject Lager", "approved", "2026-11-03T12:00:00Z"),
      complianceRow(7, 2, "Rival Lager", "approved", "2026-11-03T12:00:00Z"),
      complianceRow(8, 1, "Subject Lager", "approved", "2026-12-31T23:00:00Z")],
    competitive: [competitiveRow(1, 1, 10), competitiveRow(2, 2, 10), competitiveRow(3, 2, 30),
      competitiveRow(4, 3, 999), competitiveRow(5, 2, 10, "2026-11-04T12:00:00Z")],
    now: new Date("2027-01-04T00:00:00Z"),
  };
}

test("calendar windows respect Lagos boundaries and year rollover", () => {
  const window = monthWindow("2026-01");
  assert.equal(window.start.toISOString(), "2025-12-31T23:00:00.000Z");
  assert.equal(window.end.toISOString(), "2026-01-31T23:00:00.000Z");
  assert.equal(window.previousMonth, "2025-12");
  assert.equal(monthWindow(undefined, new Date("2026-12-31T23:30:00Z")).month, "2027-01");
  for (const value of ["2026-13", "2026-1", ["2026-12"], "2026-12-01", "1999-01"]) assert.throws(() => monthWindow(value), { status: 400 });
});

test("combines both report sources and categories without double-assigning ambiguous compliance", () => {
  const report = buildMonthlyReport(fixture());
  assert.equal(report.summary.observations, 6);
  assert.equal(report.summary.subject.observations, 3);
  assert.equal(report.summary.subject.shareOfObservations, 50);
  assert.equal(report.summary.competitorsObserved, 1);
  assert.equal(report.categories.length, 4);
  assert.equal(report.categories.find((c) => c.name === "Beer").observations, 4);
  assert.equal(report.categories.find((c) => c.name === "Beer").subject.observations, 2);
  assert.equal(report.categories.find((c) => c.name === "Juice").subject.observations, 0);
  assert.equal(report.categories.find((c) => c.name === "No activity").subject.shareOfObservations, null);
  assert.equal(report.summary.subjectUnclassifiedCompliance, 1);
  assert.equal(report.dataQuality.disapprovedExcludedAcrossTwoMonths, 1);
  assert.equal(report.summary.complianceStatusCounts.pending, 1);
  assert(!report.observations.some((r) => r.id === 8 && r.source === "compliance"));
  assert.equal(report.categories.find((c) => c.name === "Beer").subject.shareChangePoints, 16.67);
  assert.equal(report.summary.subject.observationChangePercent, 200);
});

test("campaign advertiser identity takes priority over stale free text", () => {
  const data = fixture();
  data.compliance[0].advertiser = "Stale advertiser spelling";
  const report = buildMonthlyReport(data);
  assert.equal(report.observations.find((r) => r.id === 1 && r.source === "compliance").advertiserId, 1);
});

test("format distributions merge known spelling variants without changing evidence", () => {
  const data = fixture();
  data.compliance[0].boardType = "Lamppoles";
  data.compliance[1].boardType = "LAMP POLES";
  const report = buildMonthlyReport(data);
  const format = report.categories.find((c) => c.name === "Beer").formats.find((r) => r.name === "Lamp Poles");
  assert.equal(format.total, 2);
  assert.equal(format.subject, 1);
  assert.equal(format.competitors, 1);
  assert.equal(report.observations.find((r) => r.id === 1 && r.source === "compliance").boardType, "Lamppoles");
});

test("missing categories, no observations and partial months remain explicit", () => {
  const data = fixture();
  data.compliance = []; data.competitive = []; data.brands = []; data.categoryLinks = []; data.historicalCategoryIds = [];
  data.window = monthWindow("2026-12", new Date("2026-12-15T00:00:00Z"));
  const report = buildMonthlyReport(data);
  assert.equal(report.categories.length, 0);
  assert.equal(report.summary.subject.shareOfObservations, null);
  assert(report.dataQuality.warnings.some((w) => w.includes("in progress")));
  assert(report.dataQuality.warnings.some((w) => w.includes("No categories")));
  assert(buildPresentation(report).length >= 5);
});

test("client and account manager access is restricted to linked advertisers", async () => {
  const db = { user: { findUnique: async () => ({ advertiserId: 1, status: true }) },
    clientAccountManager: { findFirst: async ({ where }) => where.client.advertiserId === 1 ? { clientId: 5 } : null } };
  await authorizeAdvertiser({ id: 5, role: "CLIENT_AGENCY_USER" }, 1, db);
  await assert.rejects(authorizeAdvertiser({ id: 5, role: "CLIENT_AGENCY_USER" }, 2, db), { status: 403 });
  await authorizeAdvertiser({ id: 6, role: "ACCOUNT_MANAGER" }, 1, db);
  await assert.rejects(authorizeAdvertiser({ id: 6, role: "ACCOUNT_MANAGER" }, 2, db), { status: 403 });
  await assert.rejects(authorizeAdvertiser({ id: 7, role: "FIELD_AUDITOR" }, 1, db), { status: 403 });
  await authorizeAdvertiser({ id: 1, role: "SUPER_ADMIN" }, 2, db);
});

test("invalid format or advertiser ID is rejected before querying the database", async () => {
  for (const req of [
    { params: { advertiserId: "1" }, query: { format: "docx" } },
    { params: { advertiserId: "1abc" }, query: {} },
    { params: { advertiserId: "1" }, query: { month: "2026-99" } },
  ]) {
    let status;
    const res = { status: (value) => { status = value; return res; }, json: (body) => body };
    await monthlyReport(req, res);
    assert.equal(status, 400);
  }
});

test("all export formats are valid and workbook retains full observation data", async () => {
  const report = buildMonthlyReport(fixture());
  const pdf = await exportMonthlyReport(report, "pdf");
  assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
  const pptx = await exportMonthlyReport(report, "pptx");
  const JSZip = require("jszip");
  const zip = await JSZip.loadAsync(pptx);
  assert(zip.file("ppt/presentation.xml"));
  const slides = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
  assert.equal(slides.length, buildPresentation(report).length);
  const ExcelJS = require("exceljs");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await exportMonthlyReport(report, "xlsx"));
  const register = workbook.getWorksheet("Observation Register");
  assert.equal(register.getRow(8).getCell(1).value, report.observations[0].source);
  assert.equal(register.rowCount, report.observations.length + 7);
  assert.equal(workbook.getWorksheet("Category Scorecard").rowCount, report.categories.length + 7);
  assert.equal(workbook.getWorksheet("Unclassified Subject").rowCount, 8);
  assert.equal(register.views[0].ySplit, 7);
  assert(workbook.getWorksheet("Methodology"));
});

test("presentation elements stay within landscape page bounds", () => {
  const report = buildMonthlyReport(fixture());
  report.advertiser.name = "A very long advertiser name with international subsidiaries and several additional business units";
  for (const page of buildPresentation(report)) {
    for (const item of page.items) {
      assert(item.x >= 0 && item.y >= 0);
      assert(item.x + item.w <= 961, JSON.stringify(item));
      assert(item.y + item.h <= 541, JSON.stringify(item));
    }
  }
});
