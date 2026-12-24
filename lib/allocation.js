/**
 * Pure allocation policy shared by the planner, scheduler, and cost estimator.
 *
 * The tier cap is a ceiling, not an initial target. The plugin starts at the
 * tier's minimum floor, the plan's natural parallel width, or a higher model
 * suggestion — whichever is largest — then grows toward the cap when more
 * work is waiting. All helpers clamp to the effective cap and are side-effect
 * free so they can be tested without a live Agent.
 */

import { TIERS } from './constants.js'

/** Fraction of the remaining headroom added on a healthy scaling sample. */
export const RAMP_FACTOR = 0.25

/** Slower fraction used while recovering after an alert freeze. */
export const RECOVERY_RAMP_FACTOR = 0.125

function integer(value, fallback) {
  const number = Number(value)
  return Number.isFinite(number) ? Math.round(number) : fallback
}

function within(value, min, max, fallback) {
  return Math.max(min, Math.min(max, integer(value, fallback)))
}

/**
 * Suggested subtask counts for the three candidates.
 *
 * Balanced aims for half of the tier cap (e.g. 8 for Balance, 32 for XQC) when
 * the task naturally offers that many independent work units. The evaluator
 * is told these are targets, not quotas; runtime still clamps every value.
 */
export function planTargetsFor(tierId, cap, maxSubtasks = 128) {
  const tier = TIERS[tierId] || TIERS.balance
  const hardCap = within(cap, 1, tier.cap, tier.cap)
  const maxPlan = within(maxSubtasks, 1, 100000, hardCap)
  const planLimit = Math.max(1, Math.min(hardCap, maxPlan))
  const base = Math.max(1, Math.min(planLimit, tier.planTarget ?? Math.ceil(hardCap / 2)))
  const conservative = Math.max(1, Math.min(base, Math.round(base / 2)))
  const fine = Math.max(base, Math.min(planLimit, base * 2))
  return { conservative, balanced: base, fine }
}

/**
 * Initial target for a selected plan.
 *
 * A low `recommendedConcurrency` from the evaluator must not hold a wide plan
 * at 2–4 workers. The floor is the tier's initialTarget, so the value is at
 * least min(cap, taskCount, max(initialTarget, DAG width, model suggestion)).
 * XQC also has an initialCeiling (32) so a 64-task plan ramps instead of
 * opening with 64 simultaneous model calls on the first tick.
 */
export function initialTargetFor({ tierId, cap, width = 1, taskCount = 1, recommended = 0 }) {
  const tier = TIERS[tierId] || TIERS.balance
  const hardCap = within(cap, 1, tier.cap, tier.cap)
  const count = within(taskCount, 1, hardCap, hardCap)
  const planWidth = within(width, 1, count, 1)
  const hint = within(recommended, 0, hardCap, 0)
  const floor = Math.max(1, tier.initialTarget ?? 1)
  const desired = Math.max(floor, planWidth, hint)
  const ceiling = Math.max(floor, Math.min(hardCap, tier.initialCeiling ?? hardCap))
  return Math.max(1, Math.min(count, ceiling, desired))
}

/**
 * Next target for one healthy sample.
 *
 * Grow only when unfinished work (active + queued) exceeds the current target,
 * using an exponential-style step proportional to remaining headroom. This
 * reaches the cap in a few samples instead of +1 per interval, while still
 * being gentle: Eco/Balance/Turbo add 1–4 slots and XQC adds about a dozen on
 * its first healthy sample from the 16 floor. `recovering` uses half that rate
 * after an alert.
 */
export function nextConcurrencyTarget({
  current,
  cap,
  active = 0,
  queued = 0,
  recovering = false,
}) {
  const hardCap = Math.max(1, integer(cap, 1))
  const currentTarget = Math.max(1, Math.min(hardCap, integer(current, 1)))
  const activeCount = Math.max(0, integer(active, 0))
  const queuedCount = Math.max(0, integer(queued, 0))
  const backlog = activeCount + queuedCount
  if (backlog <= currentTarget || currentTarget >= hardCap) return currentTarget

  const factor = recovering ? RECOVERY_RAMP_FACTOR : RAMP_FACTOR
  const step = Math.max(1, Math.ceil((hardCap - currentTarget) * factor))
  const stepped = Math.min(hardCap, backlog, currentTarget + step)
  // Never regress below the current active count + one (when work exists), so
  // recovery after a freeze still makes progress even if the old target was 0.
  const minimum = Math.min(hardCap, backlog, Math.max(currentTarget + 1, activeCount + 1))
  return Math.max(stepped, minimum)
}
