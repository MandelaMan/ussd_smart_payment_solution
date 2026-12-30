const {
  listReportDefinitions,
  listPartnerReportDefinitions,
  isPartnerReport,
  getReportDefinition,
  resolveReportModules,
  runReport,
  getMonthlyPaymentChurnSummary,
  getInvoicesVsPaymentsSummary,
  PARTNER_CONTACT_COLUMN_KEYS,
  scrubPartnerColumnsParam,
  envDstvPartnerBaseAmount,
} = require("../services/reportStore");
const { getReportAnalytics } = require("../services/reportAnalyticsStore");
const { toExcel, toPdf, toCsv } = require("../utils/reportExport");
const { getKpiSnapshot, METRIC_DICTIONARY, getExpectedCollections } = require("../services/kpiEngine");
const { resolvePartnerAccessFromReq, runWithPartnerCustomerScope } = require("../rbac/partnerAccess");
const { hasReqPermission } = require("../middleware/permissions");
const {
  MODULE_REPORT_KEYS,
  isValidReportModule,
  moduleReportsViewKey,
  moduleReportsExportKey,
} = require("../rbac/moduleReports");

function reportViewOptions(req) {
  return { allowPricing: hasReqPermission(req, "customers.pricing") };
}

function partnerAccess(req) {
  return resolvePartnerAccessFromReq(req);
}

function hasGlobalReportView(req) {
  return hasReqPermission(req, "reports.view");
}

function hasGlobalReportExport(req) {
  return hasReqPermission(req, "reports.export");
}

function canViewModuleReports(req, moduleKey) {
  if (!moduleKey) return false;
  return hasGlobalReportView(req) || hasReqPermission(req, moduleReportsViewKey(moduleKey));
}

function canExportModuleReports(req, moduleKey) {
  if (!moduleKey) return false;
  return hasGlobalReportExport(req) || hasReqPermission(req, moduleReportsExportKey(moduleKey));
}

function canViewReportDef(req, def) {
  if (!def) return false;
  if (hasGlobalReportView(req)) return true;
  return resolveReportModules(def).some((m) => hasReqPermission(req, moduleReportsViewKey(m)));
}

function canExportReportDef(req, def) {
  if (!def) return false;
  if (hasGlobalReportExport(req)) return true;
  return resolveReportModules(def).some((m) => hasReqPermission(req, moduleReportsExportKey(m)));
}

function filterReportsForViewer(req, reports) {
  if (hasGlobalReportView(req)) return reports;
  return reports.filter((r) => canViewReportDef(req, r));
}

/** Personal / contact columns partners must not receive in report rows or pickers. */
const PARTNER_REPORT_PII_KEYS = PARTNER_CONTACT_COLUMN_KEYS;

function stripPartnerReportPii(report) {
  if (!report) return report;
  const scrubHeaders = (headers) =>
    (headers || []).filter((h) => !PARTNER_REPORT_PII_KEYS.has(String(h.key || "")));
  const scrubRows = (rows) =>
    (rows || []).map((row) => {
      const next = {};
      for (const [key, value] of Object.entries(row || {})) {
        if (!PARTNER_REPORT_PII_KEYS.has(key)) next[key] = value;
      }
      return next;
    });

  if (Array.isArray(report.sections) && report.sections.length) {
    return {
      ...report,
      columnOptions: Array.isArray(report.columnOptions)
        ? report.columnOptions.filter((c) => !PARTNER_REPORT_PII_KEYS.has(c.key))
        : report.columnOptions,
      sections: report.sections.map((section) => ({
        ...section,
        headers: scrubHeaders(section.headers),
        rows: scrubRows(section.rows),
      })),
    };
  }

  return {
    ...report,
    headers: scrubHeaders(report.headers),
    columnOptions: Array.isArray(report.columnOptions)
      ? report.columnOptions.filter((c) => !PARTNER_REPORT_PII_KEYS.has(c.key))
      : report.columnOptions,
    rows: scrubRows(report.rows),
  };
}

