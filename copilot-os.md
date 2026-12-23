# Copilot OS — Internal Architecture Reference

> Lean reference for the NJ property-assessment management platform.
> Covers repo layout, component map, database schema, data pipeline, and vendor-specific business rules.
> Updated August 2026.
>
> Recent revisions: RLS enabled on all 49 `public` tables with `private`-schema
> scoping helpers (§ 3), storage buckets made private, direct local-folder
> photo workflow replacing the PowerComp print-time merge (§ 11), geocoder +
> appeal map + distance filter, Coordinates cleanup sub-tab, sales-pool chip
> filter w/ Lojik year adjustment, AppealLog→CME bracket label parity,
> masked sales reworked from display-time overlay to `sales_override` promotion
> with DB-backed skip decisions (§ 13), and a completeness pass adding the app
> shell / permission model (§ 14), Admin Job Management (§ 15), and the modules
> built after the original component map (§ 16).

---

## 1. Tech Stack

| Layer | Tech |
|-------|------|
| Frontend | React 18 (CRA), **Tailwind 2.2.19 via CDN**, Lucide icons |
| Mapping | Leaflet + react-leaflet (subject/comp maps), pdf-lib (PDF merge), pdfjs-dist (PDF parsing) |
| Geocoding | U.S. Census Bureau Batch Geocoder (free, manual round-trip CSV) + manual lat/lng entry |
| Backend / DB | Supabase (Postgres), Row-Level Security — **Project ID: `zxvavttfvpsagzluqqwn`** |
| Auth | Supabase Auth (email/password) |
| Exports | jsPDF (PDF), xlsx-js-style (Excel) |
| Multi-tenant | `organizations` table, `organization_id` FK on jobs/employees/profiles |

---

## 2. Repository Structure

```
public/
├── index.html                      App shell
├── lojik-logo.PNG                  Brand logo
├── lojik-pamphlet.pdf              Generated marketing pamphlet
├── Property Assessment Copilot.pdf Product overview PDF
├── hr-documents/                   Employee forms (handbook, I-9, time-off request)
└── templates/                      Document template folders (brochures, forms, letters, maps)

scripts/
└── generate-pamphlet.js            PDF-lib script to generate the Lojik pamphlet

supabase/
└── functions/
    └── recalculate-amenities/
        └── index.ts                Edge Function — recalculates property amenity areas

src/
├── App.js                          (2,134)  Router + auth guard + tenant context + inline Help modal (§ 14)
├── index.js                        (11)     Entry point
│
├── components/                     Top-level pages (rendered by App.js router)
│   ├── AdminJobManagement.jsx      (3,333)  Job CRUD, archiving, status lifecycle (§ 15)
│   ├── AppealMap.jsx                (293)   Leaflet subject+comps map (numbered pins, html2canvas capture)
│   ├── AppealsSummary.jsx           (715)   Cross-job appeal dashboard
│   ├── AssessorDashboard.jsx       (1,156)  External assessor client view
│   ├── BillingManagement.jsx       (4,835)  Contracts, billing events, invoices
│   ├── EmployeeManagement.jsx      (2,482)  HR, inspector management, analytics
│   ├── GeocodeStatusChip.jsx        (390)   Inline lat/lng status pin + edit modal for comp grids
│   ├── GeocodingTool.jsx           (2,941)  Admin-only Census batch geocoder (CSV round-trip + manual)
│   ├── LandingPage.jsx              (307)   Public landing / login
│   ├── OrganizationManagement.jsx   (748)   Org CRUD, subscriptions
│   ├── PayrollManagement.jsx       (1,591)  Payroll periods, processing
│   ├── ResetPassword.jsx             (97)   Supabase recovery-link password reset screen
│   ├── RevenueManagement.jsx       (1,535)  Revenue tracking, proposals
│   ├── UserManagement.jsx          (1,119)  Profile/user admin
│   │
│   └── job-modules/                Job-scoped modules (loaded inside JobContainer)
│       ├── JobContainer.jsx        (1,664)  Module dispatcher + data orchestrator
│       ├── FileUploadButton.jsx    (3,876)  Source-file upload + comparison engine
│       ├── ProductionTracker.jsx   (4,781)  Inspection analytics, charts
│       ├── ManagementChecklist.jsx (2,297)  Checklist management per job
│       ├── DataVisualizations.jsx  (1,184)  Data viz / chart components
│       ├── EdmundsSyncTab.jsx      (1,080)  "Edmunds Audit" — collector-file reconciliation (§ 16.1)
│       ├── InspectionInfo.jsx       (914)   Inspection data viewer
│       ├── ParcelPhotoStrip.jsx     (481)   Per-parcel photo picker strip (§ 11)
│       ├── JobPhotoSourcePanel.jsx  (122)   Local Pictures-folder connect/index UI (§ 11)
│       ├── AppealCoverage.jsx        (19)   Placeholder / redirect
│       │
│       ├── MarketAnalysis.jsx       (372)   Orchestrator → market-tabs/
│       ├── market-tabs/
│       │   ├── LandValuationTab.jsx        (13,191) ★ LARGEST — land rates, brackets, eco-obs
│       │   ├── PreValuationTab.jsx          (6,841) Normalization workflows + VCS Analyzer / Type-Use sub-tabs
│       │   ├── AttributeCardsTab.jsx        (6,063) Condition items + attribute cards
│       │   ├── OverallAnalysisTab.jsx       (4,271) Block mapping, condos, overall analysis
│       │   ├── DataQualityTab.jsx           (3,290) Validation checks + 6 sub-tabs (§ 16.6)
│       │   ├── CostValuationTab.jsx         (1,198) New construction, CCF
│       │   ├── VcsAnalyzerSubTab.jsx          (764) VCS consolidation guide (§ 16.7)
│       │   ├── CoordinatesSubTab.jsx          (501) Geocode cleanup queue (§ 9.7)
│       │   └── TypeUseNormalizationSubTab.jsx  (228) Raw → standard type/use code mapper (§ 16.8)
│       │
│       ├── FinalValuation.jsx       (190)   Orchestrator → final-valuation-tabs/
│       └── final-valuation-tabs/
│           ├── SalesComparisonTab.jsx      (8,516) ★ CME comparable search + evaluation (incl. distance filter)
│           ├── AppealLogTab.jsx            (5,831) Appeal log CRUD + PowerComp import + PDF export + CSV to BRT
│           ├── DetailedAppraisalGrid.jsx   (5,064) Manual appraisal + PDF export (→ `appeal-reports` bucket)
│           ├── AdjustmentsTab.jsx          (2,582) CME grid + bracket mapping + Adjustment Analysis sub-tab
│           ├── VacantLandAppraisalTab.jsx  (1,973) Vacant land evaluation
│           ├── SalesReviewTab.jsx          (1,965) Sales history review
│           ├── MarketDataTab.jsx           (1,672) Effective age / depreciation
│           ├── RatableComparisonTab.jsx    (1,108) Tax rate impact analysis
│           ├── AppellantEvidencePanel.jsx  (1,104) Appellant-supplied comps panel + BS Meter
│           ├── ClassEffectiveAgeReport.jsx   (636) Class 2 / MF / condo EFA grids (§ 16.4)
│           ├── ManageResultSetsTab.jsx       (578) CME result-set rename/archive/delete (§ 16.3)
│           ├── AdjustmentAnalysisTab.jsx     (516) Grid back-test UI + tax-board PDF (§ 16.2)
│           ├── AnalyticsTab.jsx              (468) Final recommendations
│           ├── ManualSalesModal.jsx          (363) Microsystems manual sale entry (§ 16.5)
│           └── ScanMaskedSalesModal.jsx      (356) Masked-sale scan / unmask decisions (§ 13)
│
├── contexts/
│   └── JobPhotoSourceContext.jsx    (174)   Per-job local photo index provider (§ 11)
│
├── data/
│   └── njZipToCity.js               (801)   NJ ZIP → city lookup (Census geocoder ZIP-sweep helper)
│
├── lib/
│   ├── supabaseClient.js           (5,319)  Supabase client, service layer, interpretCodes
│   ├── powercompPdfParser.js        (948)   BRT PowerComp Batch Taxpayer PDFs → per-subject photo packets
│   ├── adjustmentAnalysis.js        (925)   Adjustment-grid back-test engine (§ 16.2)
│   ├── localPhotoSource.js          (619)   Photo filename parser + IndexedDB store + folder indexer (§ 11)
│   ├── unmaskedSales.js             (466)   Masked-sale detection / promotion / reversal (§ 13)
│   ├── targetNormalization.js       (402)   Time/size normalization math
│   ├── appellantCompEvaluator.js    (398)   BS Meter — scores appellant comps
│   ├── adjustmentAnalysisPdf.js     (281)   Branded tax-board PDF for the adjustment back-test
│   ├── tenantConfig.js              (146)   Multi-tenant helpers
│   ├── effectiveAttributes.js       (125)   Card/SFLA derived markers (`_isMainCard`, `_effectiveSfla`) (§ 16.9)
│   ├── conditionRanking.js          (110)   Shared condition-code ranking / NCOVR normalization (§ 16.9)
│   ├── method2SalesExport.js         (84)   Method 2 VCS sales modal → xlsx (§ 16.9)
│   ├── yearBuiltCategories.js        (65)   Assessment-year-relative year-built bands (§ 16.9)
│   ├── appealReportBuilder.js        (60)   PDF download / zip-of-PDFs / safe filename helpers
│   ├── effectiveAge.js               (50)   Centralized EFA eligibility + vendor age↔year conversion (§ 16.9)
│   ├── salesCodes.js                 (30)   Sales-code normalization + allowlist (§ 16.9)
│   ├── utils/
│   └── data-pipeline/
│       ├── brt-updater.js          (2,092)  BRT re-upload delta processor
│       ├── microsystems-updater.js (1,954)  Microsystems re-upload delta processor
│       ├── brt-processor.js        (1,686)  BRT source-file parser → property_records
│       └── microsystems-processor.js (1,545) Microsystems parser → property_records
│
├── App.css / index.css             Global styles
└── (component-level .css files)    LandValuationTab.css, sharedTabNav.css, etc.
```

**Total source lines: ~128,000** (counted August 2026).

### Component Organization Pattern

Both `market-tabs/` and `final-valuation-tabs/` follow the same pattern:

- **Parent Orchestrator** — lightweight coordinator (`MarketAnalysis` 372 lines, `FinalValuation` 190 lines)
- **Child Tab Components** — heavy implementations live in sub-folders
- **Benefits** — clean file organization, logical grouping, no double data loading

### JobContainer Role

`JobContainer.jsx` is the central dispatcher for all job-scoped modules. It:
- Loads job metadata, property records, and market analysis data
- Passes shared state to child modules via props
- Handles assignment-aware loading (filters by `is_assigned_property` when applicable)
- Manages vendor detection and passes `vendorType` downstream

---

## 3. Database Schema & RLS (Live — August 2026)

All tables in `public` schema.

**RLS is enabled on all 49 public tables.** The original sweep covered 48 tables
on 2026-08-03; `riverton_property_vcs_backup` was created afterwards with RLS
off and was locked down separately (see the supporting-tables entry below). A
full audit on that occasion also confirmed the one `public` view,
`job_assignments_with_employee`, has `security_invoker = true`.

To re-audit at any time:

```sql
select c.relname, c.relrowsecurity
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
```

Note the grant convention: `anon` and `authenticated` hold broad table grants on
essentially every table, and **RLS is the only gate**. That is why a table
created without RLS is immediately world-writable through the publishable key,
and why enabling RLS — not revoking grants — is the fix that matches the
existing schema. See
`SECURITY-REMEDIATION.md` for the full policy map. Summary:
`SECURITY-REMEDIATION.md` for the full policy map. Summary: money tables
(billing/payroll/contracts/expenses/receivables/distributions/proposals) are
admin-only; job-scoped tables use `staff or own job`; identity tables use
`staff or own org`. Scoping is resolved by four SECURITY DEFINER helpers that
live in the **`private` schema**, not `public`: `private.app_is_admin()`,
`private.app_is_staff()`, `private.app_org_ids()`, `private.app_job_ids()`.

Five rules when touching policies:

1. **Never call a helper bare in a predicate.** Use
   `(select private.app_is_staff())` and
   `job_id in (select unnest(private.app_job_ids()))`. A bare call is evaluated
   per row — it made `select count(*)` on `property_records` time out.
2. **New helpers go in `private`, not `public`.** PostgREST exposes `public`, so
   anything there becomes a `/rest/v1/rpc/` endpoint and draws a weekly advisory
   email that cannot be muted.
3. **New tables need an explicit policy**, or they are invisible to the app. They
   also need explicit grants after the Oct 30 2026 Data API change (see
   `SUPABASE_RESOURCE_FIX.md`). And any new **view** needs
   `security_invoker = true`, or it bypasses RLS entirely.
4. **Never write `FOR ALL` next to a separate SELECT policy.** `ALL` includes
   SELECT, so both run on every read and Postgres ORs them. Write the admin side
   as explicit INSERT / UPDATE / DELETE (see `organizations`, `profiles`).
5. **New RPCs should be SECURITY INVOKER.** Now that RLS is on, a definer
   function is escalation the database does not need, and every definer function
   reachable at `/rest/v1/rpc` draws an advisory. `delete_organization_cascade`
   is invoker with an `private.app_is_admin()` guard — copy that shape.

### Never count in a loop

`count: 'exact'` per row/org/job is the single worst pattern in this codebase's
history. Revenue ran two counts per organization inside an `await` loop (30
serial requests); the Geocoder ran three per job across 55 jobs (165 requests).
The queries were 6–50 ms each — the cost was entirely round-trip latency
(100–200 ms apiece), so both pages took seconds while Billing, which reads small
tables, was instant.

Fixed by two grouped RPCs — `revenue_line_item_counts()` and
`geocode_coverage_by_job()` — each one query returning every row at once.
**If you need a count per N things, write one grouped query, not N counts.**

