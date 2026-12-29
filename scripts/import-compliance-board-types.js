// Populate BoardType from ComplianceReport without modifying source reports.
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();
const clean = (name) => name.normalize("NFKC").trim().replace(/\s+/gu, " ");
const keyFor = (name) => {
  const key = clean(name).toLowerCase().replace(/[\s\-\u2010-\u2015]+/gu, "");
  return key === "portriat" ? "portrait" : key;
};
const preferredNames = new Map([
  ["eyecatcher", "Eye-Catcher"], ["lamppoles", "Lamp Poles"],
  ["megasite", "Mega Site"], ["walldrape", "Wall Drape"],
  ["largeformat", "Large Format"], ["portrait", "Portrait"],
]);

async function main() {
  const directory = path.resolve("import-results/compliance-board-types");
  fs.mkdirSync(directory, { recursive: true });
  const result = await prisma.$transaction(async (tx) => {
    // Block concurrent writes to the destination while checking normalized names.
    await tx.$executeRaw`LOCK TABLE "BoardType" IN SHARE ROW EXCLUSIVE MODE`;
    const [source, before] = await Promise.all([
      tx.complianceReport.groupBy({ by: ["boardType"], _count: { _all: true } }),
      tx.boardType.findMany({ orderBy: { id: "asc" } }),
    ]);
    const groups = new Map();
    let blankReportsSkipped = 0;
    for (const record of source) {
      const name = clean(record.boardType);
      if (!name) {
        blankReportsSkipped += record._count._all;
        continue;
      }
      const key = keyFor(name);
      const variants = groups.get(key) || [];
      variants.push({ name, reports: record._count._all });
      groups.set(key, variants);
    }
    const existing = new Map();
    for (const record of before) {
      const key = keyFor(record.name);
      if (existing.has(key)) {
        throw new Error(`Existing duplicate board types require reconciliation: ${record.name}`);
      }
      existing.set(key, record);
    }
    const mappings = [];
    const missing = [];
    for (const [key, variants] of groups) {
      variants.sort((a, b) => b.reports - a.reports || a.name.localeCompare(b.name));
      const name = existing.get(key)?.name || preferredNames.get(key) || variants[0].name;
      mappings.push({ name, variants });
      if (!existing.has(key)) missing.push({ name });
    }
    const snapshot = path.join(directory, `before-${Date.now()}.json`);
    fs.writeFileSync(snapshot, JSON.stringify({ source, before, mappings }, null, 2) + "\n");
    if (missing.length) await tx.boardType.createMany({ data: missing });
    const after = await tx.boardType.findMany({ orderBy: { name: "asc" } });
    const keys = after.map((record) => keyFor(record.name));
    if (keys.length !== new Set(keys).size || [...groups.keys()].some((key) => !keys.includes(key))) {
      throw new Error("Board type coverage or uniqueness verification failed; rolling back");
    }
    return {
      sourceDistinctSpellings: source.length, uniqueSourceBoardTypes: groups.size,
      inserted: missing.length, reused: groups.size - missing.length,
      blankReportsSkipped, totalBoardTypes: after.length, boardTypes: after, mappings,
      verified: true, completedAt: new Date().toISOString(),
    };
  }, { timeout: 60000, maxWait: 15000 });
  fs.writeFileSync(path.join(directory, "result.json"), JSON.stringify(result, null, 2) + "\n");
  const { mappings, ...summary } = result;
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((error) => {
  console.error("Board type import failed:", error.message);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
