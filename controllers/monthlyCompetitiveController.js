const prisma = require("../lib/prisma");
const { monthWindow, loadMonthlyReport } = require("../services/monthlyCompetitiveReport");

async function authorizeAdvertiser(user, advertiserId, db = prisma) {
  if (["SUPER_ADMIN", "CHIEF_ACCOUNT_MANAGER"].includes(user?.role)) return;
  if (user?.role === "CLIENT_AGENCY_USER") {
    const client = await db.user.findUnique({
      where: { id: Number(user.id) }, select: { advertiserId: true, status: true },
    });
    if (client?.status && client.advertiserId === advertiserId) return;
  }
  if (user?.role === "ACCOUNT_MANAGER") {
    const assignment = await db.clientAccountManager.findFirst({
      where: { accountManagerId: Number(user.id), client: { advertiserId } }, select: { clientId: true },
    });
    if (assignment) return;
  }
  throw Object.assign(new Error("You can only view reports for an advertiser linked to your client account or assigned clients."), { status: 403 });
}

async function getReport(req) {
  const value = req.params.advertiserId || req.params.id;
  if (!/^\d+$/.test(value || "") || !Number.isSafeInteger(Number(value)) || Number(value) <= 0) {
    throw Object.assign(new Error("A valid advertiser ID is required."), { status: 400 });
  }
  const advertiserId = Number(value);
  const window = monthWindow(req.query.month);
  await authorizeAdvertiser(req.user, advertiserId);
  return loadMonthlyReport(prisma, advertiserId, window);
}

exports.monthlyReport = async (req, res) => {
  try {
    const format = req.query.format || "json";
    if (!["json", "xlsx", "pdf", "pptx"].includes(format)) {
      return res.status(400).json({ error: "format must be json, xlsx, pdf or pptx." });
    }
    const report = await getReport(req);
    res.set("Cache-Control", "private, no-store");
    if (format === "json") return res.json({ data: report });
    const { exportMonthlyReport } = require("../services/competitiveReportExports");
    const buffer = await exportMonthlyReport(report, format);
    const types = {
      xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      pdf: "application/pdf",
    };
    const name = report.advertiser.name.normalize("NFKD").replace(/[^a-zA-Z0-9]+/g, "-").slice(0, 70) || "advertiser";
    res.type(types[format]);
    res.attachment(`MediaTrak-${name}-${report.period.month}-competitive-report.${format}`);
    return res.send(buffer);
  } catch (error) {
    if (!error.status) console.error("Monthly competitive report failed:", error);
    return res.status(error.status || 500).json({ error: error.status ? error.message : "Unable to generate monthly competitive report." });
  }
};

// The existing map URL now uses the same monthly dataset, including both sources.
exports.monthlyMap = async (req, res) => {
  try {
    const report = await getReport(req);
    const asMapRow = (row) => ({ ...row,
      ...(row.source === "competitive" ? {
        advertiser: { id: row.advertiserId, name: row.advertiser }, brand: { name: row.brand },
        category: { name: row.category }, boardType: { name: row.boardType },
        state: { name: row.state }, city: { name: row.city }, region: { name: row.region },
        createdAt: row.date, images: row.imageUrls,
      } : { uploadedAt: row.date }),
      geolocations: JSON.stringify([{ latitude: row.latitude, longitude: row.longitude }]),
      capturedTimestamps: JSON.stringify([{ timestamp: row.dateCaptured }]),
    });
    const own = report.observations.filter((r) => r.advertiserId === report.advertiser.id);
    res.set("Cache-Control", "private, no-store");
    return res.json({
      advertiserComplianceData: own.filter((r) => r.source === "compliance").map(asMapRow),
      advertiserCompetitiveData: own.filter((r) => r.source === "competitive").map(asMapRow),
      competitorData: report.observations.filter((r) => r.advertiserId !== report.advertiser.id).map(asMapRow),
      advertiserHasComplianceReport: own.some((r) => r.source === "compliance"),
      data: report,
    });
  } catch (error) {
    if (!error.status) console.error("Monthly competitive map failed:", error);
    return res.status(error.status || 500).json({ error: error.status ? error.message : "Unable to load monthly competitive map." });
  }
};

module.exports.authorizeAdvertiser = authorizeAdvertiser;