Note: `SET search_path` blocks SQL-function inlining, so these run as a
`Function Scan` (~650 ms) rather than an inlined parallel aggregate (~360 ms).
Worth it — keeping `search_path` pinned avoids a security advisory, and one
650 ms call still beats 165 round trips by a wide margin.

### Agent DB access under RLS — never use a `.env` file

RLS blocks the anon/publishable key from most tables, so agent-side helper
scripts (`scripts/lv-query.js`, `scripts/job-cols.js`) need the Supabase
**secret** key. That key lives **only as a platform environment variable**
(`SUPABASE_SECRET_KEY`), injected into the process at runtime. There is no
`.env` file on disk and there must never be one.

- To add or change it, use the environment-variable settings (Fusion:
  `ProposeEnvVariable`). Do **not** write it into `.env`, a script, or a doc.
- Scripts read `process.env.SUPABASE_SECRET_KEY` and
  `process.env.SUPABASE_URL || process.env.REACT_APP_SUPABASE_URL`. Only
  `REACT_APP_SUPABASE_URL` is actually set, so keep that fallback.
- The frontend gets `REACT_APP_SUPABASE_URL` + `REACT_APP_SUPABASE_ANON_KEY`
  (the `sb_publishable_...` key — the legacy `anon` JWT is disabled). Those are
  public by design and stay subject to RLS.
- `.env` is gitignored **and untracked**. It was tracked until `05ded38a`
  deleted it; while tracked, gitignore did nothing and the auto-commit bot kept
  committing it, which is what tripped GitHub push protection. If a `.env` ever
  reappears in `git ls-files`, that is the bug — remove it from the index, don't
  work around the push block.

### Core Tables

#### `organizations`
Multi-tenant root. Types: `internal` (PPA) or `assessor` (client).

| Column | Type | Notes |
|--------|------|-------|
| id | uuid PK | |
| name | text | |
| slug | text | unique |
| org_type | text | `internal` or `assessor` |
| single_job_mode | bool | assessor clients with one job |
| default_job_id | uuid | for single-job-mode orgs |
| tab_config | jsonb | controls which nav tabs are visible |
| subscription_status | text | `active`, `suspended`, `cancelled`, `trial`, `free` |
| annual_fee | numeric | |
| is_free_account | bool | |

#### `profiles`
Auth users. FK → `organizations.id` via `organization_id`.

| Column | Type | Notes |
|--------|------|-------|
| id | uuid PK | FK → auth.users |
| email | text | unique |
| role | text | `admin`, `manager`, `inspector`, `viewer` |
| employment_status | text | `active`, `inactive`, `terminated` |
| organization_id | uuid | FK → organizations |

#### `employees`
Operational staff records (separate from auth profiles).

| Column | Type | Notes |
|--------|------|-------|
| id | uuid PK | |
| employee_number | text | |
| first_name, last_name, initials | text | |
| role | text | |
| inspector_type | text | |
| employment_status | text | |
| auth_user_id | uuid | optional link to auth.users |
| has_account | bool | |
| organization_id | uuid | FK → organizations |
| accessible_organization_ids | uuid[] | cross-org access |

#### `employee_organizations`
Many-to-many for cross-org employee access.

#### `jobs`
Central entity — one job = one municipality revaluation project.

| Key Columns | Type | Notes |
|-------------|------|-------|
| id | uuid PK | |
| job_name, client_name | text | |
| status | text | `draft`, `active`, `suspended`, `terminated`, `expired`, `complete`, `archived` |
| ccdd_code | varchar | county-district-district code |
| county, state, municipality | text | NJ default |
| vendor_type | varchar | `BRT` or `Microsystems` |
| vendor_detection | jsonb | auto-detected vendor info |
| organization_id | uuid | FK → organizations |
| parent_job_id | uuid | self-FK. **Unused** — nothing in the app writes it; only read in `JobContainer`'s select list. Archiving does not snapshot (§ 15.5) |
| year_of_value | int | |
| director_ratio | numeric | |
| total_properties | int | |
| source_file_version | text | |
| source_file_version_id | uuid | |
| parsed_code_definitions | jsonb | from code-file upload |
| infoby_category_config | jsonb | info-by code groupings |
| unit_rate_config / staged_unit_rate_config | jsonb | |
| attribute_condition_config | jsonb | |
| story_height_config | jsonb | code → floor-level mappings |
| workflow_stats | jsonb | |
| needs_reprocessing | bool | flag for analytics refresh |
| appeal_summary_snapshot | jsonb | cached appeal stats |
| current_class_*_count/total | int/bigint | Class 1,2,3A,3B,4,6 current values |
| previous_projected_class_*_count/total | int/bigint | delta tracking from prior upload |
| rate_calc_budget, rate_calc_current_rate | numeric | |

#### `job_assignments`
Links employees to jobs with roles (`Lead Manager`, `Assistant Manager`, `inspector`, `reviewer`).

### Property Data

#### `property_records` (~314K rows)
Master property table. One row per block/lot/qualifier/card per job.

| Key Columns | Type | Notes |
|-------------|------|-------|
| property_composite_key | text | unique — `{job_id}_{block}_{lot}_{qual}_{card}` |
| property_block, property_lot, property_qualifier | text | |
| property_m4_class, property_cama_class | text | |
| property_location | text | street address |
| property_vcs | text | value comparison set |
| owner_name, owner_street, owner_csz | text | |
| sales_price, sales_date, sales_nu | numeric/date/text | |
| values_mod_land/improvement/total | numeric | MOD (current) values |
| values_cama_land/improvement/total | numeric | CAMA values |
| values_base_cost, values_det_items, values_repl_cost | numeric | cost approach components |
| asset_* fields | various | building attributes (year_built, sfla, lot_sf, bedrooms, story_height, etc.) |
| asset_effective_age | int | **BRT: stored as year; Micro: stored as yearPrior - age** |
| landur_1..6, landurunits_1..6 | text/numeric | land-use codes and units |
| landffcond_*, landurcond_*, landffinfl_*, landurinfl_* | text | land condition/influence codes |
| landffcondpc_*, landurcondpc_*, landffinflpc_*, landurinflpc_* | numeric | BRT percents paired with the codes above (`_1`–`_6`) |
| landff_*, landavgdep_*, landfftri_* | numeric | BRT per-slot `LANDFF_n` / `LANDAVGDEP_n` / `LANDFFTRI_n` (`_1`–`_6`); `asset_lot_frontage`/`asset_lot_depth` remain the rollups. Exported with land codes/units/adjustments + market_manual lot acre/SF in the Page by Page worksheet export (Microsystems exports frontage/depth/asset acre/SF). **BRT export headers are the literal source names, each field grouped `_1`–`_6`** (`LANDFF_1..6`, then `LANDAVGDEP_1..6`, then `LANDFFTRI_1..6`, …) because the CSV drives BRT mass updates — driven by `BRT_LAND_FIELDS` in `PreValuationTab.exportWorksheetToExcel`; column name = header lowercased |
| front_ft_1..3, avg_depth_1..3 | numeric | Microsystems per-slot `Front Ft1-3` / `Avg Depth1-3`; `asset_lot_frontage` (sum) / `asset_lot_depth` (avg) remain the rollups. Not to be confused with `depth1-4` / `depthn1-4`, which are detached-item dimensions. Page by Page export: rollups + acre/SF, then `Front Ft1-3`, `Avg Depth1-3`, `Overall Adj Reason1-4`, `Overall Adj Percent1-4` under source header names (`MICRO_LAND_FIELDS`) |
| asset_model | text | BRT `MODEL`. Microsystems: 2nd `Location` + 2nd `Filler`, read **by position** in `parseSourceFile` (the renamed `Filler2` collides with a real `Filler2` header). Surfaced in CME search (`compFilters.model` / `sameModel`, default off), Sales Pool + Comp Browser column/chip filter, and the Detailed grid `model` row under Style — all gated on the job having any non-null model (age-restricted communities, e.g. Berkeley) |
| overall_adj_reason1..4, overall_adj_percent1..4 | text/numeric | Microsystems land adjustment codes + percents (`Overall Adj Reason/Percent{n}`) |
| misc_1_brt..5 / misc_item_1..3 | text | Misc codes. `src/lib/miscCodes.js` reads + decodes them (BRT Residential KEY 39, Micro field_codes 590–593). Drives CME `compFilters.misc` / `matchMiscSubject` (e.g. shore-town elevation: select Ground/Elevated/Raised + Match Subject), Sales Pool / Comp Browser Misc column + chips, Detailed `misc_codes` row. **BRT MAP keys are positions, not codes** (Berkeley pos 19 = code 26) — use `item.KEY`. ⚠️ `AdjustmentsTab.loadAvailableCodes` still uses the position, so BRT `miscellaneous_<n>` adjustment IDs are wrong wherever position ≠ code (confirmed: Jackson, Oct 2026). Not yet fixed. |
| special_tax_code_1..4 | text | special tax district codes |
| basement/garage/deck/patio/porch/pool areas | numeric | extracted physical attributes |
| utility_heat/water/sewer | text | translated utility info |
| topography, clearing | text | |
| detached/attached item codes + areas | text/numeric | up to 11 detached, 15 attached |
| is_assigned_property | bool | filtered inspection scope |
| inspection_measure/list/price_by | text | inspector initials |
| inspection_info_by | varchar | info-by category code |
| vendor_source | text | `BRT` or `Microsystems` |
| is_new_since_last_upload | bool | |
| net_condition_pct | numeric | BRT NCOVR field |
| property_latitude, property_longitude | numeric | Geocoded coordinates (Census, manual, or inherited from mother lot) |
| geocode_source | text | `census`, `manual`, `inherited_motherlot`, `skipped`, or null |
| geocode_match_quality | text | Census match type, `Manual`, `inherited_motherlot`, `no_street_number`, etc. |
| geocoded_at | timestamptz | Last geocode update timestamp |

#### `property_market_analysis` (~230K rows)
Per-property market analysis data. FK → `property_records` via `property_composite_key`.

| Column | Type | Notes |
|--------|------|-------|
| values_norm_size | numeric | size-normalized value |
| values_norm_time | numeric | time-normalized value |
| location_analysis | text | location code |
| new_vcs | text | reassigned VCS |
| sales_history | jsonb | historical sales |
| cme_include_override | bool | force include/exclude from CME |

#### `inspection_data` (~117K rows)
Inspector field data with override tracking and payroll linkage.

### Market Analysis Data

#### `market_land_valuation`
One row per job. Stores all land-valuation config and results.

| Key Fields | Notes |
|------------|-------|
| worksheet_data | jsonb — per-block land worksheets |
| bracket_config, bracket_analysis | bracket definitions and results |
| cascade_rates | block-to-block rate cascading |
| allocation_study | land allocation analysis |
| overall_analysis_results/config | block mapping, condo analysis |
| normalization_config, time_normalized_sales | normalization settings/results |
| eco_obs_code_config | location code definitions (35=Busy Street, FL=Flood, etc.) |
| eco_obs_summary_adjustments | policy-level adjustments by location |
| eco_obs_applied_adjustments | computed per-property adjustments |
| cost_conv_factor | cost conversion factor (CCF) |
| cost_valuation_from/to_year, cost_valuation_excluded, cost_valuation_depr_overrides | Cost Valuation tab state, all written together by **Save Years**. `depr_overrides` = `{ property_composite_key: depr }` for hand-edited Depr cells; unedited rows fall back to `1 − (currentYear − yearBuilt)/100` |
| vacant_land_appraisals | jsonb array of saved VLA results |
| custom_attribute_rollup, additional_cards_rollup | attribute card summaries |
| zoning_config | zoning code mappings |
| target_allocation | target land allocation % |

### Final Valuation Data

#### `final_valuation_data`
Per-property final values.

| Column | Type | Notes |
|--------|------|-------|
| actual_efa, recommended_efa | numeric | effective age values |
| depr_factor | numeric | depreciation factor |
| new_calculated_value | numeric | cost approach result |
| projected_improvement, projected_total | numeric | |
| cme_projected_assessment | numeric | CME result |
| cme_min_range, cme_max_range | numeric | CME confidence range |
| cme_comp1..5 | text | comparable property keys |
| final_method_used | text | `cost`, `cme`, `manual` |
| final_recommended_value | numeric | |
| projected_6_override | numeric | manual Class 6 override |
| result_name | text | named result set |
| imported_from, import_date | text/timestamptz | cross-job import tracking |

#### `job_tax_rates`
Current and projected tax rates per job (general, school, county).

#### `job_adjustment_grid`
CME adjustment definitions per job. Columns: `bracket_0` through `bracket_9` for price-bracket values.

#### `job_settings`
Key-value settings per job (e.g., `year_prior_to_due_year`).

#### `job_cme_evaluations`
Individual CME evaluation results. Stores comparables array (jsonb), projected assessment, confidence score.
Status workflow: `pending` → `saved` → `applied` / `set_aside`.

#### `job_cme_result_sets`
Named saved CME result batches per bracket.

#### `job_cme_bracket_mappings`
Maps VCS/type-use codes to CME price brackets.

#### `job_custom_brackets`
User-defined custom price bracket columns with per-attribute adjustment values.

### Appeal Tracking

#### `appeal_log` (~1,859 rows)
Full appeal lifecycle tracking.

| Key Fields | Notes |
|------------|-------|
| appeal_number, appeal_year | |
| property_block/lot/qualifier | |
| status_code | `W`, `S`, `D`, `H`, `AWOP`, `AWP`, `A`, `M` |
| cme_bracket | `CSP`, `PSP`, `HSP`, `ALL` |
| judgment_value, loss, possible_loss, loss_pct | |
| attorney_*, petitioner_name | |
| evidence_status, stip_status | |
| import_source | `ONLINE_SYSTEM`, `XLS`, `CSV`, `PDF`, `MANUAL` |
| property_composite_key | text | Direct link to `property_records` |
| appeal_type | text | Standard improved vs vacant land workflow |
| vla_projected_value | numeric | Vacant Land Appraisal projected value (used when `appeal_type` = vacant land) |
| appellant_comps | jsonb | Appellant-supplied comps captured in `AppellantEvidencePanel` |
| appellant_comps_updated_at | timestamptz | Last edit timestamp for appellant comps |
| farm_mode | bool | Toggle that loosens NU acceptability (allows `33`) for farm appeals |

