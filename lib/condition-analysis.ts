import type { ConditionAnalysisResult, ConditionInfo } from '../src/core/types/index'

type Analyzer = { getConditionInfo(condition: string, usage: number): ConditionInfo }
export type ConditionWithFiles = ConditionInfo & { files: string[] }

const CATEGORY_ORDER = ['status', 'development', 'visibility', 'color', 'print', 'custom']

/** Analysis result as the condition dialog shows it: categories, details, recommended exclusions. */
export function describeConditions(analyzer: Analyzer, result: ConditionAnalysisResult) {
  const conditionsWithInfo: ConditionWithFiles[] = result.conditions.map((condition) => ({
    ...analyzer.getConditionInfo(condition, result.conditionUsage[condition]),
    files: result.filesByCondition[condition] || [],
  }))
  const byCategory: Record<string, ConditionWithFiles[]> = {}
  for (const info of conditionsWithInfo) (byCategory[info.category] ||= []).push(info)
  const conditionsByCategory: Record<string, ConditionWithFiles[]> = {}
  for (const category of CATEGORY_ORDER) {
    if (byCategory[category]) conditionsByCategory[category] = byCategory[category].sort((a, b) => b.usage - a.usage)
  }
  const recommendedExclusions = conditionsWithInfo
    .filter((c) => c.isDeprecated || (c.category === 'development' && c.condition.toLowerCase().includes('draft')))
    .map((c) => c.condition)
  return {
    ...result,
    conditionsByCategory,
    conditionsWithInfo,
    recommendedExclusions,
    totalConditions: result.conditions.length,
    filesAnalyzed: result.fileCount,
  }
}