function parseReportParams(query = {}, access = {}, extra = {}) {
  const omitContact = Boolean(access.isPartner);
  const dstvPartnerAmount =
    access.isPartner && access.type === "dstv" ? envDstvPartnerBaseAmount() : null;
  return {
    from: query.from,
    to: query.to,
    month: query.month,
    periodMode: query.periodMode,
    year: query.year,
    monthFrom: query.monthFrom,
    monthTo: query.monthTo,
    buildingId: query.buildingId,
    productId: query.productId,
    agencyId: query.agencyId,
    customerStatus: query.customerStatus,
    paymentStatus: query.paymentStatus,
    customerScope: access.customerScope || "all",
    b2b: query.b2b,
    search: query.search,
    columns: omitContact ? scrubPartnerColumnsParam(query.columns) : query.columns,
    // DSTV partners get the flat partner rate column even without customers.pricing.
    allowPricing: extra.allowPricing !== false || dstvPartnerAmount != null,
    omitContact,
    dstvPartnerAmount,
  };
}

async function listReports(req, res, next) {
  try {
    const access = partnerAccess(req);
    const view = reportViewOptions(req);
    const moduleKey = typeof req.query.module === "string" ? req.query.module.trim() : "";
    if (moduleKey) {
      if (!isValidReportModule(moduleKey)) {
        return res.status(400).json({ error: "Unknown report module." });
      }
      if (!canViewModuleReports(req, moduleKey)) {
        return res.status(403).json({
          error: "Insufficient permissions",
          required: [moduleReportsViewKey(moduleKey), "reports.view"],
        });
      }
    }

    let reports = access.isPartner
      ? listPartnerReportDefinitions(access.type, view)
      : listReportDefinitions({ ...view, module: moduleKey || undefined });

    if (access.isPartner && moduleKey) {
      reports = reports.filter((r) => (r.modules || resolveReportModules(r)).includes(moduleKey));
    }

    if (!access.isPartner) {
      reports = filterReportsForViewer(req, reports);
    }

    const modules = MODULE_REPORT_KEYS.filter((m) => canViewModuleReports(req, m));

    return res.json({
      reports,
      modules,
      families: [
        "Executive",
        "Financial",
        "Billing",
        "Forecasting",
        "Customer",
        "Network",
        "Audit",
      ],
    });
  } catch (err) {
    return next(err);
  }
}

async function previewReport(req, res, next) {
  try {
    const { id } = req.params;
    const access = partnerAccess(req);
    if (access.isPartner && !isPartnerReport(id, access.type)) {
      return res.status(403).json({ error: "Report not available for your role." });
    }
    const def = getReportDefinition(id);
    if (!def) return res.status(404).json({ error: "Report not found." });
    if (!canViewReportDef(req, def)) {
      return res.status(403).json({
        error: "Insufficient permissions",
        required: ["reports.view", ...resolveReportModules(def).map(moduleReportsViewKey)],
      });
    }
    if (def.available === false) {
      return res.status(503).json({
        error: "This report is catalogued but not yet available.",
        report: def,
      });
    }

    let report = await runReport(
      id,
      parseReportParams(req.query, access, reportViewOptions(req))
    );
    if (!report) return res.status(404).json({ error: "Report not found." });
    if (access.isPartner) report = stripPartnerReportPii(report);

    const previewLimit = Math.min(Number(req.query.limit) || 100, 500);
    const sections = Array.isArray(report.sections) && report.sections.length
      ? report.sections.map((s) => ({
          title: s.title,
          headers: s.headers,
          rows: (s.rows || []).slice(0, previewLimit),
          totalRows: (s.rows || []).length,
        }))
      : [
          {
            title: null,
            headers: report.headers || [],
            rows: (report.rows || []).slice(0, previewLimit),
            totalRows: (report.rows || []).length,
          },
        ];

    return res.json({
      id,
      title: report.title || def.title,
      period: report.period || null,
      summary: report.summary || null,
      matrix: report.matrix || null,
      columnOptions: report.columnOptions || null,
      sections,
      truncated: sections.some((s) => s.totalRows > previewLimit),
    });
  } catch (err) {
    if (err.message) return res.status(400).json({ error: err.message });
    return next(err);
  }
}