### Financial / Operations

#### `job_contracts`
Contract terms per job (retainer, end-of-job, appeals year 1-3 splits).

#### `billing_events`
Individual billing entries per job.

#### `payroll_periods`
Payroll period definitions with processing settings.

#### `expenses`
Monthly expense tracking by category.

#### `shareholder_distributions`
Owner distribution tracking.

#### `office_receivables`
Outstanding receivables.

#### `proposals`
Business development proposals → can convert to organization.

### Supporting Tables

| Table | Purpose |
|-------|---------|
| `source_file_versions` | Version history of uploaded source files |
| `comparison_reports` | Upload-to-upload diff reports |
| `property_class_changes` | Class change audit trail |
| `analytics_runs` | Saved VCS analysis snapshots |
| `county_hpi_data` | FHFA House Price Index by NJ county |
| `job_responsibilities` | Assigned property scope per job |
| `job_access_grants` | Cross-job data access for assessor employees |
| `job_sales_pool_overrides` | Named sales pool filter overrides |
| `checklist_items` | Per-job checklist items |
| `checklist_item_status` | Checklist completion tracking |
| `checklist_documents` | File attachments on checklist items |
| `planning_jobs` | Pre-contract pipeline planning |
| `appeal_powercomp_photos` | Per-property photo-packet metadata imported from BRT PowerComp PDFs. **Legacy / fallback** — superseded by `appeal_photos` for new appeals. Columns: `id`, `job_id`, `property_composite_key`, `storage_path`, `page_count`, `source_filename`, `imported_at`, `imported_by`. |
| `appeal_photos` | Per-parcel front-photo picks for appeal reports, populated from the local Pictures folder via `ParcelPhotoStrip` (Detailed tab). One row per `(job_id, property_composite_key)` — re-picking replaces. Columns: `id`, `job_id`, `property_composite_key`, `appeal_id` (nullable), `storage_path`, `source` (`powercama` / `powerpad` / `user_upload` / `clipboard`), `original_filename`, `capture_ts` (T<14 digits> if from a PowerCama-stamped file), `picked_by`, `picked_at`, `caption`. |
| `appeal_reports` | Per-subject Appeal Report PDFs uploaded from the Detailed tab. Source of truth for what gets printed from the Appeal Log; uploads replace prior versions for the same subject. Columns: `id`, `job_id`, `property_composite_key`, `appeal_id`, `storage_path`, `source_filename`, `page_count`, `uploaded_at`, `uploaded_by`. |
| `riverton_property_vcs_backup` | **Rollback data for a conference demo — do not drop without reading this.** One atomic snapshot (2026-08-17) of Riverton's *real* `property_records.property_vcs`, 2,026 rows, one per parcel: `id`, `job_id`, `property_composite_key`, `old_property_vcs`, `backed_up_at`. Riverton's live VCS was deliberately overwritten with a consolidated demo structure (37 granular codes such as `R4HW` / `R8EB` collapsed into `RIVE` / `RIVW` / `DNTN` / `COMM`); 1,005 of 2,026 parcels currently differ. Riverton is an **active** job that is not actually being reassessed, so this table is the only record of its true VCS. Referenced by no application code. Created without RLS; locked down later with the standard `admin_only` policy. |
| `nu_code_dictionary` | NJ NU (non-usable) deed transaction code dictionary (N.J.A.C. 18:12-1.1). Columns: `code`, `short_form` (human-readable label used in autogenerated commentary), `category`, `description`, `usable` (bool), `notes`, `source`, `updated_at`. |

### Storage Buckets (Supabase Storage)

| Bucket | Purpose |
|--------|---------|
| `appeal-reports` | Appeal report PDFs generated by `DetailedAppraisalGrid` (one per subject, keyed by `CME_<ccdd>_<block>_<lot>[_<qual>].pdf`). Downloaded on demand by Appeal Log for batch print. |
| `powercomp-photos` | Photo-only PDF packets sliced out of imported BRT PowerComp Batch Taxpayer Reports. **Legacy / fallback** — superseded by `appeal-photos` for new appeals. Still merged into appeal reports at print time via pdf-lib when no `appeal_photos` rows exist for the subject. |
| `appeal-photos` | Front photos picked per parcel via `ParcelPhotoStrip` from the local PowerCama/Powerpad Pictures folder. Path convention: `<jobId>/<safe_composite_key>/front_<timestamp>.<ext>`. Read at PDF-generation time to emit the "Subject & Comps Photos" page. Re-picking auto-deletes the prior blob. |

---

## 4. Data Pipeline

### Source File Upload Flow

```
User uploads .txt/.csv
  → FileUploadButton.jsx detects vendor (BRT vs Microsystems)
  → Calls processor:
      brt-processor.js        OR  microsystems-processor.js
  → Parser extracts fields → upserts into property_records
  → Stores version in source_file_versions
  → On re-upload, uses updater:
      brt-updater.js          OR  microsystems-updater.js
  → Updater diffs against existing, generates comparison_report
  → Updates property_records, flags is_new_since_last_upload
  → Sets job.needs_reprocessing = true
```

### Processor vs Updater Split

- **Processor** — first-time ingest: parses raw vendor file, maps fields, inserts `property_records`
- **Updater** — subsequent uploads: diffs new file against existing records, tracks adds/removes/changes, creates `comparison_reports`

### Code File Upload

Separate from source file. Uploads a code-definitions file that gets parsed into `jobs.parsed_code_definitions` (jsonb). Used by `interpretCodes()` in `supabaseClient.js` to translate numeric codes to human-readable descriptions (e.g., building class codes, VCS codes).

---

## 5. Vendor Differences: BRT vs Microsystems

### Effective Age / Depreciation (Critical)

This is the most important vendor difference in the system.

| Concept | BRT | Microsystems |
|---------|-----|--------------|
| `asset_effective_age` stored as | Calendar year (e.g., 2015) | `yearPrior - age` (stored as year) |
| Actual EFA display | Show as-is (year) | Convert back: `yearPrior - storedValue` = age |
| Recommended EFA formula output | Year (e.g., 2015) | Age in years (e.g., 10) |
| DEPR formula | `1 - ((yearPrior - year) / 100)` | `1 - (age / 100)` |

**The Microsystems processor converts age → year for storage**, so the DB always stores a year-like value. The UI layer in `MarketDataTab.jsx` converts back to age for display.

### Field Mapping Differences

| Data Point | BRT Field | Microsystems Field |
|------------|-----------|-------------------|
| Story height | STORYHGT | Story Height |
| Bedrooms | BEDTOT | Total Bedrms |
| Special tax codes | EXEMPT_SPECIAL_TAXCODE1-4 | Sp Tax Cd1-2 (max 2) |
| Finished basement | BSMNTFINISHCODE/AREA | direct SF |
| Detached items | Code+Width+Depth | Code+Area (with raw_detached_items jsonb) |
| Utilities | UTILS codes (cat 52 translation) | Gas Yn / Water Yn / Sewer Yn |
| Model | MODEL → `asset_model` | 2nd `Location` + 2nd `Filler` (by position) → `asset_model` |
| Land adj codes | `landffcond/landurcond` (positive), `landffinfl/landurinfl` (negative), `_1`–`_6` | `overall_adj_reason1`–`4` |
| Land adj percents | `land*pc_1`–`_6` | `overall_adj_percent1`–`4` |

### Land Adjustment Percents (stored vendor-native — do not convert)

| | BRT | Microsystems |
|---|---|---|
| Meaning of the stored number | **Magnitude** of the adjustment: `10` = 10% | **Factor**: `110` = +10%, `90` = −10%, `100` = none |
| Direction comes from | Which column it's in — `*COND*` = positive, `*INFL*` = negative | The value itself (> 100 or < 100) |
| Value range seen | 1–125 (Berkeley, Oct 2026); never 0 or 100 | — |

Both are stored exactly as the vendor ships them. To get a multiplier:
BRT `cond` → `1 + pc/100`, BRT `infl` → `1 − pc/100`, Microsystems → `pct/100`.
Don't normalize at ingest: BRT files carry percents with no paired code (and `00` codes with no percent), so a converted value would silently invent a direction.
Note `PreValuationTab` derives +/- for Microsystems from `overall_adj_percent` vs 100 — correct for Micro, **wrong if ever pointed at BRT percents**. `DataQualityTab`'s `!== 0 && !== 100` "has adjustment" test is likewise a Microsystems idiom; it's harmless on BRT today only because BRT never emits 100.

---

## 6. Key Business Concepts

### Property Classification (NJ)
- **Class 1** — Vacant land
- **Class 2** — Residential
- **Class 3A** — Farm (regular)
- **Class 3B** — Farm (qualified)
- **Class 4** — Commercial/Industrial (4A/4B/4C)
- **Class 6** — Personal property (6A/6B/6C)

### Valuation Methods
1. **Cost Approach** (MarketDataTab) — replacement cost × depreciation + land value
2. **Sales Comparison / CME** (SalesComparisonTab) — comparable market evaluation with weighted comps
3. **Manual / Override** (DetailedAppraisalGrid) — appraiser-entered values with PDF export

### CME Workflow
```
AdjustmentsTab: Define adjustment grid (attributes × price brackets)
  → Map VCS/type-use codes to brackets (job_cme_bracket_mappings)
  → SalesComparisonTab: Run iterative evaluation
    → Find comparable sales within filters
    → Apply adjustments from grid
    → Weight by similarity score
    → Generate projected_assessment
  → Save result sets (job_cme_result_sets)
  → Apply to final_valuation_data
```

### Land Valuation Workflow (LandValuationTab)
```
Bracket setup → Vacant sales analysis → Allocation study
  → Land rate recommendation → Cascade rates across blocks
  → Eco-obs adjustments (location codes)
  → Per-property land values written to property_market_analysis
```

### Appeal Log Workflow
- Appeals imported via XLS/CSV/PDF or manual entry
- Tracked through status codes: W(Withdrawn), S(Settled), D(Dismissed), H(Heard), etc.
- Auto-linked to CME evaluations for projected values
- Supports evidence tracking and stipulation workflow

### Multi-Tenant Architecture
- `organizations` table is the root tenant
- Jobs, employees, profiles all FK → organization_id
- `internal` org = PPA (sees everything)
- `assessor` orgs = external clients (scoped to their jobs)
- `single_job_mode` + `default_job_id` for simple assessor setups
- `tab_config` controls which navigation sections are visible per org

---

## 7. Service Layer (supabaseClient.js)

Key exports beyond the Supabase client itself:

- **`interpretCodes(jobId, category, code)`** — translates numeric vendor codes to descriptions using `parsed_code_definitions`
- **Data fetch helpers** — centralized queries for properties, market analysis, final valuation
- **Inspection data services** — CRUD for inspection_data with override tracking
- **File processing orchestration** — coordinates processor/updater pipeline

---

## 8. Export Capabilities

| Format | Component | What |
|--------|-----------|------|
| PDF | DetailedAppraisalGrid | Individual property appraisal report |
| PDF | VacantLandAppraisalTab | Vacant land appraisal report |
| Excel | SalesComparisonTab | CME evaluation results |
| Excel | AppealLogTab | Appeal log export |
| Excel | MarketDataTab | Market data / EFA worksheet |
| Excel | LandValuationTab | Land worksheets, bracket analysis |
| Excel | ProductionTracker | Inspection analytics |

Both PDF generators support appeal-number auto-detection from `appeal_log` and manual override.

---

## 9. Geocoding & Mapping (Added Post-Initial Guide)

### 9.1 Geocoder Component (`GeocodingTool.jsx`)

Admin-only top-level utility (nav: **🗺️ Geocoder**, route `/geocoding-tool`, gated by `canManageUsers`). Wired in `App.js:1510` and rendered at `App.js:1732`.

**Pipeline (Option B — manual round-trip):**

1. Pick a job → tool reads `property_records` for that job and computes coverage stats.
2. **Generate input CSV(s)** — one row per *parcel identity* (block/lot/qualifier — the date prefix in `property_composite_key` is stripped so multiple roll-year copies of the same parcel collapse). Chunked at exactly **10,000 rows per file** (Census batch limit) and downloaded as `<job-name>_part-N-of-M.csv`.
3. Admin uploads each CSV to <https://geocoding.geo.census.gov/geocoder/geographies/addressbatch> (benchmark `Public_AR_Current`, vintage `Current_Current`).
4. **ZIP-sweep variants** — for stubborn rows the tool can emit synthetic ZIP variants using `src/data/njZipToCity.js`. Variant rows use a `__<zipIdx>` suffix on the composite key; on result import the suffix is stripped via `stripVariantSuffix()` so the matched coords collapse back onto the single parent parcel.
5. Admin downloads result CSV(s) from Census and uploads them back into the tool.
6. **Preview match stats → commit to `property_records`** with `geocode_source = 'census'`, `geocode_match_quality = <Census match type>`, `geocoded_at = now`.
7. **Manual entry pass** — for `No_Match` / suspect rows, paste a `lat, lng` copied from a Google Maps right-click. Stamped `geocode_source = 'manual'` / `geocode_match_quality = 'Manual'`.
8. **Skipped rows** — addresses with no street number (or otherwise un-geocodable) are stamped `geocode_source = 'skipped'` so they don't keep showing up as outstanding work. They can be un-skipped from the manual list.
9. **Mother-lot inheritance** — condo children (`property_qualifier` matching `C%`) without coords inherit the mother lot's lat/lng with `geocode_source = 'inherited_motherlot'`. This runs both as part of a manual save (children of the saved parent) and as a one-shot "inherit from mother lot" pass.

### 9.2 Inline Geocode Status Chip (`GeocodeStatusChip.jsx`)

Tiny circular pin chip embedded in every comp grid (Sales Comparison, Vacant Land, Detailed/Appellant). Click → modal with two text inputs that accept either `40.123, -74.567` (Google right-click format) or two whitespace-separated numbers. Save writes directly to `property_records` by `property_composite_key` and stamps `geocode_source = 'manual'`. Calls `onSaved(coords)` so the parent can patch its in-memory copy without a full reload.

