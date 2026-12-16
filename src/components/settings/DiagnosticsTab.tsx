import React, { useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import {
  perfLogService,
  type DiagnosticReport,
} from "@/services/perfLogService";

export const DiagnosticsTab: React.FC = () => {
  const { t } = useI18n();
  const [reportJson, setReportJson] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);

  const handleGenerateReport = async () => {
    setGenerating(true);
    try {
      const report: DiagnosticReport =
        await perfLogService.generateDiagnosticReport();
      setReportJson(JSON.stringify(report, null, 2));
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="space-y-2">
      <section className="rounded-xl bg-surface-card border border-border-default/70 p-4 sm:p-5 shadow-xs">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-text-muted mb-2">
          {t("settings.tabs.diagnostics")}
        </h3>
        <p className="text-xs leading-5 text-text-muted mb-3">
          {t("settings.diagnostics.telemetryDescription")}
        </p>
        <p className="text-xs leading-5 text-text-muted">
          {t("settings.diagnostics.ephemeralNotice")}
        </p>
      </section>

      <section className="rounded-xl bg-surface-card border border-border-default/70 p-4 sm:p-5 shadow-xs">
        <div className="mt-4">
          <button
            type="button"
            disabled={generating}
            onClick={() => void handleGenerateReport()}
            className="rounded-md bg-accent-primary/15 px-3 py-1.5 text-xs font-medium text-accent-primary hover:bg-accent-primary/25 disabled:opacity-50"
          >
            {generating ? "..." : t("settings.diagnostics.generateReport")}
          </button>
          {reportJson && (
            <pre className="mt-3 max-h-48 overflow-auto rounded-lg bg-surface-base p-2.5 font-mono text-[11px] text-text-muted">
              {reportJson}
            </pre>
          )}
        </div>
      </section>
    </div>
  );
};
