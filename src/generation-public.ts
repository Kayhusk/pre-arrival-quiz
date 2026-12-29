/** Raw checked/rejected candidates and their keys stay in immutable storage, never in these API receipts. */
export function publicGenerationReport(report: Record<string, unknown>) {
  const { checked, rejections, ...summary } = report;
  return {
    ...summary,
    rejections: Array.isArray(rejections)
      ? rejections.map((item) => ({
          rule: String(item.rule ?? ""),
          reasons: Array.isArray(item.reasons) ? item.reasons.map(String) : [],
        }))
      : [],
  };
}
export function publicGenerationRun<T extends { report: Record<string, unknown> }>(run: T | null) {
  return run ? { ...run, report: publicGenerationReport(run.report) } : null;
}
