package com.xern.xrnwal.data

/** How a person looks until they're given a look of their own: the blue figure on a soft coral. */
const val PERSON_ICON = "👤"
const val PERSON_COLOR = 0xFFFF8A65

/**
 * A new person (docs/next.md part 3): a name in your wallet, nobody who signs in. An account of kind
 * [AccountKind.PERSON] in [currency], counted in net assets, at the end of the people.
 */
fun newPerson(name: String, currency: String, sort: Int): Account = Account(
    name = name.trim(),
    kind = AccountKind.PERSON,
    icon = PERSON_ICON,
    color = PERSON_COLOR,
    currency = currency,
    sort = sort,
)

/** What a person's balance is called: who owes whom, or square. */
fun owedLabel(balance: Long): String = when {
    balance > 0 -> "Owes you"
    balance < 0 -> "You owe"
    else -> "Settled"
}
