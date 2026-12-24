/**
 * Pure allocation-policy regression tests. No DSH runtime or model calls.
 * Run with `node scripts/test-allocation.mjs`.
 */
import assert from 'node:assert/strict'

import {
  initialTargetFor,
  nextConcurrencyTarget,
  planTargetsFor,
} from '../lib/allocation.js'
import { DEFAULT_CONFIG } from '../lib/constants.js'
import { estimateTextTokens, estimateTierCosts } from '../lib/estimator.js'
import { scoreCandidates } from '../lib/scoring.js'

function plan(kind, count, { independent = true, clarity = 75, mergeRisk = 25 } = {}) {
  return {
    id: kind,
    kind,
    title: kind,
    subtasks: Array.from({ length: count }, (_, index) => ({
      id: `${kind}-${index + 1}`,
      title: `${kind} task ${index + 1}`,
      description: 'test task',
      estimatedTokens: 800,
      dependsOn: independent || index === 0 ? [] : [`${kind}-${index}`],
    })),
    quality: { boundaryClarity: clarity, mergeRisk },
    recommendedConcurrency: count,
  }
}

// --- Plan targets: stronger tiers should plan for more useful parallelism. ---
assert.deepEqual(planTargetsFor('eco', 8, 128), { conservative: 2, balanced: 4, fine: 8 })
assert.deepEqual(planTargetsFor('balance', 16, 128), { conservative: 4, balanced: 8, fine: 16 })
assert.deepEqual(planTargetsFor('turbo', 24, 128), { conservative: 6, balanced: 12, fine: 24 })
assert.deepEqual(planTargetsFor('xqc', 64, 128), { conservative: 16, balanced: 32, fine: 64 })
assert.deepEqual(planTargetsFor('xqc', 8, 128), { conservative: 4, balanced: 8, fine: 8 })
const cappedTargets = planTargetsFor('balance', 16, 3)
assert.equal(cappedTargets.balanced, 3)
assert.ok(cappedTargets.fine <= 3)

// --- Initial target: DAG width and tier floor beat a low model guess. ---
assert.equal(initialTargetFor({
  tierId: 'balance', cap: 16, width: 12, taskCount: 12, recommended: 2,
}), 12)
assert.equal(initialTargetFor({
  tierId: 'balance', cap: 16, width: 4, taskCount: 4, recommended: 2,
}), 4)
assert.equal(initialTargetFor({
  tierId: 'xqc', cap: 64, width: 8, taskCount: 64, recommended: 2,
}), 16)
assert.equal(initialTargetFor({
  tierId: 'xqc', cap: 64, width: 32, taskCount: 32, recommended: 2,
}), 32)
assert.equal(initialTargetFor({
  tierId: 'xqc', cap: 64, width: 64, taskCount: 64, recommended: 64,
}), 32, 'XQC starts at 32 and ramps to 64; the first tick is not a 64-worker burst')
assert.equal(initialTargetFor({
  tierId: 'xqc', cap: 64, width: 1, taskCount: 1, recommended: 64,
}), 1)
assert.equal(initialTargetFor({
  tierId: 'xqc', cap: 8, width: 12, taskCount: 12, recommended: 8,
}), 8)
assert.equal(initialTargetFor({
  tierId: 'turbo', cap: 24, width: 30, taskCount: 30, recommended: 99,
}), 24)

// --- Ramp: grow proportionally to headroom, only when work is waiting. ---
assert.equal(nextConcurrencyTarget({ current: 8, cap: 16, active: 8, queued: 8 }), 10)
assert.equal(nextConcurrencyTarget({ current: 8, cap: 16, active: 2, queued: 2 }), 8)
assert.equal(nextConcurrencyTarget({ current: 16, cap: 16, active: 16, queued: 8 }), 16)
assert.equal(nextConcurrencyTarget({ current: 1, cap: 16, active: 1, queued: 30 }), 5)
assert.equal(nextConcurrencyTarget({ current: 16, cap: 64, active: 16, queued: 48 }), 28)
assert.equal(
  nextConcurrencyTarget({ current: 4, cap: 16, active: 4, queued: 10, recovering: true }),
  6,
)
let rampTarget = 8
let rampSamples = 0
while (rampTarget < 16 && rampSamples < 10) {
  rampTarget = nextConcurrencyTarget({
    current: rampTarget,
    cap: 16,
    active: rampTarget,
    queued: 16 - rampTarget,
  })
  rampSamples += 1
}
assert.equal(rampTarget, 16)
assert.ok(rampSamples <= 6, `Balance ramp should reach cap within six samples, took ${rampSamples}`)

