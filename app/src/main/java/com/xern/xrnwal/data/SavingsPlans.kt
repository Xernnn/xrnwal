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

/**
 * This plan as its editor left it, [entered], or null when both ends are one account. The laptop page
 * saves one the same way (plan.save): it keeps its id and kind; once it [hasDeposits], which are counted
 * in its currency and receive account, those two stay too; and a repeat it already had stays as it was
 * while its start and period do.
 */
fun SavingsPlan.edited(entered: SavingsPlan, hasDeposits: Boolean): SavingsPlan? {
    val sameRepeat = entered.repeatKind == repeatKind && entered.startEpochDay == startEpochDay
    val next = entered.copy(
        id = id,
        type = type,
        currency = if (hasDeposits) currency else entered.currency,
        accountId = if (hasDeposits) accountId else entered.accountId,
        repeatValue = if (sameRepeat) repeatValue else entered.repeatValue,
    )
    return next.takeUnless { it.fromAccountId != null && it.fromAccountId == it.accountId }
}
