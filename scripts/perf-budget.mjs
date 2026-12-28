#!/usr/bin/env node
// Checks build size budgets (SW precache, non-logo precache images, /map initial JS & CSS).
// Usage: node scripts/perf-budget.mjs [outputDir]
import { appendFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { evaluateBudgets, formatBudgetReport } from './perf-budget-lib.mjs'

const outputDir = resolve(process.argv[2] || '.output/public')
const result = evaluateBudgets(outputDir)
const report = formatBudgetReport(result)

process.stdout.write(report)
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + '\n')
}

if (!result.ok) {
  const names = result.checks.filter(c => !c.ok).map(c => c.label).join(', ')
  console.error(`\nBuild size budget failed: ${names}`)
  process.exit(1)
}
