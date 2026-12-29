const { addReportExportFields } = require("../Helpers/reportExportFields");

const normalize = (value) => String(value || "").normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
const clean = (value) => String(value || "").trim().replace(/\s+/gu, " ");
const round = (value) => Math.round(value * 100) / 100;
const share = (count, total) => total ? round(count / total * 100) : null;
const formatName = (value) => {
  const name = clean(value);
  const key = normalize(name).replace(/[\s\-\u2010-\u2015]+/gu, "");
  return ({ lamppoles: "Lamp Poles", eyecatcher: "Eye-Catcher", megasite: "Mega Site",
    walldrape: "Wall Drape", largeformat: "Large Format", portriat: "Portrait", portrait: "Portrait" })[key] || name;
};

function monthWindow(value, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Lagos", year: "numeric", month: "2-digit",
  }).formatToParts(now);
  const current = `${parts.find((p) => p.type === "year").value}-${parts.find((p) => p.type === "month").value}`;
  const month = value === undefined ? current : value;
  if (typeof month !== "string" || !/^(20\d{2}|2100)-(0[1-9]|1[0-2])$/.test(month)) {
    throw Object.assign(new Error("month must be YYYY-MM (2000–2100)."), { status: 400 });
  }
  const [year, number] = month.split("-").map(Number);
  // Lagos is UTC+1, with no daylight saving adjustment.
  const start = new Date(Date.UTC(year, number - 1, 1, -1));
  const end = new Date(Date.UTC(year, number, 1, -1));
  const previousStart = new Date(Date.UTC(year, number - 2, 1, -1));
  return {
    month, previousMonth: new Date(Date.UTC(year, number - 2, 1)).toISOString().slice(0, 7),
    start, end, previousStart, timezone: "Africa/Lagos",
    label: new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", month: "long", year: "numeric" }).format(start),
    isPartialMonth: start <= now && now < end,
    isFutureMonth: now < start,
  };
}

