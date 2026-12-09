CREATE TABLE "Traffic" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    CONSTRAINT "Traffic_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Traffic_name_key" ON "Traffic"("name");

INSERT INTO "Traffic" ("name") VALUES ('Very High'), ('High'), ('Low');
INSERT INTO "Traffic" ("name")
SELECT DISTINCT "traffic" FROM "ComplianceReport"
WHERE "traffic" IS NOT NULL
ON CONFLICT ("name") DO NOTHING;

ALTER TABLE "ComplianceReport" ADD COLUMN "trafficId" INTEGER;
UPDATE "ComplianceReport" AS report
SET "trafficId" = traffic."id"
FROM "Traffic" AS traffic
WHERE traffic."name" = report."traffic";

ALTER TABLE "ComplianceReport" ALTER COLUMN "trafficId" SET NOT NULL;
ALTER TABLE "ComplianceReport" DROP COLUMN "traffic";
ALTER TABLE "ComplianceReport" ADD CONSTRAINT "ComplianceReport_trafficId_fkey"
  FOREIGN KEY ("trafficId") REFERENCES "Traffic"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
