// Usage: node scripts/import-brand-catalog.js [--apply]
// Run prepare-brand-import.py first. Existing mappings are never overwritten.
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const { PrismaClient } = require("@prisma/client");

const directory = path.resolve("import-results/data-brand-import");
const manifest = JSON.parse(fs.readFileSync(path.join(directory, "manifest.json"), "utf8"));
const apply = process.argv.includes("--apply");
const prisma = new PrismaClient();
const normalize = (value) => value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
const save = (name, value) => fs.writeFileSync(
  path.join(directory, name), JSON.stringify(value, null, 2) + "\n"
);

function indexByName(records) {
  const index = new Map();
  for (const record of records) {
    const key = normalize(record.name);
    const matches = index.get(key) || [];
    matches.push(record);
    index.set(key, matches);
  }
  return index;
}

async function readCatalog(db) {
  const [brands, advertisers, categories, links] = await Promise.all([
    db.brand.findMany({ orderBy: { id: "asc" } }),
    db.advertiser.findMany({ orderBy: { id: "asc" } }),
    db.category.findMany({ orderBy: { id: "asc" } }),
    db.advertiserCategory.findMany(),
  ]);
  return { brands, advertisers, categories, links };
}

function planImport(catalog) {
  const brands = indexByName(catalog.brands);
  const advertisers = indexByName(catalog.advertisers);
  const categories = indexByName(catalog.categories);
  const advertiserById = new Map(catalog.advertisers.map((r) => [r.id, r]));
  const categoryById = new Map(catalog.categories.map((r) => [r.id, r]));
  const candidates = [];
  const skippedExisting = [];

  for (const entry of manifest.eligible) {
    const existing = brands.get(normalize(entry.brand)) || [];
    const advertiserMatches = advertisers.get(normalize(entry.advertiser)) || [];
    const categoryMatches = categories.get(normalize(entry.category)) || [];
    if (existing.length > 1 || advertiserMatches.length > 1 || categoryMatches.length > 1) {
      skippedExisting.push({ ...entry, reason: "Multiple existing records normalize to the same name" });
      continue;
    }
    if (existing.length) {
      const record = existing[0];
      const advertiser = advertiserById.get(record.advertiserId);
      const category = categoryById.get(record.categoryId);
      if (normalize(advertiser.name) !== normalize(entry.advertiser) ||
          normalize(category.name) !== normalize(entry.category)) {
        skippedExisting.push({
          ...entry, reason: "Existing brand has a different mapping", existingBrandId: record.id,
          existingAdvertiser: advertiser.name, existingCategory: category.name,
        });
        continue;
      }
      candidates.push({ ...entry, existingBrandId: record.id });
    } else {
      candidates.push(entry);
    }
  }

  const newAdvertisers = new Map();
  const newCategories = new Map();
  for (const entry of candidates) {
    const advertiserKey = normalize(entry.advertiser);
    const categoryKey = normalize(entry.category);
    if (!advertisers.has(advertiserKey) && !newAdvertisers.has(advertiserKey)) {
      newAdvertisers.set(advertiserKey, { name: entry.advertiser });
    }
    if (!categories.has(categoryKey) && !newCategories.has(categoryKey)) {
      newCategories.set(categoryKey, { name: entry.category });
    }
  }
  return {
    candidates, skippedExisting,
    newAdvertisers: [...newAdvertisers.values()], newCategories: [...newCategories.values()],
    summary: {
      sourceMappingRows: manifest.sourceMappingRows,
      sourceDistinctBrands: manifest.distinctBrandNames,
      sourceBrandsWithMultipleMappings: manifest.skipped.filter((r) => r.reason === "multiple mappings").length,
      eligibleSourceBrands: manifest.eligible.length,
      newBrands: candidates.filter((r) => !r.existingBrandId).length,
      existingBrandsAlreadyMatching: candidates.filter((r) => r.existingBrandId).length,
      existingBrandsSkipped: skippedExisting.length,
      newAdvertisers: newAdvertisers.size, newCategories: newCategories.size,
    },
  };
}

async function main() {
  let committed;
  const result = await prisma.$transaction(async (tx) => {
    // Prevent simultaneous runs of this importer from creating duplicates.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(75219, 1631)::text`;
    const before = await readCatalog(tx);
    const plan = planImport(before);
    const connection = new URL(process.env.DATABASE_URL);
    const target = { host: connection.hostname, database: connection.pathname.slice(1) };
    if (!apply) {
      save("preview.json", { target, ...plan });
      return { mode: "preview", target, ...plan.summary };
    }
    save("catalog-before.json", before);
    save("applied-plan.json", { target, ...plan });

    if (plan.newAdvertisers.length) await tx.advertiser.createMany({ data: plan.newAdvertisers });
    if (plan.newCategories.length) await tx.category.createMany({ data: plan.newCategories });
    const advertisers = indexByName(await tx.advertiser.findMany());
    const categories = indexByName(await tx.category.findMany());
    const links = new Map();
    const newBrands = [];
    for (const entry of plan.candidates) {
      const advertiserId = advertisers.get(normalize(entry.advertiser))[0].id;
      const categoryId = categories.get(normalize(entry.category))[0].id;
      links.set(`${advertiserId}:${categoryId}`, { advertiserId, categoryId });
      if (!entry.existingBrandId) newBrands.push({ name: entry.brand, advertiserId, categoryId });
    }
    const linked = links.size
      ? await tx.advertiserCategory.createMany({ data: [...links.values()], skipDuplicates: true })
      : { count: 0 };
    if (newBrands.length) await tx.brand.createMany({ data: newBrands });

    // Verify the complete eligible import and unchanged existing rows before committing.
    const after = await readCatalog(tx);
    const afterBrands = indexByName(after.brands);
    const afterAdvertisers = new Map(after.advertisers.map((r) => [r.id, r]));
    const afterCategories = new Map(after.categories.map((r) => [r.id, r]));
    for (const entry of plan.candidates) {
      const records = afterBrands.get(normalize(entry.brand)) || [];
      if (records.length !== 1 ||
          normalize(afterAdvertisers.get(records[0].advertiserId).name) !== normalize(entry.advertiser) ||
          normalize(afterCategories.get(records[0].categoryId).name) !== normalize(entry.category)) {
        throw new Error(`Imported brand mapping verification failed: ${entry.brand}`);
      }
    }
    for (const table of ["brands", "advertisers", "categories", "links"]) {
      const afterRows = new Set(after[table].map((r) => JSON.stringify(r)));
      if (before[table].some((r) => !afterRows.has(JSON.stringify(r)))) {
        throw new Error(`Existing ${table} changed; rolling back import`);
      }
    }
    const summary = {
      mode: "applied", target, ...plan.summary,
      newAdvertiserCategoryLinks: linked.count,
      totals: { brands: after.brands.length, advertisers: after.advertisers.length,
        categories: after.categories.length, advertiserCategoryLinks: after.links.length },
      verifiedBrandMappings: plan.candidates.length,
      existingRecordsPreserved: true,
      completedAt: new Date().toISOString(),
    };
    committed = summary;
    return summary;
  }, { timeout: 120000, maxWait: 15000, isolationLevel: "Serializable" });
  if (committed) save("result.json", result);
  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => {
  console.error("Catalog import failed:", error.message);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