async function downloadReport(req, res, next) {
  try {
    const { id } = req.params;
    const format = (req.query.format || "xlsx").toLowerCase();
    const access = partnerAccess(req);

    if (access.isPartner && !isPartnerReport(id, access.type)) {
      return res.status(403).json({ error: "Report not available for your role." });
    }

    const def = getReportDefinition(id);
    if (!def) {
      return res.status(404).json({ error: "Report not found." });
    }
    if (!canExportReportDef(req, def)) {
      return res.status(403).json({
        error: "Insufficient permissions",
        required: ["reports.export", ...resolveReportModules(def).map(moduleReportsExportKey)],
      });
    }
    if (def.available === false) {
      return res.status(503).json({ error: "This report is not yet available for download." });
    }

    if (!["xlsx", "pdf", "csv"].includes(format)) {
      return res.status(400).json({ error: "Format must be xlsx, pdf, or csv." });
    }

    let report = await runReport(
      id,
      parseReportParams(req.query, access, reportViewOptions(req))
    );

    if (!report) {
      return res.status(404).json({ error: "Report not found." });
    }
    if (access.isPartner) report = stripPartnerReportPii(report);

    const safeName = def.title.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const dateSuffix = report.period
      ? `-${report.period.from}-to-${report.period.to}`
      : "";
    const ext = format === "xlsx" ? "xlsx" : format === "pdf" ? "pdf" : "csv";
    const filename = `${safeName}${dateSuffix}.${ext}`;

    if (format === "xlsx") {
      const buffer = await toExcel(report);
      res.setHeader(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      );
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      return res.send(Buffer.from(buffer));
    }

    if (format === "csv") {
      const buffer = toCsv(report);
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      return res.send(buffer);
    }

    const buffer = await toPdf(report);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    return res.send(buffer);
  } catch (err) {
    return next(err);
  }
}

async function getAnalytics(req, res, next) {
  try {
    const data = await getReportAnalytics({
      from: req.query.from,
      to: req.query.to,
    });
    return res.json(data);
  } catch (err) {
    return next(err);
  }
}

async function getKpis(req, res, next) {
  try {
    const [kpis, expected] = await Promise.all([
      getKpiSnapshot(
        {
          buildingId: req.query.buildingId,
          productId: req.query.productId,
          agencyId: req.query.agencyId,
          customerStatus: req.query.customerStatus,
          subscriptionStatus: req.query.subscriptionStatus,
          ...(partnerAccess(req).customerScope === "dstv" ? { hasDstv: true } : {}),
        },
        { from: req.query.from, to: req.query.to }
      ),
      getExpectedCollections({ days: Number(req.query.horizonDays) || 30 }).catch(() => ({
        expectedCollections: 0,
        invoiceCount: 0,
      })),
    ]);
    kpis.expectedCollections = expected.expectedCollections;
    kpis.expectedInvoiceCount = expected.invoiceCount;
    return res.json({ kpis, dictionary: METRIC_DICTIONARY });
  } catch (err) {
    return next(err);
  }
}

async function getMonthlyPaymentChurnSummaryHandler(req, res, next) {
  try {
    const access = partnerAccess(req);
    const month = req.query.month || new Date().toISOString().slice(0, 7);
    const summary = await runWithPartnerCustomerScope(access.customerScope, () =>
      getMonthlyPaymentChurnSummary(month)
    );
    return res.json(summary);
  } catch (err) {
    if (err.message) return res.status(400).json({ error: err.message });
    return next(err);
  }
}

async function getInvoicesVsPaymentsSummaryHandler(req, res, next) {
  try {
    const month = req.query.month || new Date().toISOString().slice(0, 7);
    const summary = await getInvoicesVsPaymentsSummary(month);
    return res.json(summary);
  } catch (err) {
    if (err.message) return res.status(400).json({ error: err.message });
    return next(err);
  }
}

module.exports = {
  listReports,
  previewReport,
  downloadReport,
  getAnalytics,
  getKpis,
  getMonthlyPaymentChurnSummaryHandler,
  getInvoicesVsPaymentsSummaryHandler,
};
