package com.xern.xrnwal.data

/**
 * The deposits of plan [id], oldest first. A Fixed or Increment plan ticks its steps off by how many it
 * has, so the first made the first step, as the laptop page counts them (planSchedule).
 */
fun List<SavingsDeposit>.ofPlan(id: Long): List<SavingsDeposit> =
    filter { it.planId == id }.sortedWith(compareBy({ it.atMillis }, { it.id }))

/**
 * Whether [deposit], deleted, can be put back as it was: its plan is still there and nothing took its id
 * since (the laptop page's deposit.restore).
 */
fun canRestore(deposit: SavingsDeposit, plans: List<SavingsPlan>, deposits: List<SavingsDeposit>): Boolean =
    plans.any { it.id == deposit.planId } && deposits.none { it.id == deposit.id }
