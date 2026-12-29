# Monthly advertiser competitive intelligence

## Frontend integration

Populate the advertiser picker with `GET /advertisers?scope=competitive-report`.
This opt-in scope returns advertisers authorized for the caller's report view:
clients get their own advertiser, account managers get assigned clients'
advertisers, and administrators get the full catalog. Existing pagination and
`search` are supported. Other advertiser-catalog consumers are unchanged.

When an advertiser is selected, fetch:

```http
GET /advertisers/26/competitive-report?month=2026-12
auth-token: <JWT>
```

The response is `{ "data": { ... } }`. Use a month picker with `YYYY-MM` values.
Omitting `month` selects the current month in Africa/Lagos. Reports include a
comparison with the previous calendar month. Month boundaries are local midnight,
not UTC midnight. A month still in progress is prominently marked; its comparison
with the full previous month is provisional.

The main response properties are:

| Property | Purpose |
|---|---|
| `advertiser` | Selected advertiser's ID and name |
| `period` | Month, local timezone, UTC boundaries, partial-month flag, generation time |
| `summary` | Subject counts, shares, source/status mix, active competitors and category count |
| `ranking` | Overall observed advertiser comparison within the subject's categories |
| `categories` | Every linked category, including categories with no recorded monthly activity |
| `categories[].ranking` | Subject and competitors: counts, prior-month counts, shares, ranks and geographic coverage |
| `categories[].registeredAdvertisers` | Catalog advertisers in the category, including zero-observation advertisers |
| `categories[].geography`, `.cities`, `.formats`, `.brands` | Subject versus combined-competitor distributions |
| `categories[].insights`, `.recommendedActions` | Evidence-based findings and opportunities to validate |
| `observations` | All classified current-month records in the subject's categories, from both sources |
| `unclassifiedSubjectReports` | Subject compliance records with unresolved category mappings |
| `dataQuality`, `methodology` | Definitions, coverage warnings and exclusions |

`shareOfObservations` is a percentage in the range 0–100, or `null` when there
is no denominator. `shareChangePoints` is a percentage-point change, not a percent
change. Zero prior observations produce `null` for percentage growth. Do not
render nulls as zero. Tied advertisers receive the same rank; zero observations
have a null rank.

Observation detail links use the competitive report's `id` for competitive rows.
Compliance detail pages in the current frontend use `siteAssignmentId`, not the
compliance report's `id`; records without an assignment still expose photo links
and metadata but should not link to an unrelated assignment.

## Downloads

Use the same endpoint and month with a `format` parameter:

```text
/advertisers/26/competitive-report?month=2026-12&format=xlsx
/advertisers/26/competitive-report?month=2026-12&format=pdf
/advertisers/26/competitive-report?month=2026-12&format=pptx
```

```javascript
async function downloadCompetitiveReport({ backendUrl, token, advertiserId, month, format }) {
  const query = new URLSearchParams({ month, format });
  const response = await fetch(
    `${backendUrl}/advertisers/${advertiserId}/competitive-report?${query}`,
    { headers: { "auth-token": token } }
  );
  if (!response.ok) {
    const body = await response.json();
    throw new Error(body.error || "Unable to download report.");
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `MediaTrak-${advertiserId}-${month}.${format}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
```

Use `response.json()` for errors and JSON views, and `response.blob()` for file
downloads. Do not put a JWT in a download URL. `Content-Disposition` is exposed
through CORS if the frontend wants to use the server-generated filename.

PDF and PowerPoint share the branded landscape design: executive overview,
category scorecard, advertiser comparisons, geographic/format charts, full
category rankings, decision agenda, selected evidence links, data quality and
methodology. Charts highlight the subject in green and competitors in purple.
The PowerPoint uses editable text and native shapes. The logo is
`public/mediatrak-logo.jpeg`.

PDF and PowerPoint evidence registers show up to six subject and six competitor
observations with clickable photo links. They do not embed all source photos.
The Excel workbook contains the complete observations, every image URL, category
rankings, registered advertisers, geography, formats, brand activity, findings,
unclassified subject records, quality notes and definitions. Tables include filters
and frozen headings. All formats use the same report-building service.

## Classification and analysis rules

- Subject categories come from advertiser/category links, owned brands, and
  historical competitive-report category IDs. Categories with zero monthly
  observations are retained.
- Competitors with observations are discovered from **both compliance and
  competitive reports**, restricted to the subject's categories. Other categories
  belonging to a competitor do not enter the comparison.
- Compliance advertiser identity comes first from the campaign client's
  `advertiserId`; otherwise an unambiguous catalog name match is used.
- Compliance category comes from a matching brand belonging to that advertiser.
  When that is unavailable, a single known advertiser category can be used.
  Ambiguous records are excluded from category metrics and flagged. Subject
  records remain available in the unclassified register.
- Matching normalizes Unicode, case and whitespace. It does not guess business
  aliases, spelling variants or synonymous category names. Historical compliance
  uses current catalog mappings because the schema has no category snapshots.
- Format charts merge the known spacing/hyphen variants for Lamp Poles,
  Eye-Catcher, Mega Site and Wall Drape, and correct Portriat to Portrait;
  the evidence register retains the original submitted format.
- Approved and pending compliance observations are included with their review
  statuses; disapproved compliance observations are excluded. Competitive
  observations have no review workflow.
- Compliance membership uses `uploadedAt`; competitive membership uses `createdAt`.
  EXIF capture dates remain evidence metadata, never the monthly filter.
- Counts represent report records. Cross-source or cross-campaign observations
  are not deduplicated into physical placements: no shared site identifier exists.
  Shares are **not market share, spend, audience or effectiveness estimates**.
- Geographic and format gaps identify opportunities to investigate, not proof of
  absence. Business recommendations explicitly require coverage, reach, cost and
  placement-quality validation before changing allocations.

The read operations run within a repeatable-read transaction. Each export request
builds a fresh snapshot; later requests can reflect subsequent uploads or catalog
edits. No database migration or writes are required.

## Authorization

- `SUPER_ADMIN` and `CHIEF_ACCOUNT_MANAGER`: any advertiser.
- `ACCOUNT_MANAGER`: advertisers linked to clients assigned through
  `ClientAccountManager`.
- `CLIENT_AGENCY_USER`: the active client account's own `advertiserId`.
- Other roles: denied.

Competitor evidence within an authorized subject's categories is part of the
comparison. Personal user details, passwords and client contact information are
not selected for report generation.

Invalid IDs, months or formats return `400`; inaccessible advertisers return
`403`; a nonexistent advertiser returns `404` for authorized users.

The existing `GET /competitive-map/:id?month=YYYY-MM` URL now uses the same monthly
dataset and authorization. It retains the top-level `advertiserComplianceData`,
`advertiserCompetitiveData`, `competitorData`, and `advertiserHasComplianceReport`
properties and adds the complete report as `data`. Both subject sources are
returned simultaneously. `competitorData` can now contain either source; check
`source` when rendering. Existing competitive report upload, detail and history
routes are otherwise unchanged.

## Local review

```powershell
npm.cmd run test:competitive-reports
node -r dotenv/config scripts/preview-monthly-competitive-report.js 26 2026-12
```

The preview script reads the configured database and writes JSON, XLSX, PDF and
PPTX under `report-previews/<advertiserId>-<month>/` (ignored by Git).