### 9.3 Appeal Map (`AppealMap.jsx`)

Leaflet + react-leaflet renderer used in the Detailed Appraisal report.

- Draws a numbered subject pin and numbered comp pins, with optional polylines from subject → each comp.
- `FitBounds` helper auto-fits the cluster on mount with `padding=20`, `maxZoom=16`, plus a small zoom nudge for tight clusters (Leaflet otherwise picks an overly conservative level).
- Exports `distanceMiles(a, b)` — Haversine miles between two `[lat, lng]` points. **Re-used by `SalesComparisonTab` for the distance filter** (`import { distanceMiles } from '../../AppealMap'`).
- Map div carries an `id` for `html2canvas` capture so the Detailed PDF can embed the rendered map as a "Subject & Comps Location Map" page.

### 9.4 Step 5 Manual Cleanup Chips (`GeocodingTool.jsx`)

The Step 5 "Manual entry (No_Match fallback)" panel has two filter chip rows that narrow the manual cleanup queue (`manualCandidates`). They do **not** affect the bulk CSV emitters in Step 2 — those still ship the full ungeocoded set.

- **Class chips** (multi-select). Built from distinct `property_m4_class` values present on the loaded job, sorted in canonical NJ order (`1, 2, 3A, 3B, 4A, 4B, 4C, 5A, 5B, 6A, 6B, 6C`, then anything else alphabetical). Each chip shows a live count derived from the *base* manual list (search + `manualFilter` applied, but before chip filters), so the count tells you exactly what that chip would yield if toggled. A `clear` link appears once at least one class is active.
- **Sales-pool chip** (single toggle). When on, restricts to parcels with `sales_date` inside the sales-pool window (see 9.5). The chip's count is computed against the *class-filtered* base, so it adapts when classes are toggled. The chip is hidden when the selected job has no `end_date` to anchor the window.

Implementation notes:

- `manualBaseList` (memo) does the manual-filter / search / dedupe work without the chip filter. `manualCandidates` = `manualBaseList.filter(passesCsvFilters).slice(0, 100)`. Per-chip counts are derived from `manualBaseList` so they don't lie when other chips are on.
- `passesCsvFilters` is the predicate: empty class set + `csvSalesInPool=false` = original full base. The same predicate is used by `manualCandidates` only — Step 2's bulk generators (`generateCsvBatches`, `generateVariantCsvBatches`, `generateTiesOnlyVariantCsv`) intentionally do not consult it.
- The `jobs` query (`GeocodingTool.jsx:432`) was extended to select `end_date` and the joined `organizations(org_type)` so the chips can compute the sales-pool window and apply the Lojik adjustment without a second round-trip.
- `fetchAllJobProperties` (`GeocodingTool.jsx:323`) was extended to select `sales_date` — without it the chip filter silently matched zero rows.

### 9.5 Sales-Pool Window & Lojik Year Adjustment

Both the Step 5 chip in the admin Geocoder and the user-facing `CoordinatesSubTab` use the same window math, anchored on `jobs.end_date`:

```
assessmentYear = isLojik ? (end_date.year - 1) : end_date.year
isLojik        = job.organizations.org_type === 'assessor'
window.start   = 10/1 (assessmentYear - 2)
window.end     = 10/31 (assessmentYear - 1)
```

This matches the convention used by `SalesComparisonTab.getCSPDateRange`, `AppellantEvidencePanel.sampleRange`, and `DetailedAppraisalGrid` (search those for `isLojikTenant ? rawYear - 1 : rawYear`). The Lojik adjustment exists because for assessor-tenant jobs `end_date` is the *job* end (one year after the assessment year), not the assessment date itself — so the raw year would shift every window forward by twelve months and quietly wrong-bucket ~12 months of sales on every Lojik job.

The window deliberately covers a single 13-month span (10/1 to 10/31 the next assessment year forward — the +1 month tail keeps late-October recordings safely inside) instead of the older multi-period CSP/PSP/HSP options. We removed those buttons because the cleanup queue cares about "is this a sale we'll need a coordinate for at search-radius time?", not which sub-bucket it belongs in. If the multi-period concept ever needs to come back, both `csvSalesWindow` (Geocoder) and `salesWindow` (CoordinatesSubTab) are the only places to extend.

### 9.6 Recovery Sweep & Ties-Only ZIP Variant CSV (`GeocodingTool.jsx`)

The Step 2 "Recovery sweep" panel hosts ZIP-variant emitters for long-tail recovery. There are now two:

- **`generateVariantCsvBatches`** — the original ZIP sweep. Takes every still-pending parcel, explodes it into one CSV row per configured ZIP (configured per job via the `variant_postal_zips` `job_settings` row, edited with the ZIP modal). Each row's composite key carries a `__<zipIdx>` suffix so the result import can map matches back to the parent parcel.
- **`generateTiesOnlyVariantCsv`** — added after the Dunellen tie problem. Uses the same per-ZIP sweep but restricts to parcels Census flagged as `Tie` in the most-recently imported result (`parsedResults.matchStatus === 'Tie'`). Same `__<zipIdx>` suffix scheme and same downstream import path; just a much smaller payload aimed at re-resolving ties by forcing the configured ZIPs/cities for that town instead of letting Census guess between adjacent boroughs.

Address normalization for both flows runs through `normalizeAddressForCensus` (route rewrite, suffix canon, ordinal handling) and the `ordinalWordVariant` helper. The main CSV emits **both** the numeric (`336 3RD ST`) and the word-form (`336 THIRD ST`) variant per parcel via a `__o1` suffix, because TIGER inconsistently indexes numbered streets in either form on a per-segment basis. The ties-only emitter does the same on top of the per-ZIP sweep when ordinals are present (`__<zipIdx>n` for numeric, `__<zipIdx>w` for word).

### 9.7 User-Facing Coordinates Cleanup Sub-Tab (`CoordinatesSubTab.jsx`)

Lives at **Job → Market Analysis → Data Quality → 📍 Coordinates**. Open to all users with access to the job (managers, Lojik clients, admins) — the full admin Geocoder stays admin-only. The sub-tab reads the already-loaded `properties` prop (no extra DB round-trip) and gives users a focused queue for filling/correcting individual coordinates without touching the bulk Census flow.

- **Buckets** — `Pending` (no coords), `Review` (low-confidence Census quality: `Tie`, `Non_Exact`, `ZIP Centroid`, `Approximate`), `Fixed` (`geocode_source = 'manual'` or high-confidence quality `Exact` / `Match` / `Rooftop`). Bucket counts shown as colored chips at the top.
- **Inline edits** — each row uses `<GeocodeStatusChip />`, which writes lat/lng directly to `property_records` and stamps `geocode_source = 'manual'` / `geocode_match_quality = 'Manual'`. Local patch map keeps the row's bucket up to date without a refetch.
- **Same chip pair** as the admin Geocoder Step 5 (class multi-select + sales-pool toggle, both with live counts). Same Lojik year adjustment. The class-chip count is derived from the post-skipped base; the sales-pool count is derived from the class-filtered base for the same "tells the truth as you compose" property.
- **Show skipped** checkbox (default off) — `geocode_source = 'skipped'` rows are intentional non-actionable parcels and should stay out of the everyday queue.
- **Open in Google Maps** link prefilled with `address, town, county, NJ, zip` so a user can right-click the parcel, copy the `lat, lng`, and paste it into the chip modal.

If `jobData.organizations.org_type` isn't already in the `properties` parent loader, the Lojik adjustment falls back to `jobData.org_type` and finally to "no Lojik adjustment" — the chip just hides itself if no `end_date` is available rather than silently filtering zero rows.

### 9.8 CME Distance-from-Subject Filter (`SalesComparisonTab.jsx`)

New `compFilters.maxDistanceMiles` field (default `''` = no filter, see `SalesComparisonTab.jsx:62`). When set:

- Comps without lat/lng are **excluded** under this rule (we can't prove they're in range).
- Subject without lat/lng → filter is **disabled in the UI** (we don't pretend we can filter when we don't have a reference point).
- Step `0.25` mile increments. Applied via `distanceMiles([sLat, sLng], [cLat, cLng])` against `maxDistance`.

---

## 10. Appeal PDF Round-Trip with BRT PowerComp (Added Post-Initial Guide)

A two-direction integration with BRT's PowerComp tool, all driven from `AppealLogTab.jsx`.

### 10.1 PowerComp PDF Photo-Packet Import

PPA's appeal reports lack property photos. BRT PowerComp's "Batch Taxpayer Report" PDFs do have them. We import the PowerComp PDF, slice out just the photo pages per subject, and stitch them back into our own appeal reports at print time.

- **Parser** — `src/lib/powercompPdfParser.js` (`parsePowerCompPdf(input)`).
  - Uses `pdfjs-dist` with the CDN worker (`pdfjsLib.GlobalWorkerOptions.workerSrc`).
  - Walks every page, classifying as **data page** (contains keywords like `Sales Date`, `SFLA`, `Per Sq Ft Value`, etc.) or **photo page** (everything else).
  - Reads the subject BLQ off each data page using textual landmarks (`Subject` → `Block Lot Qualifier Card` row), tolerating 3- or 4-cell rows since the qualifier cell is often blank.
  - Returns per-subject **packets**: `{ block, lot, qualifier, address, dataPageIndices, photoPageIndices, allPageIndices }`.
- **Import flow** (Appeal Log → "Import Batch PwrComp PDF" modal, `AppealLogTab.jsx:4923`):
  1. User uploads the PowerComp PDF.
  2. Parser produces packets; matched against this job's properties by normalized BLQ.
  3. For each match, the photo pages are extracted with `pdf-lib` into a small per-subject sub-PDF, uploaded to the `powercomp-photos` storage bucket, and a metadata row upserted into `appeal_powercomp_photos` (composite key, storage path, page count, source filename, imported_at).
  4. The photo packet pages get a footer crediting **BRT Technologies PowerComp** (attribution is mandatory — they generated the photos).