function buildMonthlyReport({ advertiserId, window, advertisers, categories, brands,
  categoryLinks, historicalCategoryIds = [], compliance, competitive, now = new Date() }) {
  const selected = advertisers.find((a) => a.id === advertiserId);
  if (!selected) throw Object.assign(new Error("Advertiser not found."), { status: 404 });
  const advertiserById = new Map(advertisers.map((a) => [a.id, a]));
  const advertisersByName = new Map();
  for (const a of advertisers) {
    const key = normalize(a.name);
    advertisersByName.set(key, [...(advertisersByName.get(key) || []), a]);
  }
  const categoryById = new Map(categories.map((c) => [c.id, c]));
  const categoriesByKey = new Map();
  for (const c of categories) {
    const key = normalize(c.name);
    if (!categoriesByKey.has(key)) categoriesByKey.set(key, { id: c.id, name: c.name, ids: [] });
    categoriesByKey.get(key).ids.push(c.id);
  }
  const advertiserCategoryKeys = new Map();
  const addCategory = (id, categoryId) => {
    const category = categoryById.get(categoryId);
    if (!category) return;
    if (!advertiserCategoryKeys.has(id)) advertiserCategoryKeys.set(id, new Set());
    advertiserCategoryKeys.get(id).add(normalize(category.name));
  };
  categoryLinks.forEach((link) => addCategory(link.advertiserId, link.categoryId));
  brands.forEach((brand) => addCategory(brand.advertiserId, brand.categoryId));
  historicalCategoryIds.forEach((categoryId) => addCategory(advertiserId, categoryId));
  competitive.forEach((r) => addCategory(r.advertiserId, r.categoryId));
  const brandIndex = new Map();
  for (const brand of brands) {
    const key = normalize(brand.name);
    brandIndex.set(key, [...(brandIndex.get(key) || []), brand]);
  }

  const observations = [];
  const unresolved = [];
  let disapprovedExcluded = 0;
  const selectedKey = `advertiser:${advertiserId}`;
  for (const r of compliance) {
    if (normalize(r.status) === "disapproved") { disapprovedExcluded++; continue; }
    const linkedId = r.campaign?.client?.advertiserId;
    const matches = advertisersByName.get(normalize(r.advertiser)) || [];
    const identity = advertiserById.get(linkedId) || (matches.length === 1 ? matches[0] : null);
    const advertiserKey = identity ? `advertiser:${identity.id}` : `name:${normalize(r.advertiser)}`;
    const matchingBrands = (brandIndex.get(normalize(r.brand)) || []).filter((brand) =>
      identity && brand.advertiserId === identity.id);
    const brandCategories = new Set(matchingBrands.map((brand) => normalize(categoryById.get(brand.categoryId)?.name)).filter(Boolean));
    const fallbackCategories = identity ? advertiserCategoryKeys.get(identity.id) || new Set() : new Set();
    const categoryKey = brandCategories.size === 1 ? [...brandCategories][0]
      : fallbackCategories.size === 1 ? [...fallbackCategories][0] : null;
    const exported = addReportExportFields(r, "imageUrls");
    const row = {
      source: "compliance", id: r.id, advertiserId: identity?.id || null,
      advertiserKey, advertiser: identity?.name || clean(r.advertiser) || "Unidentified advertiser",
      brand: clean(r.brand), date: r.uploadedAt, status: r.status,
      boardType: clean(r.boardType), state: clean(r.state), city: clean(r.city),
      region: "", siteCode: r.siteCode || "", siteAssignmentId: r.siteAssignmentId || null, address: r.address || "",
      mediaOwner: r.mediaOwner ?? "", message: r.message ?? r.comment ?? "", comment: r.comment ?? "",
      poster: r.Poster?.name ?? "", structure: r.Structure?.name ?? "",
      illumination: r.Illumination?.name ?? "", side: r.Side?.name ?? "", bsv: r.bsv ?? "",
      imageUrls: exported.imageUrls, closeShotUrl: exported.closeShotUrl,
      longShotUrl: exported.longShotUrl, latitude: exported.latitude,
      longitude: exported.longitude, dateCaptured: exported.dateCaptured,
      categoryMapping: brandCategories.size === 1 ? "brand catalog" : "single advertiser category",
    };
    if (!categoryKey || !identity) {
      unresolved.push({ ...row, categoryMapping: "unresolved",
        reason: !identity ? "Advertiser cannot be matched unambiguously to the catalog"
          : "Brand cannot be mapped uniquely and advertiser has multiple/no categories" });
      continue;
    }
    observations.push({ ...row, categoryKey, category: categoriesByKey.get(categoryKey).name });
  }
  for (const r of competitive) {
    const category = categoryById.get(r.categoryId);
    const identity = advertiserById.get(r.advertiserId);
    if (!category || !identity) continue;
    const exported = addReportExportFields(r, "images");
    observations.push({
      source: "competitive", id: r.id, advertiserId: identity.id,
      advertiserKey: `advertiser:${identity.id}`, advertiser: identity.name,
      categoryKey: normalize(category.name), category: categoriesByKey.get(normalize(category.name)).name,
      brand: r.brand?.name || "", date: r.createdAt, status: "not reviewed",
      boardType: r.boardType?.name || "", state: r.state?.name || "", city: r.city?.name || "",
      region: r.region?.name || "", siteCode: "", address: "",
      imageUrls: exported.imageUrls, closeShotUrl: exported.closeShotUrl, longShotUrl: exported.longShotUrl,
      latitude: exported.latitude, longitude: exported.longitude, dateCaptured: exported.dateCaptured,
      categoryMapping: "report category",
    });
  }
  const targetCategories = advertiserCategoryKeys.get(advertiserId) || new Set();
  const inPeriod = (r, start, end) => new Date(r.date) >= start && new Date(r.date) < end;
  const current = observations.filter((r) => targetCategories.has(r.categoryKey) && inPeriod(r, window.start, window.end));
  const previous = observations.filter((r) => targetCategories.has(r.categoryKey) && inPeriod(r, window.previousStart, window.start));
  const aggregate = (rows, previousRows = []) => {
    const byAdvertiser = new Map();
    for (const row of [...rows, ...previousRows]) {
      if (!byAdvertiser.has(row.advertiserKey)) byAdvertiser.set(row.advertiserKey, {
        advertiserId: row.advertiserId, advertiser: row.advertiser, isSubject: row.advertiserKey === selectedKey,
        observations: 0, previousObservations: 0, compliance: 0, competitive: 0,
        states: new Set(), cities: new Set(), brands: new Set(),
      });
    }
    if (!byAdvertiser.has(selectedKey)) byAdvertiser.set(selectedKey, {
      advertiserId, advertiser: selected.name, isSubject: true, observations: 0, previousObservations: 0,
      compliance: 0, competitive: 0, states: new Set(), cities: new Set(), brands: new Set(),
    });
    for (const row of rows) {
      const a = byAdvertiser.get(row.advertiserKey);
      a.observations++; a[row.source]++;
      if (row.state) a.states.add(normalize(row.state));
      if (row.city) a.cities.add(`${normalize(row.state)}:${normalize(row.city)}`);
      if (row.brand) a.brands.add(normalize(row.brand));
    }
    previousRows.forEach((row) => byAdvertiser.get(row.advertiserKey).previousObservations++);
    return [...byAdvertiser.values()].map((a) => ({ ...a,
      states: a.states.size, cities: a.cities.size, brands: a.brands.size,
      shareOfObservations: share(a.observations, rows.length),
      previousShareOfObservations: share(a.previousObservations, previousRows.length),
      observationChange: a.observations - a.previousObservations,
      observationChangePercent: a.previousObservations ? round((a.observations - a.previousObservations) / a.previousObservations * 100) : null,
      shareChangePoints: rows.length && previousRows.length
        ? round(a.observations / rows.length * 100 - a.previousObservations / previousRows.length * 100) : null,
    })).sort((a, b) => b.observations - a.observations || a.advertiser.localeCompare(b.advertiser))
      .map((a, _, all) => ({ ...a, rank: a.observations ? 1 + all.filter((b) => b.observations > a.observations).length : null }));
  };
  const distribution = (rows, dimension) => {
    const counts = new Map();
    for (const r of rows) {
      const label = dimension === "city" ? [r.city || "Unspecified", r.state].filter(Boolean).join(", ")
        : dimension === "boardType" ? formatName(r.boardType) || "Unspecified" : r[dimension] || "Unspecified";
      const key = normalize(label);
      if (!counts.has(key)) counts.set(key, { name: label, subject: 0, competitors: 0 });
      counts.get(key)[r.advertiserKey === selectedKey ? "subject" : "competitors"]++;
    }
    return [...counts.values()].map((r) => ({ ...r, total: r.subject + r.competitors }))
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  };
  const categoryReports = [...targetCategories].map((key) => {
    const rows = current.filter((r) => r.categoryKey === key);
    const previousRows = previous.filter((r) => r.categoryKey === key);
    const ranking = aggregate(rows, previousRows);
    const subject = ranking.find((r) => r.isSubject);
    const rivals = ranking.filter((r) => !r.isSubject && r.observations > 0);
    const geography = distribution(rows, "state");
    const formats = distribution(rows, "boardType");
    const insights = [];
    const actions = [];
    if (!rows.length) {
      insights.push("No classified observations were recorded in this category during the selected month.");
      actions.push("Validate field coverage before making allocation decisions; no observations does not establish market absence.");
    } else {
      insights.push(`${selected.name} recorded ${subject.observations} of ${rows.length} observations (${subject.shareOfObservations}%); ${rivals.length} other advertisers were observed.`);
      if (rivals[0]) insights.push(`The most observed competitor was ${rivals[0].advertiser} with ${rivals[0].observations} observations (${rivals[0].shareOfObservations}%).`);
      if (subject.shareChangePoints !== null) insights.push(`Share of recorded observations changed by ${subject.shareChangePoints > 0 ? "+" : ""}${subject.shareChangePoints} percentage points versus the previous month.`);
      else insights.push("A comparable share change is unavailable because one of the months has no classified observations.");
      const gaps = geography.filter((r) => r.subject === 0 && r.competitors > 0);
      if (gaps.length) actions.push(`Validate potential coverage gaps in ${gaps.slice(0, 3).map((r) => r.name).join(", ")}, where competitor activity was observed without subject observations.`);
      const rivalFormats = formats.filter((r) => r.subject === 0 && r.competitors > 0);
      if (rivalFormats.length) actions.push(`Assess the suitability of ${rivalFormats.slice(0, 3).map((r) => r.name).join(", ")} formats before testing placements; reach and cost data are needed to judge return.`);
      if (rivals[0] && rivals[0].observations > subject.observations) actions.push(`Review ${rivals[0].advertiser}'s observed formats and locations with the account team before changing the media plan.`);
      if (!actions.length) actions.push("Maintain monitoring and validate placement quality, reach and costs before reallocating investment.");
    }
    return {
      ...categoriesByKey.get(key), observations: rows.length, previousObservations: previousRows.length,
      subject, competitorsObserved: rivals.length, ranking, geography, cities: distribution(rows, "city"),
      formats, brands: distribution(rows, "brand"), insights, recommendedActions: actions,
      registeredAdvertisers: advertisers.filter((a) => advertiserCategoryKeys.get(a.id)?.has(key))
        .map((a) => ({ id: a.id, name: a.name, isSubject: a.id === advertiserId,
          observations: ranking.find((r) => r.advertiserId === a.id)?.observations || 0 })),
    };
  }).sort((a, b) => b.observations - a.observations || a.name.localeCompare(b.name));
  const ranking = aggregate(current, previous);
  const subject = ranking.find((r) => r.isSubject);
  const ownUnresolved = unresolved.filter((r) => r.advertiserKey === selectedKey && inPeriod(r, window.start, window.end));
  const statusCounts = {};
  for (const r of current.filter((r) => r.source === "compliance")) statusCounts[r.status] = (statusCounts[r.status] || 0) + 1;
  const warnings = [];
  if (window.isPartialMonth) warnings.push("The selected month is still in progress. Comparison is against the full previous month and is not like-for-like.");
  if (window.isFutureMonth) warnings.push("The selected month has not started.");
  if (!targetCategories.size) warnings.push("No categories could be linked to this advertiser; category comparisons are unavailable.");
  if (ownUnresolved.length) warnings.push(`${ownUnresolved.length} subject compliance reports could not be assigned to one category and are excluded from category metrics.`);
  const unresolvedCurrent = unresolved.filter((r) => inPeriod(r, window.start, window.end));
  if (unresolvedCurrent.length) warnings.push(`${unresolvedCurrent.length} compliance reports across the scanned monthly dataset could not be classified; competitor coverage may be incomplete.`);
  warnings.push("Catalog name variants and missing category links may fragment advertisers or categories; only case and whitespace are normalized.");
  return {
    advertiser: selected, period: { ...window, generatedAt: now.toISOString() },
    summary: { observations: current.length, previousObservations: previous.length,
      subject, categories: categoryReports.length,
      competitorsObserved: ranking.filter((r) => !r.isSubject && r.observations > 0).length,
      compliance: current.filter((r) => r.source === "compliance").length,
      competitive: current.filter((r) => r.source === "competitive").length,
      complianceStatusCounts: statusCounts, subjectUnclassifiedCompliance: ownUnresolved.length },
    ranking, categories: categoryReports, geography: distribution(current, "state"),
    formats: distribution(current, "boardType"), observations: current,
    unclassifiedSubjectReports: ownUnresolved,
    dataQuality: { warnings, disapprovedExcludedAcrossTwoMonths: disapprovedExcluded,
      unclassifiedComplianceAcrossCurrentMonth: unresolvedCurrent.length },
    methodology: [
      "Monthly membership uses compliance uploadedAt and competitive createdAt in Africa/Lagos; capture dates remain evidence metadata.",
      "All linked catalog/brand categories and historical competitive category IDs for the subject are considered, including categories with zero monthly observations.",
      "Compliance advertiser identity uses the campaign client's linked advertiser first, then an unambiguous normalized catalog name.",
      "Compliance category uses the matching brand's catalog category, or the advertiser's single known category. Ambiguous rows are excluded, never assigned to every category.",
      "Competitive reports use their stored advertiser and category IDs. Current catalog mappings are used for compliance because historical category snapshots are unavailable.",
      "Approved and pending compliance reports are included with their review statuses. Disapproved compliance reports are excluded. Competitive reports have no approval workflow.",
      "One observation is one report record, not a unique physical placement. Reports across sources/campaigns are not deduplicated because no common site identifier exists.",
      "Share of observations is a descriptive share of the recorded dataset, not market share, share of spend, audience reach or effectiveness. Collection intensity can differ by advertiser.",
      "Previous-month comparisons use full calendar months. Null percentage changes indicate no prior baseline; zero observations do not prove absence.",
      "Geographic/format gaps are hypotheses for validation. Allocation and return decisions require independent reach, cost, quality and audience evidence.",
    ],
  };
}