// --- Scoring: normalize parallel benefit against the plan set, not raw cap. ---
const defaultPlans = [
  plan('conservative', 3, { clarity: 72, mergeRisk: 20 }),
  plan('balanced', 8, { clarity: 88, mergeRisk: 25 }),
  plan('fine', 12, { clarity: 80, mergeRisk: 45 }),
]
const scored = scoreCandidates(defaultPlans, 'balance', 16)
const byKind = Object.fromEntries(scored.candidates.map((candidate) => [candidate.kind, candidate]))
assert.equal(byKind.conservative.scores.parallel, 40)
assert.equal(byKind.balanced.scores.parallel, 73.33)
assert.equal(byKind.fine.scores.parallel, 100)
assert.equal(scored.selectedCandidateId, 'fine', 'the wide plan should no longer lose only because cap is 16')
assert.equal(byKind.fine.scores.total > byKind.balanced.scores.total, true)

const riskyPlans = [
  plan('conservative', 3, { clarity: 90, mergeRisk: 10 }),
  plan('balanced', 8, { clarity: 60, mergeRisk: 70 }),
  plan('fine', 12, { clarity: 40, mergeRisk: 85 }),
]
assert.equal(
  scoreCandidates(riskyPlans, 'balance', 16).selectedCandidateId,
  'conservative',
  'risk must still be able to veto a fragmented plan',
)

// --- Cost/retry defaults should reflect native retry ownership. ---
assert.equal(DEFAULT_CONFIG.retry.rateMaxRetries, 1)
const estimates = estimateTierCosts('x'.repeat(2000), { maxSubtasks: 128 })
assert.equal(estimates.tiers.xqc.count, 44)
assert.ok(estimates.tiers.xqc.on > estimates.tiers.turbo)

// --- Evaluation output budget must fit three XQC candidates. ---
const xqcTargets = planTargetsFor('xqc', 64, 128)
const sampleEvaluation = {
  plans: [['conservative', xqcTargets.conservative], ['balanced', xqcTargets.balanced], ['fine', xqcTargets.fine]]
    .map(([kind, count]) => ({
      kind,
      title: `${kind} 方案`,
      summary: '围绕独立对象并行拆分，合并时核对冲突与缺失。',
      estimatedTotalTokens: count * 1800,
      dependencyNotes: '相互独立；汇总阶段按对象合并。',
      recommendedConcurrency: Math.min(32, count),
      boundaryClarity: 85,
      mergeRisk: 25,
      subtasks: Array.from({ length: count }, (_, index) => ({
        title: `子任务 ${index + 1} 的边界与交付物`,
        description: `围绕第 ${index + 1} 个独立对象完成分析，给出依据、数据来源与限制，输出完整结论。`,
        estimatedTokens: 800,
        dependsOn: [],
      })),
    })),
}
const evalSampleTokens = estimateTextTokens(JSON.stringify(sampleEvaluation))
assert.ok(
  evalSampleTokens < DEFAULT_CONFIG.evalMaxTokens * 0.8,
  `evaluation sample ${evalSampleTokens} tokens should leave headroom under ${DEFAULT_CONFIG.evalMaxTokens}`,
)

console.log(JSON.stringify({
  ok: true,
  balanceRampSamples: rampSamples,
  selected: scored.selectedCandidateId,
  xqcEstimateCount: estimates.tiers.xqc.count,
  evalSampleTokens,
  retry: DEFAULT_CONFIG.retry,
}, null, 2))