- **Print flow** — `buildPrintablePdfForAppeal(appeal)` in `AppealLogTab.jsx:2548`:
  1. Downloads the saved appeal report from `appeal-reports` bucket.
  2. Uses `pdfjs-dist` to **scan and classify each report page** by keyword (`detailed evaluation`, `dynamic adjustments`, `subject & comps location map`, `appellant evidence summary`, `chapter 123`) into buckets.
  3. Re-emits the PDF in the canonical section order:
     1. Static comp grid (Detailed Evaluation)
     2. Dynamic Adjustments
     3. **Direct-from-folder Photos page** (from `appeal_photos`, see section 11)
     4. Subject & Comps Location Map (if present)
     5. Appellant Evidence Summary (if present)
     6. Chapter 123 Test (Director's Ratio)
  4. Anything that can't be classified is appended at the end in original order (we never silently drop a page).

> **PowerComp packets are no longer merged at print time.** The Photos page from
> the local-folder picker (section 11) is the sole source of subject and comp
> photos. Old `appeal_powercomp_photos` rows and `powercomp-photos` blobs may
> still exist for legacy subjects and are deliberately ignored
> (`AppealLogTab.jsx:2561`). The import button and the CSV export in 10.2 both
> still work.

### 10.2 Selective CME → BRT PowerComp CSV Export

Round-trip companion: lets staff hand the *finalized* CME comps back to BRT PowerComp so PowerComp can pre-fill its own report. Driven by the **"Select Result Sets for PowerComp Export"** modal (`AppealLogTab.jsx:4798`).

- Candidates list = every saved CME result set currently linked to an appeal in this job.
- All candidates are **checked by default**. The point of the modal is to *un-check* runs you don't want shipped — common when a single subject has both an assessor run and an appellant run, or a manager rebuttal that shouldn't go to BRT.
- Subjects are visually grouped (block/lot/qualifier + address shown only on the first row of each subject; subsequent rows show `—`).
- Confirm → emits a CSV in BRT's expected format. Excel-safe value handling — values are written as raw cell content (no `="..."` formula wrappers, which BRT was rejecting in earlier revs).

---

## 11. Direct Local-Folder Photo Workflow (replaces PowerComp PDF rip)

The PowerComp PDF round-trip in section 10.1 was a workaround for the fact
that PPA's appeal reports lack property photos. The direct workflow makes
that workaround unnecessary by reading photos straight off the user's
machine (`C:\Powerpad\Pictures\<CCDD>` or `C:\PowerCama\pictures\<CCDD>`)
and uploading only the user-chosen front photo per parcel into Supabase.

**Files involved:**

| File | Role |
|------|------|
| `src/lib/localPhotoSource.js` | Filename parser + per-Job IndexedDB store + folder picker + indexer. Vendor-aware filename parser handles BRT (`CCDD_B_L_Q__N`), Microsystems (`CCDD-B-L-Q--N`), and PowerCama T-stamps (`CCDD_B_L_Q__T20241106144506-01.jpg`). `.BAK` tombstones (PowerCama soft-delete) are skipped entirely. |
| `src/contexts/JobPhotoSourceContext.jsx` | Provider mounted in `JobContainer` keyed off `jobId + ccdd`. Single source of truth for the indexed photo map. Walks the disk once per session; both the panel and the strip read from this. |
| `src/components/job-modules/JobPhotoSourcePanel.jsx` | Connect/disconnect/re-index UI under the version banner. Shows file count + parcel count when connected. Surfaces the `IFRAME_BLOCKED` error with an "Open in New Tab" affordance (note: even the new-tab fallback hits the same restriction inside the editor host — testing requires a real deploy). |
| `src/components/job-modules/ParcelPhotoStrip.jsx` | Compact horizontal strip mounted at the bottom of `DetailedAppraisalGrid`. One column per parcel (Subject + non-manual Comps). Arrow-key cycling, click-to-pick (`⭐ Use`), file-picker `+`, `Ctrl+V` paste. Default export = `ParcelPhotoStrip` (the strip); named export `ExportPhotosPreview` is the read-only thumbnail row used inside the Export PDF modal. |
| `src/components/job-modules/final-valuation-tabs/DetailedAppraisalGrid.jsx` | Builds `photoStripParcels`, mounts the strip, adds an "Include Photos" toggle in the export modal, makes the map preview collapsible (capture div stays mounted offscreen for `html2canvas`), and emits the new "Subject & Comps Photos" page in `generatePDF`. |
| `src/components/job-modules/final-valuation-tabs/AppealLogTab.jsx` | `buildPrintablePdfForAppeal` recognizes `subject & comps photos` as a new bucket and slots it into canonical order. Prefers the new page over the legacy PowerComp packet — PowerComp is now a fallback only for legacy reports. |

**Storage contract:**

- One row per `(job_id, property_composite_key)` in `appeal_photos` — the
  unique constraint is the enforcement point. Re-picking calls
  `storage.remove([oldStoragePath])` then upserts the row.
- Storage bucket `appeal-photos` is private. Path
  `<jobId>/<safe_composite_key>/front_<timestamp>.<ext>` where
  `safe_composite_key` is the composite key with non-`[a-zA-Z0-9._-]`
  characters replaced by `_`.
- `source` column tracks provenance (`powercama` / `powerpad` /
  `user_upload` / `clipboard`).
- `capture_ts` column carries the PowerCama T-stamp when present so the
  caption can show "captured 11/06/24 2:45pm" downstream.

**PDF output integration:**

`DetailedAppraisalGrid.generatePDF` adds the Photos page after the Map
page. 3×2 grid on a landscape letter, role label only as caption (no
addresses — those are already on the comp grid earlier in the report).
Page is silently skipped if no parcels in `photoStripParcels` have a
picked photo.

`AppealLogTab.buildPrintablePdfForAppeal` re-classifies the saved report
PDF's pages by keyword scanning. New `buckets.photos` matches
`subject & comps photos` (handling both `&` and `&amp;`). Canonical print
order is now:

1. Static comp grid
2. Dynamic Adjustments
3. **Direct-from-folder Photos page** (the only photo source)
5. Subject & Comps Location Map
6. Appellant Evidence Summary
7. Chapter 123 Test
8. Anything unclassified, in original order

**Key constraints enforced by the design:**

- **Per parcel, not per role.** A parcel that's a Subject in one appeal
  and a Comp in another shares the same picked photo. `appeal_photos` has
  `unique (job_id, property_composite_key)`. There is intentionally no
  `parcel_role` column.
- **Appellant comps are NOT included in the Detailed strip.** Per user
  request, those will get their own pick UI off `AppellantEvidencePanel`
  (next branch).
- **The folder picker is blocked in the editor preview iframe** by
  Chromium spec. `canUsePersistentPicker()` returns false and the panel
  surfaces an `IFRAME_BLOCKED` warning with an "Open in New Tab" button.
  Push-and-test is the only way to validate the full flow.

---

## 12. Ground Rules for New Branches

**READ BEFORE TOUCHING ANYTHING.**

This codebase has been built iteratively over the course of a year. Every pattern that looks "weird" was likely solved through multiple rounds of debugging with the user. Before refactoring, restructuring, or "improving" existing code:

### Do NOT:
- Refactor working code that wasn't part of the request
- "Clean up" vendor-specific branching logic — it exists because BRT and Microsystems genuinely work differently
- Simplify the EFA/depreciation math — the conversions between age-as-year and age-as-age are correct and intentional
- Remove or consolidate what looks like duplicate logic between BRT and Microsystems paths — they are intentionally separate
- Add abstractions, wrapper functions, or "helper utilities" around code that works fine inline
- Change how `interpretCodes` works — it handles vendor-specific code translation and the structure is deliberate
- Normalize database field names or suggest schema migrations unless explicitly asked
- Add TypeScript, PropTypes, or type annotations unless asked
- Add error boundaries, loading skeletons, or UX polish that wasn't requested
- Move files, rename components, or restructure folders

### Do:
- Read the relevant component fully before making changes
- Ask "is this intentional?" before changing any pattern that seems odd
- Check this document for context on vendor differences before touching anything in the data pipeline or EFA logic
- Make surgical, minimal changes scoped to exactly what was requested
- Trust that large components (LandValuationTab at 13,191 lines) are large for a reason — they contain complex, interrelated workflows that break when split apart

### Patterns That Look Wrong But Are Correct

| Pattern | Why It's Intentional |
|---------|---------------------|
| `asset_effective_age` stores a year, not an age (Microsystems) | Processor converts age→year for uniform storage; UI converts back for display |
| Separate processor + updater files per vendor | First upload vs re-upload have fundamentally different logic (diff tracking, comparison reports) |
| `MarketAnalysis.jsx` is only 372 lines | It's an orchestrator — all real work is in `market-tabs/` children |
| `FinalValuation.jsx` is only 190 lines | Same pattern — orchestrator for `final-valuation-tabs/` |
| `supabaseClient.js` at 5,319 lines | Centralized service layer — it's large because it's the single source of truth for data operations |
| Components with 2,000-12,000 lines | These are full workflow modules with inline state, calculations, and UI — splitting them creates worse problems than keeping them together |
| Inline calculations in JSX components | The depreciation/normalization/CME math needs to live close to the UI that displays it — extracting to separate files creates synchronization bugs |
| `property_composite_key` used as FK (not uuid) | Block+lot+qualifier+card is the natural key in NJ tax assessment — it's the identifier that survives across file uploads |
| Multiple jsonb columns on `market_land_valuation` | One row per job with rich jsonb fields is the correct model — it avoids join complexity for data that's always loaded together |
| `is_assigned_property` filter vs dedicated join table | Assignment-aware loading was solved at the flag level intentionally — the join table `job_responsibilities` stores the upload, but the flag on `property_records` is what the app queries |
| Geocoder uses a manual CSV round-trip instead of an API call | The Census Bureau batch geocoder is free but rate-limited and synchronous. Doing it manually (download CSV → upload to Census → upload result back) avoids API keys, billing, and throttling. The tool chunks at exactly 10,000 rows because that's the Census batch ceiling. |
| `property_composite_key` gets a `__<zipIdx>` suffix on Census variant rows | The ZIP-sweep pass deliberately submits multiple postal-ZIP variants for the same parcel. The synthetic suffix is stripped on result import (`stripVariantSuffix`) so all variant matches collapse back to the same parent property. |
| `geocode_source = 'skipped'` is a real value, not a null | We need to remember that a parcel was *intentionally* skipped (no street number, etc.) so it stops re-appearing in the outstanding-work list. Treat it as a third state, not as "missing coords". |
| Condo children inherit the mother lot's lat/lng instead of being geocoded individually | Condo children share a footprint with the mother lot, and Census often can't geocode a `<address> UNIT 4B` cleanly. Inherited coords are stamped `geocode_source = 'inherited_motherlot'` so they're distinguishable from real Census matches. |
| `AppealLogTab` re-classifies pages of a saved appeal report at print time | The Detailed tab uploads the report once. Photos / map / appellant evidence / Chapter 123 sections may not all exist on every subject, and we want a canonical print order regardless. We use pdfjs to *read* each page's text and bucket it, then re-emit with `pdf-lib` — this is intentional and handles legacy exports that pre-date the section headers. |
| PowerComp PDF parser keys off textual landmarks, not coordinates | BRT regenerates these PDFs from layout templates that drift slightly between releases. Keying off `Subject` / `Block Lot Qualifier Card` / `Sales Date` text is layout-tolerant; switching to coordinate-based extraction would break on the next BRT update. |
| PowerComp photo pages carry a "BRT Technologies PowerComp" footer | Attribution is required — they generated the photos, we're just bundling them into our deliverable. Don't strip the footer. |
| `AppealLogTab.CME_BRACKETS` and `SalesComparisonTab.CME_BRACKETS` are two separate arrays with different labels | Appeal Log uses short labels (`$200K-$299K`) so they fit the column; CME uses long labels (`$200,000-$299,999`) for the dropdown. They share identical `min`/`max`/order, and the AppealLog→CME handoff matches by `min` (with a literal-label fast path) so the two label vocabularies don't have to converge. |
| Sales-pool window subtracts one year from `end_date.year` for Lojik tenants (`org_type = 'assessor'`) | For Lojik jobs, `end_date` is the *job* end (one year past the assessment year). Without the `-1`, every sales-window-based filter (CSP, sales pool, coordinate cleanup queue) shifts forward by 12 months and silently wrong-buckets a year of sales. |
| Step 5 chip filters in the Geocoder narrow only the manual cleanup list — not the bulk CSV emitters | Bulk Census runs are intentionally always full-job. Chip filters are scoped to the human cleanup queue so a manager can prioritize CSP-class-2 sales without accidentally emitting a partial Census CSV that *looks* like a complete town. |
| The user-facing `CoordinatesSubTab` reads `properties` from its parent and **does not** refetch | The Data Quality parent already loads everything needed. A second fetch would race with manual saves and confuse the patch-overlay model used to move rows between Pending/Review/Fixed buckets without a reload. |
| `appeal_photos` is unique on `(job_id, property_composite_key)` — no `parcel_role` column | Per user decision, one parcel = one front photo regardless of which appeal is using it as Subject vs Comp. Re-picking replaces. Don't add `parcel_role`; it would create duplicate uploads of the same image and complicate the AppealLog batch-print classifier. |
| Folder-picker code paths still exist even though they don't work in the iframe | We can't run `showDirectoryPicker` from inside the editor preview, but the code must still work on real deploys (Netlify, staging URL). The panel surfaces an `IFRAME_BLOCKED` warning + "Open in New Tab" affordance, then the user pushes to test. |
| `parsePhotoName` skips `.BAK` files entirely (not even counted as `unmatched`) | PowerCama "soft-deletes" photos by appending `.BAK` to the original filename. They're tombstones, not photos. Counting them inflates the `unmatched` total and makes the parser look broken. |
| `parsePhotoName` accepts `T<14 digits>` in the photo-number slot | PowerCama embeds a `TYYYYMMDDHHMMSS` capture timestamp instead of (or in addition to) a simple sequence number. Without this, Glen Gardner (CCDD 1012) returned `0 parcels with photos` even with 722 photo files on disk. The 14-digit timestamp is parsed into `captureTs + captureSeq` and combined into a single sortable `photoNum` so "highest = most recent" still works. |
| `JobPhotoSourceContext` walks the disk once per session; the strip reads from the same map | The disk walk is the expensive operation (a `for await` over thousands of file entries). The Panel and the Strip MUST share the index — re-walking from each consumer would multiply the cost by N consumers and create drift if the user re-indexes mid-session. |
| `AppealLogTab.buildPrintablePdfForAppeal` prefers the `appeal_photos` page over the `powercomp-photos` packet | The two are mutually exclusive in canonical order. The new direct-from-folder page is the source of truth. The PowerComp packet stays as a fallback so legacy appeals (pre-`appeal_photos`) still render correctly. |

### Lessons Learned the Hard Way

1. **The EFA conversion chain** — Microsystems stores effective age as years-of-age in their source file. The processor converts it to a year (`yearPrior - age`) for storage. `MarketDataTab` converts it back to age for display. The DEPR formula uses age directly for Microsystems and `yearPrior - year` for BRT. Touching any part of this chain without understanding the full flow will produce incorrect valuations across the entire job.

2. **Don't "fix" the data pipeline processors** — `brt-processor.js` and `microsystems-processor.js` map vendor-specific field names to our normalized schema. The field mappings look arbitrary but match exact vendor export formats that municipalities provide. Renaming or reordering breaks real uploads.

3. **Large components are load-bearing** — `LandValuationTab.jsx` (13,191 lines) handles bracket analysis, vacant sales, allocation studies, cascade rates, eco-obs adjustments, and per-block worksheets. These features share internal state. Previous attempts to split it created race conditions and stale-state bugs.

4. **CME adjustment grid is bracket-aware** — The `job_adjustment_grid` has `bracket_0` through `bracket_9` columns. These map to price brackets defined in `job_cme_bracket_mappings`. The mapping between VCS codes, type-use codes, and brackets is municipality-specific. Don't assume uniform bracket definitions.

5. **Multi-tenant scoping is not optional** — Every query that touches jobs, employees, or properties must respect `organization_id`. The `internal` org can see everything, `assessor` orgs can only see their own data. The `job_access_grants` table allows controlled cross-job access for specific employees — this is not a bug.

6. **Appeal log import formats vary** — Each county board has its own export format. The import logic in `AppealLogTab` handles XLS, CSV, PDF, and manual entry. The field mapping is deliberately flexible because no two counties produce the same export.

7. **Don't add loading states or spinners** to working flows — If a component doesn't show a loading spinner, it's probably because the data loads fast enough that a spinner causes more visual disruption than a brief blank frame.

8. **`comparison_reports` are generated, not user-created** — They're produced automatically when a new source file is uploaded over an existing one. Don't expose CRUD for them.

9. **The geocoder is the *only* source of `property_latitude` / `property_longitude`** — Don't write coords from anywhere else. The four-value contract (`property_latitude`, `property_longitude`, `geocode_source`, `geocode_match_quality`) must be written together so downstream filters (CME distance filter, AppealMap, GeocodeStatusChip) can trust the source provenance. Mother-lot inheritance and manual entry already follow this contract — match it.

10. **Distance filter must short-circuit when subject has no coords** — Don't silently include or exclude comps when the subject is un-geocoded. Disable the filter input and explain why, so the user understands they need to geocode the subject first.

11. **Don't change BRT's PowerComp CSV format without testing it in BRT** — BRT silently rejects rows that don't match its expected column layout. The `="..."` formula-style wrappers were rejected in an earlier rev; we now write raw cell values. If you change the export shape, validate by re-importing the CSV into PowerComp before shipping.

12. **PowerComp photo packets are immutable post-import** — We store sliced sub-PDFs in the `powercomp-photos` bucket. If PowerComp re-issues a different photo set for the same property, re-import; don't try to merge or diff.

13. **AppealLog → CME bracket label parity** — `AppealLogTab.jsx` defines its own `CME_BRACKETS` array with **abbreviated** labels (`Under $100K`, `$200K-$299K`, `$1M-$1.49M`, `$2M+`) so the bracket column fits the table. `SalesComparisonTab.jsx` defines its own `CME_BRACKETS` with **full** labels (`up to $99,999`, `$200,000-$299,999`, `Over $2,000,000`). When Appeal Log sends selected subjects to CME via the navigation payload, the `bracket` field carries the abbreviated label. The two arrays share identical `min` values and identical order, so `SalesComparisonTab` matches `initialBracket` first by literal label compare and then falls back to a `parseAppealLogBracketMin` helper that turns the abbreviated label into a number and matches by `min`. Keep both arrays in sync — if you add a price tier to one, add it to the other and preserve the index/min mapping. Don't try to "unify" the labels by editing one side; the abbreviated labels exist for column-width reasons in Appeal Log.

14. **The chip-filter sales window must use `sales_date`, and the loader must select it** — The admin Geocoder's `fetchAllJobProperties` originally didn't select `sales_date`, so the Step 5 sales-pool chip silently matched zero rows on every job. Same trap will apply to any new filter that depends on a column not already in the loader's `select` list. When adding a chip filter that reads a property field, audit the loader query first — the SubTab loader is the parent component (DataQualityTab parent), the admin Geocoder loader is `fetchAllJobProperties` near the top of `GeocodingTool.jsx`.

15. **Sales-pool window math is shared and Lojik-aware** — `SalesComparisonTab.getCSPDateRange`, `AppellantEvidencePanel.sampleRange`, `DetailedAppraisalGrid` (inline in the comps prep), the admin Geocoder's `csvSalesWindow`, and `CoordinatesSubTab.salesWindow` all anchor on `jobs.end_date` and all subtract one from the year when `organizations.org_type === 'assessor'` (Lojik). Don't fork this convention. If the window definition needs to change, change all five usages together — and confirm with the user, because that math is the basis for sales review, sales pool inclusion, comp date ranges, and the coordinate cleanup queue.

## 13. Masked Sales (BRT-only)

BRT ships up to ~4 prior sales per parcel in `property_records.prev_sales`. A "masked" sale is a good older sale that got overwritten by a later **junk dollar-sale** (e.g. a $1 deed-of-correction), so it disappears from Sales Review (keys off the current sale's normalized value) and the Sales Pool (shows the most recent sampling).

### An unmask is a promotion, not an overlay

**This is the thing to understand before touching any of it.** Unmasking writes
the recovered prior into `property_records.sales_date/price/nu/book/page` and
sets `sales_override = true` — the *same* operation as
`DetailedAppraisalGrid`'s swap-hidden-sale and the updater's "Keep Old"
(`FileUploadButton.jsx:1717`). Once promoted it is simply the parcel's sale, so
normalization, the sales-period gate, Land Valuation and CME all consume it
without knowing unmasking exists. **Do not re-add render-time substitution.**
An earlier revision injected the sale at display time in Sales Review and the
Sales Pool; that was replaced precisely because every downstream consumer had to
learn about it individually, and most never did.

`sales_override_meta` carries `promoted_from: 'masked_scan'`, which is what
distinguishes our promotion from a Detailed-grid swap — reversal only touches
our own. `original_sale` holds the displaced junk deed. Re-unmasking an
already-promoted parcel deliberately keeps the *original* `original_sale` rather
than overwriting it with the last promoted prior, or the real file sale would be
lost on the second pass.

Pieces:
- `src/lib/unmaskedSales.js` — detection (`detectMaskedCandidates`, gates on **current sale price ≤ $1,000**; NU codes are intentionally NOT used because BRT withholds them), HPI time-normalization, promotion + reversal in `saveUnmaskedSales`, and `recheckMaskedAfterUpload` (post-upload classifier). `property_market_analysis.unmasked_sale` still exists but is now only a **marker + audit record** (source, multiplier, who/when) — it is not a data source for any surface.
- `saveUnmaskedSales` also writes `values_norm_time` at save time, so **no normalization re-run is needed**. This is safe because the unmask HPI math (`loadHpiMultiplier`) is identical to `targetNormalization.getHPIMultiplier` — same table, same year clamping, same `Math.round(price × multiplier)`. It must be passed the **job's** `normalization_config.normalizeToYear` (threaded from both parents); the `MASKED_DEFAULTS.normalizeToYear` constant is a fallback only. `values_norm_size` is deliberately NOT written — size normalization is a separate PreValuation pass.
- `ScanMaskedSalesModal.jsx` — fixed-size modal (uses `.csv-export-modal-box` CSS, NOT arbitrary Tailwind `max-h-[..]` which the v2 CDN ignores). Per-row **Unmask / Skip** decisions, progress bar, "Hide reviewed" filter. Both decisions persist in the DB: unmasks as promotions, skips in `property_market_analysis.masked_review_skipped`. Skips were briefly kept in `localStorage` — they are parcel-level team truth and belong in the DB, so a manager doesn't redo a colleague's BRT verification.
- Dates render through `parseDateLocal`. `new Date('2020-09-11')` is UTC midnight and displays as the 10th anywhere behind UTC; the whole modal was a day early until this was fixed.
- Surfaced in **Sales Review** (wide window, `fromYear: 2012`) and **Sales Pool** (tight, user-selected `compFilters.salesDateStart/End`). Both show one row per parcel carrying the promoted sale; the junk deed is never displayed. `_isUnmasked` (amber badge) derives from the override marker.
- Post-upload re-check lives in `FileUploadButton.jsx` right after `computeTargetNormalization`. **The supersede rule now lives in the DB trigger `respect_sales_override`, not in JS** — it drops the override when the incoming sale is newer, over $100, and carries a usable NU code, otherwise it restores the promoted sale field by field. `recheckMaskedAfterUpload` no longer decides; it reads whether the override survived and syncs the marker to match. Don't reimplement that rule in application code.
- `patchPropertiesWithMarketAnalysis` re-reads the sale fields from `property_records` as well as the market-analysis columns. Without that, a promotion lands in the DB but the stale $1 stays in memory and Sales Review's `sales_price <= 100` filter makes the parcel vanish.

### Patterns here that look wrong but are correct

| Pattern | Why |
|---------|-----|
| Unmasked sales get a `values_norm_time` but no CSP/PSP/HSP period code | Period windows only reach back ~3 years. An unmasked sale is by definition old — a recent sale wouldn't have years of junk deeds stacked on it. They feed Land Valuation and the `Avg Price (t)` columns; they were never meant to drive effective age. |
| `unmasked_sale` is kept even though nothing reads it for data | It is the audit trail and the scan's `alreadyUnmasked` marker. Dropping it loses provenance and the ability to review a past decision. |
| A promoted parcel still appears in the scan list | `detectMaskedCandidates` keeps it via `alreadyUnmasked` so the decision can be reversed. Its `current` now shows the promoted sale, which is correct post-promotion. |
| `prev_sales` can contain a sale BRT's Mod IV panel doesn't show | `extractPrevSales` reads `PREV_SALE{1..5}DATE/AMT` verbatim from the export. Confirmed BRT-side bug (Barnegat Light 38/14 carries a 2016-07-29 $535,000 in slot 1 that the Mod IV Sales History omits). Don't "fix" the parser — verify against the file. |

---

## 14. App Shell, Navigation & Permissions (`App.js`)

`App.js` is the router, auth guard, and tenant resolver. Everything in § 2's
`components/` list is mounted from here; `/job/:id` mounts `JobContainer`, which
**replaces** the main nav rather than nesting inside it.

### 14.1 Nav Tabs

**Internal / PPA shell** (`!isAssessorUser`), in render order:

| Tab | Route | Component | Gate |
|-----|-------|-----------|------|
| Employees | `/employees` | `EmployeeManagement` | — |
| Jobs | `/admin-jobs` | `AdminJobManagement` | — |
| Appeals | `/appeals` | `AppealsSummary` | — |
| Billing | `/billing` | `BillingManagement` | `isAdmin && tenantConfig.modules.billing` |
| Payroll | `/payroll` | `PayrollManagement` | `isAdmin && tenantConfig.modules.payroll` |
| Users | `/users` | `UserManagement` | `canManageUsers` |
| Organizations | `/organizations` | `OrganizationManagement` | `canManageUsers` |
| Revenue | `/revenue` | `RevenueManagement` | `canManageUsers` |
| Geocoder | `/geocoding-tool` | `GeocodingTool` | `canManageUsers` |

**Assessor shell:**

| Tab | Route | Component | Gate |
|-----|-------|-----------|------|
| Dashboard | `/assessor-dashboard` | `AssessorDashboard` | `isAssessorUser` |
| Job Management | `/admin-jobs` | `AdminJobManagement` | `viewingAs && canManageUsers` |

### 14.2 How Permissions Are Actually Derived

This does not match what you'd guess from the schema — read carefully before
adding a gate.

- **`user.role` comes from `employees.role`, not `profiles.role`.** The session
  user is looked up in `employees` by `auth_user_id` *or* `email`, and defaults
  to `inspector` when absent. `profiles.role` exists in the schema (§ 3) but is
  not what the shell reads.
- **`isAdmin`** = role is `admin` or `owner`. Gates Billing and Payroll only.
- **`canManageUsers` is a hard-coded primary-owner UUID compare**
  (`user?.id === PRIMARY_OWNER_ID`), *not* a role check. Users, Organizations,
  Revenue, and the Geocoder are therefore single-person tabs. Don't "fix" this
  into a role check without asking — it is the current access model for the
  destructive admin surfaces.
- **Assessor detection is organization-ID based**, not `org_type` based:
  `isRealAssessorUser = userOrgId && userOrgId !== PPA_ORG_ID`, where PPA is the
  hard-coded org `00000000-0000-0000-0000-000000000001`.
- **`tenantConfig`** (`src/lib/tenantConfig.js`) maps "no org, or the PPA org" to
  `internal`, anything else to `assessor`, and exposes `tenantConfig.modules`.
  `organizations.tab_config` and `organizations.org_type` are **not read by
  `App.js`** — `org_type` is used elsewhere (the Lojik sales-window adjustment,
  § 9.5), and `tab_config` is currently unused by the shell.

### 14.3 Tenant Behavior

- PPA users see PPA jobs only; the primary owner sees all jobs.
- Real assessor users are redirected to `/assessor-dashboard` and their job list
  is filtered by `employeeData.organization_id`.
- `viewingAs` (impersonation) narrows to the impersonated employee's org.
- **`single_job_mode` / `default_job_id` are not used by `App.js`.** They are
  live columns on `organizations` (§ 3), but `AssessorDashboard` deliberately
  lands single-job orgs on the dashboard rather than opening straight into the
  job. Treat the § 3 description of those columns as schema-only.

### 14.4 Help Modal

The header Help button (`title="How-to guides"`) sets `showHelp` and opens an
**inline modal defined in `App.js`**. Content is the inline `HELP_TABS` array —
four tabs of prose plus step lists and screenshot paths served from `public/`.
It is not a separate component and not a markdown or JSON file, so editing help
copy means editing `App.js`.

---

## 15. Admin Job Management (`AdminJobManagement.jsx`)

The main operational screen: 3,333 lines covering the job list, the job
lifecycle, and the pre-contract pipeline.

### 15.1 PPA Jobs / LOJIK Clients Toggle

**Client-side filter only — it does not change the Supabase query.**

```js
const scopedJobs = jobScope === 'ppa'
  ? jobs.filter(isPpaJob)
  : jobs.filter(j => !isPpaJob(j));
```

`isPpaJob` keys off `organization_id`, and a **null `organization_id` counts as
PPA**. Flipping the toggle re-scopes the active/planning/archived arrays and
resets the view to Active Jobs.

### 15.2 Tabs

| Tab | What it does | Backing table |
|-----|--------------|---------------|
| Active Jobs | Job cards + live metrics | `jobs` (passed down from `App`) |
| Planning Jobs | Pre-contract pipeline: create / edit / convert / delete | `planning_jobs` |
| Archived Jobs | Jobs in appeal-defense phase (§ 15.5). Actions: Update File, Go to Job, Restore to Active | `jobs` filtered by `status` / `archived_at` |
| County HPI | Import / upsert / export FHFA index by county+year | `county_hpi_data` |
| Manager Assignments | Management-role workload view | `employees` + `job_assignments` (via `job.assignedManagers`) |

### 15.3 Job-Card Actions

| Action | Data-layer effect |
|--------|-------------------|
| Assign Properties | Writes `job_responsibilities` and flips `property_records.is_assigned_property`; then updates `jobs.has_property_assignments` and `jobs.assigned_has_commercial` |
| Update File | Opens `FileUploadButton` → the § 4 processor/updater pipeline |
| Go to Job | `onJobSelect(job)`; `App` handles navigation and workspace load |
| Edit | Updates the `jobs` row, then **deletes and re-inserts** all `job_assignments` for the job |
| Archive | Checklist validation, then a status transition on the same row: `status: 'archived'`, `archived_at`, `archived_by`. Reversible via Restore to Active, which clears both fields |
| Delete | **Hard delete.** Explicit child cleanup in order: `comparison_reports`, `job_assignments`, `job_responsibilities`, `property_records`, `source_file_versions`, then `jobs` |

**Archive is a lifecycle stage, not cold storage** — see § 15.5. It is
deliberately a status flip rather than a snapshot, and `parent_job_id` is never
written. Reassessment archive validation deliberately excludes the checklist
`analysis` and `completion` items.

Delete's child cleanup logs and swallows most child-delete errors rather than
throwing, and there is no verified DB-level cascade beyond the listed tables. A
delete that partially fails will leave orphans quietly — worth knowing before
you trust it on a large job.

### 15.4 Where the Card Metrics Come From

Every metric prefers a `jobMetrics[job.id]` entry when the parent supplied one,
and falls back to `jobs.workflow_stats` (jsonb):

| Metric | Primary | Fallback |
|--------|---------|----------|
| Completion % / inspected | `jobMetrics` | `workflow_stats.validInspections / .totalRecords` |
| Entry rate / refusal rate | `jobMetrics` | `workflow_stats.jobEntryRate` / `.jobRefusalRate` |
| Commercial / pricing complete | `jobMetrics` | `workflow_stats.commercialCompletePercent` / `.pricingCompletePercent` |
| Billing | `jobs.percent_billed` | — (no billing RPC) |
| Total properties | `workflow_stats.totalRecords` | `jobs.total_properties` |
| Residential / commercial | `jobs.totalresidential` / `jobs.totalcommercial` | — |
| Assigned-scope total | per-job `property_records` exact count, on assignment refresh | — |

> **Known outstanding perf issue.** § 3's "never count in a loop" rule was fixed
> for Revenue and the Geocoder via grouped RPCs. It was **not** fixed here:
> `App.loadJobFreshness()` still issues per-job `property_records` count queries
> across the job list, including the client summaries. This screen uses no
> grouped metric RPC. If job-list load time becomes a complaint, this is the
> cause, and the fix is the same shape as `geocode_coverage_by_job()`.

### 15.5 Job Lifecycle: Revaluation Year, then Appeal-Defense Years

**Read this before changing anything about archiving.** A reval contract is not
one year of work. PPA delivers the revaluation in year one and is then
contractually obligated to *defend* those values for the following two to three
years. "Archived" is the name of that defense phase.

Using Califon as the worked example:

| When | What happens | State |
|------|--------------|-------|
| Now → Feb 2027 | Revaluation production: inspections, market analysis, valuation. Due Feb 2027. | Active |
| ~Mar 2027 | Work is delivered. Job is archived — off the active list, into the archived list. | Archived |
| May 1 2027 | NJ appeal deadline; appeals come in against the new values. | Archived |
| 2027 | Go into the archived job, **update the source file** to pull in recent sales, then use the Appeal Log and CME to defend the assessments. Archive that year's CME result sets. | Archived |
| 2028 | Same cycle again on the same job — new appeal year, new sales, new result sets. | Archived |

Consequences that constrain the code:

- **An archived job is fully live and mutable.** It receives source-file updates
  and code-file updates, its `property_records` change, and new CME evaluations
  and appeal-log entries are written against it for years after delivery.
- **This is exactly why archive is a status flip and not a snapshot.** A frozen
  copy would be useless here — the defense work *requires* fresh sales data on
  the same job. Don't "fix" archive by adding snapshotting, and don't treat
  archived jobs as read-only anywhere in the app.
- **Per-year separation lives below the job, not on it.** The appeal year is
  carried by `appeal_log.appeal_year`, and each year's CME batches are separated
  by `job_cme_result_sets.archive_year` / `archive_category` via
  ManageResultSetsTab (§ 16.3). That's the mechanism for "archive those logs and
  do it again next year" — one job, many appeal years stacked inside it.
- **Restore to Active is a genuine un-archive**, clearing `archived_at` /
  `archived_by`. Used when a town goes back into production (e.g. the next
  reassessment), not as part of the defense cycle.
- `goToArchivedJob` checks `job_access_grants` by `ccdd` before opening the
  workspace, which is how an assessor-tenant employee reaches a defense-phase
  job they don't otherwise own.

### 15.5b Tailwind Palette Constraint (bites here, applies everywhere)

Tailwind is loaded as a **prebuilt CDN stylesheet** — `App.css:6` imports
`tailwindcss@2.2.19/dist/tailwind.min.css`. There is no `tailwind.config.js` and
no build step, so **only Tailwind 2's default palette exists**:
`gray, red, yellow, green, blue, indigo, purple, pink`.

`amber`, `orange`, `slate`, `emerald`, `teal`, `sky`, `violet`, `rose`, `lime`
and the rest of the v3 palette **do not exist**. Neither does v3's directional
border-color syntax (`border-l-amber-600`) — in v2 you set width and color
separately: `border-l-4 border-purple-400`.

A class that doesn't exist doesn't error. It emits nothing, so the element
renders with no background — a button that is present, clickable, and
effectively invisible. That is exactly how the archived-card **Update File**
button first shipped (`bg-amber-600`), and it's the same failure mode as the
v2 CDN ignoring arbitrary values like `max-h-[80vh]` (§ 13).

> **Pre-existing debt:** roughly **225 lines across 26 components** still
> reference `amber-*` or `orange-*` and are silently rendering unstyled today —
> `SalesComparisonTab` (46), `EmployeeManagement` (26), `DetailedAppraisalGrid`
> (18), `PreValuationTab` (16), `AppealLogTab` (13) and more. This has not been
> swept. When you touch a component, verify any amber/orange class against the
> CDN stylesheet rather than assuming it works.

**Before shipping a new colored element, confirm the class exists in
`tailwind@2.2.19/dist/tailwind.min.css`.** Don't trust muscle memory from v3.

### 15.5c `job.vendor` vs `job.vendor_type`

The `jobs` table column is **`vendor_type`**. There is no `vendor` column.

`App.js:600` nonetheless maps `vendor: job.vendor || ''`, which reads a field
that doesn't exist and therefore sets **every** job's `vendor` to `''`. Any
consumer reading `job.vendor` silently gets an empty string:

- `AdminJobManagement.jsx:2666-2675` (active card badge) reads `job.vendor_type`
  with a `|| 'BRT'` fallback. **Correct.**
- `AdminJobManagement.jsx:2657` (active card border tint) reads `job.vendor`, so
  the `Microsystems` branch never fires and every card takes the else branch.
  Currently invisible anyway because that branch uses `orange-300` (§ 15.5b).
- The archived card badge read `job.vendor` and rendered an empty pill. Now
  fixed to match the active card's `vendor_type` pattern.

Fixing `App.js:600` to fall back to `vendor_type` would correct all consumers at
the source, but it changes active-card border tinting too, so it hasn't been
done unilaterally. **Read `vendor_type` in new code.**

### 15.6 Defense-Year File Update on an Archived Job

Archived cards carry their own **Update File** button (`bg-purple-600`, matching
the card's `border-purple-400` accent — blue and green are already taken by Go to
Job and Restore to Active; see § 15.5b for why it isn't amber), left of Go to Job
so the defense-year sales refresh doesn't require a restore / upload /
re-archive round trip. It opens the same job-agnostic upload modal as the active
cards (`selectedJobForUpload` → `FileUploadButton`).

Two things make this safe, and both matter:

1. **`goToArchivedJob` re-reads the `jobs` row before calling `onJobSelect`.**
   It used to pass the card's copy straight from the list, which is a snapshot
   taken when the list loaded. After a file update that copy is stale, and the
   workspace would open on old data unless the user manually reloaded. The fresh
   read (falling back to the list copy if it fails) removes that trap. The
   pre-existing `job_access_grants` redirect still runs first and is unchanged.
2. **The upload modal shows an archived-job warning** with the job's property
   count and a "keep this tab open, 20–30 minutes on large jobs" note. Berkeley
   is the reference case. Processing time scales with parcel count, and the tab
   must stay open for the whole run.

The existing `onFileProcessed` / `onDataRefresh` handlers already call
`onRefresh()`, and `propsArchivedJobs` syncs into `archivedJobs` state, so the
archived list picks up the new version and upload timestamp automatically.

---

## 16. Modules Added After the Initial Guide

Everything below post-dates the original guide's component map.

### 16.1 Edmunds Audit (`EdmundsSyncTab.jsx`)

Job module `edmunds-sync`, mounted by `JobContainer` under the tab label
**Edmunds Audit**. Edmunds is the municipality's tax-collector system; this
reconciles their parcel list against ours.

**It is not a sync and touches no database.** No Supabase import, no API, no
credentials. Purely local: upload an Edmunds `.xlsx` / `.xls` / `.csv`, `XLSX`
parses sheet 1, flexible column matching pulls block, lot, qualifier, owner,
address, city/state/ZIP, class, and optional sale fields, the rows are compared
against the primary-card properties already in the `properties` prop, and
`XLSX.writeFile` downloads a workbook with **Discrepancies**, **Phantom
Properties**, and **Summary** sheets. Don't rename it into a "sync" or wire it
to a table without being asked; the deliverable is the workbook.

Vendor and matching quirks that are intentional:

- Primary card is `M` for Microsystems, `1` for BRT.
- Subdivided lots and additional-card records are bucketed separately from
  genuinely orphaned ("phantom") records.
- Owner names match at a **50%** fuzzy threshold; other text fields at 90%.
  Owner strings differ wildly between systems, so the loose threshold is
  deliberate.
- Numeric-street variants (`4th` / `fourth` / `04`) are treated as fuzzy matches.
- Edmunds sale fields are informational only — the export appends *our* Last
  Sale columns because Edmunds can't supply them.

### 16.2 Adjustment Analysis (`AdjustmentAnalysisTab.jsx` + `lib/adjustmentAnalysis.js` + `lib/adjustmentAnalysisPdf.js`)

Reached at **Final Valuation → Adjustments → Adjustment Analysis** (rendered by
`AdjustmentsTab` when `activeSubTab === 'study'`).

**It back-tests the existing adjustment grid; it does not propose adjustments.**
It reads `job_adjustment_grid` rows (via the parent) and **writes nothing**. It
does not touch `job_cme_bracket_mappings` — bracket mapping stays in
`AdjustmentsTab`. It runs *alongside* the CME grid, as a defensibility check you
can hand to a tax board.

Method (`adjustmentAnalysis.js`, pure — no network, no persistence):

1. Filter sales by class, date window, sale code, price, condo-child status, and
   vetted vs all-allowable mode.
2. Dependent value is `values_norm_time` in **vetted** mode and raw `sales_price`
   in **all-allowable** mode. Bracket assignment always uses raw `sales_price`
   regardless of mode.
3. Per bracket, compute median attribute baselines and a median baseline price.
4. Predict: `baselinePrice + Σ(gridValue × (saleQty − baselineQty))`.
5. A **hit** is absolute error ≤ 10% of the actual dependent value.
6. Verdicts: fewer than 10 sales = "Can't verify", 10–24 = limited, 25+ =
   verified; hit-rate then bands green / yellow / red.
7. Attribute diagnostics split sales above/below median deviation and compare
   mean signed errors. **Diagnostic only** — not a recommended adjustment.

`adjustmentAnalysisPdf.js` renders the branded LOJIK US-Letter report
(`LOJIK_Adjustment_Analysis_<job>_<YYYYMMDD>.pdf`) via a dynamic `jspdf` +
`jspdf-autotable` import, pulling `/lojik-logo.PNG` from `public/`, not storage.

### 16.3 Manage Result Sets (`ManageResultSetsTab.jsx`)

**Sales Comparison → Manage Result Sets.** Sole table: `job_cme_result_sets`.
Rename, relabel, archive (`archived_at`, `archived_by`, `archive_category`,
`archive_year`), unarchive (clears those), delete.

Archived sets stay visible here but drop out of the Evaluate picker. **Delete is
permanent and performs no cleanup of linked `job_cme_evaluations`** — worth
knowing before you offer it in bulk.

`archive_year` + `archive_category` are what separate one appeal year's CME work
from the next on the same job (§ 15.5). A job in its second or third defense year
accumulates result sets across years; archiving last year's batch under its year
is how the Evaluate picker stays clean without losing the prior year's defense
record. Relabel exists to re-file a batch under a different year/category.

### 16.4 Class Effective Age Report (`ClassEffectiveAgeReport.jsx`)

Rendered inline by `MarketDataTab` beneath its metrics — no separate nav click.
Builds Class 2, Multi-Family, and Condo grids grouped by VCS / year-built band /
design, showing building class alongside average recommended and actual EFA.

Writes:

- `final_valuation_data` — upserts `job_id`, `property_composite_key`,
  `recommended_efa`, `recommended_efa_calculated_at`, `updated_at`.
- `jobs.class_efa_report_config` — the report's saved configuration.

It intentionally **reads stored `recommended_efa` and does not recalculate on
open**; recalculation happens only on "Save Effective Age Results". Class 10 is
excluded by default and empty year-built bands are hidden by default.

### 16.5 Manual Sales Modal (`ManualSalesModal.jsx`) — Microsystems only

**Sales Comparison → Sales Pool → Add Manual Sale.** Lets a user type a
historical sale onto an existing parcel when the Microsystems file doesn't carry
it.

Writes `property_records` directly, matched on `job_id` + block + lot +
qualifier: `sales_date`, `sales_price`, `sales_nu`, `sales_book`, `sales_page`,
`sales_override = true`. There is **no manual-sales table**.

**This shares the `sales_override` flag with masked-sale promotion (§ 13) but is
a different workflow.** It does *not* write `sales_override_meta` and does not
set `promoted_from: 'masked_scan'` — which is exactly how § 13's reversal logic
tells the two apart, since reversal only touches its own promotions. Don't
"unify" them, and don't start writing `sales_override_meta` here without
re-reading § 13's reversal path first. Only unique main-card properties that
already have a `sales_date` can be selected.

### 16.6 Data Quality Sub-Tabs (`DataQualityTab.jsx`)

Rendered by `MarketAnalysis` (`MarketLandAnalysis`) on the **Data Quality** tab.
Runs client-side MOD IV, CAMA, characteristics, room/special, VCS, lot-size, and
user-defined custom checks.

Sub-tabs in order: **Overview**, **Standard & Custom Check Results**, **Custom
Checks/Definitions**, **Ignored**, **Run History**, **Coordinates** (§ 9.7).

Reads/writes:

- Reads `checklist_item_status.status` for `item_id = 'data-quality-analysis'`,
  and `jobs.raw_file_parsed_at` / `source_file_uploaded_at` / `updated_at`.
- Reads `market_land_valuation.quality_check_results`.
- Writes `market_land_valuation`: `quality_check_last_run`,
  `quality_issues_count`, `quality_score`, `critical_count`, `warning_count`,
  `info_count`, `custom_checks`, `quality_check_results`, `ignored_issues`.
- Checklist completion goes through `checklistService.updateItemStatus`.

Confirmed: it passes its already-loaded `properties` array straight to
`<CoordinatesSubTab properties={properties} jobData={jobData} />` with **no
refetch** — as § 9.7 requires. "Ignored" issues stay in `rawResults`; ignoring is
a display/count filter, not a deletion. Lot-size checks skip non-primary cards
and read different sources per vendor.

### 16.7 VCS Analyzer (`VcsAnalyzerSubTab.jsx`)

**Pre-Valuation → VCS Analyzer.** A live consolidation guide for Class 2
residential and commercial 4A–4C VCS groups. Scores each group on parcel count,
street dominance, type mixing, and normalized-size outliers, then suggests
**Merge / No / Review**.

Reads and upserts `job_settings` with `setting_key = 'vcs_analysis'`. It writes
no property data. It reads `property_vcs` (i.e. `property_records.property_vcs`)
and **does not read or write `property_market_analysis.new_vcs`** — so it
analyzes the *source* VCS, not the reassigned one. `NOVC` and `FF01` are
deliberately excluded from the Class 2 pass. The saved values are commentary and
overrides only; nothing downstream is driven by them.

### 16.8 Type/Use Mapper (`TypeUseNormalizationSubTab.jsx`)

**Pre-Valuation → Type/Use Mapper.** Maps a job's raw `asset_type_use` codes to
vendor-standard codes, with a frequency preview. Writes
`jobs.type_use_normalization_map` (or `null` when cleared).

`JobContainer` applies the map **at property-fetch time**, preserving the source
value in `asset_type_use_raw` and exposing the mapped value as `asset_type_use`
downstream. This is configuration for the existing pipeline — it is unrelated to
the sale-normalization math in `targetNormalization.js`. Unmapped codes pass
through unchanged and may still be excluded by standard-code consumers, which is
intended. The save confirmation says a reload is required because the mapping is
applied at fetch.

### 16.9 Shared Libraries

| File | Role |
|------|------|
| `effectiveAge.js` | **Centralizes the EFA vendor conversion** (§ 5). `resolveActualEFA` converts the Microsystems stored `yearPrior − age` back to an age; recommended EFA returns an age for Microsystems and a calendar year for BRT. A stored `actual_efa` overrides the source-file value before conversion. Used by `ClassEffectiveAgeReport` and `MarketDataTab`. Note `MarketDataTab` still has an inline `getCurrentEFA()` that displays the raw stored value — that is a display path, not a duplicate conversion, and the DEPR formulas remain inline and vendor-specific. |
| `conditionRanking.js` | `buildConditionRanker` — shared condition-code normalization and Franklin NCOVR percentage ranking, driven by per-job config. Consumed by `adjustmentAnalysis.js`. Unknown conditions rank `0`; the ranker returns `null` only when a condition can't be resolved at all. Don't fork this into consumers. |
| `effectiveAttributes.js` | Derives non-persistent card markers on a property array: `_baseKey`, `_isMainCard`, `_cardCount`, `_additionalCardsCount`, `_effectiveSfla`, `_cardMode`. Returns a new array; never mutates. Dedupes sibling cards by `property_addl_card`, keeping the first. Default mode `combine`; consumers are expected to filter on `_isMainCard`. |
| `yearBuiltCategories.js` | New / Newer / Moderate / Older / Historic bands computed **relative to the job's assessment year**, not today. Moderate's upper bound is derived as the Newer lower bound minus 1 so there's no one-year gap. |
| `salesCodes.js` | Sales-code normalization + the default allowlist shared by CME and the Adjustment Study. `normalizeSalesCode('00')` returns `''`, and padded/unpadded equivalents are both present in the allowlist on purpose. |
| `method2SalesExport.js` | Exports the Land Valuation **Method 2 Sales – VCS** modal rows to `.xlsx` (one sheet per VCS). Display-layer export only; performs no valuation math. |

### 16.10 Additional Patterns That Look Wrong But Are Correct

| Pattern | Why It's Intentional |
|---------|---------------------|
| `canManageUsers` is a hard-coded UUID compare, not a role check | It is the current access model for the destructive admin surfaces (Users, Orgs, Revenue, Geocoder). Converting it to a role check silently widens access — ask first. |
| The shell reads `employees.role`, not `profiles.role` | `employees` is the operational staff record and is what the app is keyed to. `profiles` exists for auth identity. Don't "correct" the lookup to `profiles`. |
| PPA / LOJIK toggle filters client-side instead of re-querying | The job list is already fully loaded by `App`. A second scoped query would double the load and race with the freshness pass. |
| Job **Archive** is a status flip, not a snapshot | Archived jobs are still live and still get file updates — freezing a copy would defeat the whole appeal-defense phase (§ 15.5). `jobs.parent_job_id` exists but is unused; don't build snapshot logic on the assumption that it's half-implemented. |
| `EdmundsSyncTab` has no Supabase calls at all | The deliverable is a downloadable audit workbook, not persisted state. Adding a table would create a second source of truth for parcel identity. |
| Edmunds owner matching uses a 50% fuzzy threshold while everything else uses 90% | Owner-name strings diverge heavily between Edmunds and CAMA (trusts, estates, married-name changes). A 90% threshold produced mostly false discrepancies. |
| `AdjustmentAnalysisTab` back-tests the grid but never writes to it | It's a defensibility report for a tax board. Making it write recommended values back would turn a measurement into a feedback loop. |
| Adjustment analysis brackets on raw `sales_price` even in vetted mode, where the dependent value is `values_norm_time` | Brackets are a price tier the board recognizes, defined on actual sale price. Normalizing the bracket key too would move sales between tiers and make the report unreconcilable against the deed record. |
| `adjustmentAnalysis.js` keeps a vendor branch for `asset_effective_age` even though both branches currently compute `referenceYear − stored` | The branch documents the § 5 vendor difference and is the correct place to diverge again. Also: don't substitute `asset_year_built` for it. |
| Only one lot-size method is active; the largest-total method wins with a warning | Jobs sometimes carry partial data in several lot-size fields. Picking the fullest one and warning beats silently summing or nulling out. |
| Adjustment analysis surfaces "Pending", inactive lot-size methods, and zero-priced attributes instead of skipping them | A grid cell that was never filled in is a finding, not noise. Silently treating it as usable would inflate the hit rate. |
| `ManualSalesModal` sets `sales_override` but deliberately omits `sales_override_meta` | That absence is the signal § 13's reversal uses to leave manual entries alone. Writing meta here would make masked-sale reversal clobber hand-entered sales. |
| `ClassEffectiveAgeReport` shows stored EFA and only recalculates on explicit save | Recalculating on open would make the displayed numbers drift from what's in `final_valuation_data` without anyone choosing to change them. |
| `ManageResultSetsTab` delete doesn't clean up `job_cme_evaluations` | Current behavior, not a designed cascade. If you touch delete here, decide the cascade deliberately with the user rather than assuming it exists. |
| `VcsAnalyzerSubTab` reads `property_vcs` and ignores `new_vcs` | It advises on consolidating the *source* VCS groups. Reading `new_vcs` would feed its own prior recommendations back into the analysis. |
| Type/Use mapping is applied at fetch in `JobContainer`, not stored on the row | Keeps `asset_type_use_raw` authoritative and makes the mapping editable without a data migration. That's also why saving prompts for a reload. |
| `adjustmentAnalysisPdf` converts the PNG logo to JPEG on a canvas first | jsPDF leaks PNG transparency state into subsequent text rendering. The canvas round-trip is the workaround — don't simplify it back to a direct PNG `addImage`. |
| Data Quality "Ignored" issues stay in `rawResults` | Ignoring is a display and count filter, not a deletion, so the run history stays a faithful record of what the check actually found. |

### 16.11 Roster Compare (`RosterCompareTab.jsx` + `lib/rosterCompare.js`)

**Final Valuation → Market Data → Roster Compare** (sub-view toggle at the top of `MarketDataTab`). Audits a Final Roster against the job's current data so managers stop hand-merging rosters after class changes, new sales, or vendor-side gremlins.

- **Saved roster.** Every Build Final Roster (including a merged build) saves the roster's values as the job's *current roster*: gzipped JSON `{headers, rows}` at `roster-snapshots/<jobId>/current.json.gz` (private bucket, same authenticated policy as the other buckets) plus metadata in `job_settings` key `roster_snapshot` (`path`, `compressed`, `built_at`, `built_by`, `row_count`, `source_file_version`). Replaced on each build. Formula columns are stored as `null` — SheetJS writes formulas without cached results.
- **Upload mode.** Reads the manager's Excel-saved roster; formula cells carry Excel's cached results, so a hand-edited `ROUNDUP` New Value is honored. Only this mode runs the **assessment check**: roster `Proj Total` vs current `values_cama_total`, exact to the dollar.
- **Current side** comes from `MarketDataTab.buildRosterRows()` — the same row builder the export uses — so both sides have identical columns and card consolidation.
- **Vendor headers.** Columns that carry a vendor field verbatim are headed with that vendor's source-file header (`VENDOR_HEADER_LABELS` / `rosterHeaderLabel` in `rosterCompare.js` — e.g. BRT `REPLCOSTNEW`, `EFFAGE`, `TOTALLANDVALUE`; Micro `Cost New`, `Effective Age`, `Bldg Qual Class Code`). Only the written header row and the compare display use them; row keys, formulas, snapshots and compare logic stay on our internal names, and `canonicalizeRoster` maps vendor headers (and older internal headings) back on upload. Derived/our columns, Block/Lot, and Micro's duplicate `Land/Impr/Totl Value` keep our names.
- **Matching** is by Block/Lot/Qualifier using the text columns (keeps `1.10` ≠ `1.1`); falls back to the numeric Block/Lot columns, normalized on both sides, only if the manager deleted the text ones. Columns missing from the roster are skipped and listed, never flagged. All non-key, non-formula columns are compared, ownership included. `''` and `0` are equal; `"03"` equals `3`.
- **Categories:** Added / Removed parcels, Assessment Mismatch, Sales, Class, Effective Age, Ownership, Values, Characteristics. Chip counts are parcels per category. Sales diffs are skipped when either side's `Sales NU Code` is `UM` (unmasked sale). Headers are matched case-insensitively (managers re-case them).
- **Taxes** are Excel formulas (`Current Total × rate / 100`, `Proj Total × rate / 100`; rates are per $100). Rates come from Ratable Comparison's Tax Rate Calculator via `lib/taxRates.js`, re-read at build time so a merged build picks up rates entered after the original roster: current = `jobs.rate_calc_current_rate`; estimated = budget ÷ net projected ratables, computed (not stored) with logic mirroring `RatableComparisonTab.projectedRatableBase`, rounded to 3 decimals. **`job_tax_rates` is unused — nothing writes it.** Class 5 and 15 get 0 (MOD IV class for current, CAMA class for projected). Being formulas, they're in `FORMULA_COLUMNS` and not compared.
- **Current EFA** in the built roster is a formula mirroring `Actual EFA` (which is seeded from the file EFA / stored override). Managers edit Actual EFA; Current EFA + Test sit beside Year Built as the eff-year ≥ year-built check (BRT Test reads Current EFA; Micro uses Eff Year). File-EFA drift is caught via the `Actual EFA` compare (Effective Age category).
- **Last compare is persisted** (either mode): gzipped JSON at `roster-snapshots/<jobId>/last-compare.json.gz` + `job_settings` key `roster_compare_last`, overwritten by each compare and restored when the tab opens. Uploaded roster rows are trimmed to key + `MANAGER_COLUMNS` (all Build Merged Roster needs); `keyFn` is rebuilt from the saved headers.
- **Merged roster** = a normal build from current data with changed cells highlighted yellow; in upload mode it keeps the manager's `Actual EFA`, `Exterior`, `Interior`, `Special` (`MANAGER_COLUMNS`). Hand edits to formulas (e.g. `ROUNDUP`) are not carried — formulas regenerate.

### 16.12 Post-Upload Normalization Review on the Assessor Dashboard (Dec 2026)

**Symptom.** After a source-file update, LOJIK jobs got no new `values_norm_time` for kept sales. PPA jobs were fine. Waterford, Springfield, Runnemede and Middlesex had no `decided_in: 'comparison_modal'` entries in `market_land_valuation.time_normalized_sales` since late July / early August (Runnemede never), while every recent PPA upload had one within seconds. PR #308 added a confirm to the Phase 2 **Skip** button on the theory that users were skipping. That was not the cause.

**Ruled out.** RLS (LOJIK users' `employee_organizations` cover their jobs; `county_hpi_data` is readable by all authenticated users), HPI coverage (51 rows through 2025 for Camden / Burlington / Middlesex), and missing normalization config (all four have config and sales).

**Cause.** LOJIK users update files from `AssessorDashboard` (standalone `FileUploadButton`, added 2026-08-17 in `5789b164`). `FileUploadButton` queues the Phase 2 Normalization Review, then calls `onFileProcessed` (`FileUploadButton.jsx:2088`). The dashboard's handler ran `loadAssessorData()`, which set `loading = true`, and the early `if (loading) return <spinner/>` unmounted the whole dashboard, including the upload modal, so the queued review was destroyed before it rendered. No error, no Skip, no save. In View As mode the dashboard's `user` prop is a new object every App render, so the App-level jobs reload re-ran `loadAssessorData` and hit the same path.

**Fix.** `AssessorDashboard.loadAssessorData` only sets `loading` on first load (`hasLoadedOnceRef`). Later refreshes run in the background, so the upload modal and its review stay mounted. Don't reintroduce a full-page loading state on refresh in any component that hosts `FileUploadButton`.

**Verified 2026-12-23 on Riverton** (View As James Duda, dashboard Update File): the review stayed open and saved 6 seconds after upload. 6 decisions (5 keep / 1 reject) landed in `time_normalized_sales` as `comparison_modal` rows, and all 5 kept sales got `values_norm_time` in `property_market_analysis`.

**Interim / data remediation.** Kept sales from dashboard uploads since 2026-08-17 have missing or stale normalized values. Clients should re-run normalization from **Market Analysis → Pre-Valuation** before running valuations. The masked-sale re-check itself did run, but its "new masked sale(s)" warning was lost with the modal, so run **Scan Masked Sales** (at least in Sales Pool) too.