async function loadMonthlyReport(prisma, advertiserId, window) {
  // One read snapshot ensures all exports use internally consistent source data.
  const data = await prisma.$transaction(async (tx) => {
    const [advertisers, categories, brands, categoryLinks, historical, compliance, competitive] = await Promise.all([
      tx.advertiser.findMany({ select: { id: true, name: true }, orderBy: { id: "asc" } }),
      tx.category.findMany({ select: { id: true, name: true }, orderBy: { id: "asc" } }),
      tx.brand.findMany({ select: { id: true, name: true, advertiserId: true, categoryId: true } }),
      tx.advertiserCategory.findMany(),
      tx.competitiveReport.groupBy({ by: ["categoryId"], where: { advertiserId } }),
      tx.complianceReport.findMany({ where: { uploadedAt: { gte: window.previousStart, lt: window.end } },
        select: { id: true, advertiser: true, brand: true, boardType: true, city: true, state: true,
          siteCode: true, siteAssignmentId: true, address: true, status: true, uploadedAt: true, imageUrls: true,
          geolocations: true, capturedTimestamps: true,
          mediaOwner: true, message: true, comment: true, bsv: true,
          Poster: { select: { name: true } }, Structure: { select: { name: true } },
          Illumination: { select: { name: true } }, Side: { select: { name: true } },
          campaign: { select: { client: { select: { advertiserId: true } } } } },
        orderBy: [{ uploadedAt: "desc" }, { id: "desc" }] }),
      tx.competitiveReport.findMany({ where: { createdAt: { gte: window.previousStart, lt: window.end } },
        select: { id: true, advertiserId: true, categoryId: true, createdAt: true, images: true,
          geolocations: true, capturedTimestamps: true, brand: { select: { name: true } },
          boardType: { select: { name: true } }, region: { select: { name: true } },
          state: { select: { name: true } }, city: { select: { name: true } } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }] }),
    ]);
    return { advertisers, categories, brands, categoryLinks, historicalCategoryIds: historical.map((r) => r.categoryId), compliance, competitive };
  }, { isolationLevel: "RepeatableRead", timeout: 60000 });
  return buildMonthlyReport({ advertiserId, window, ...data });
}

module.exports = { normalize, monthWindow, buildMonthlyReport, loadMonthlyReport };
