# Archived ledgers

A ledger can be archived: kept for the record, its bills still there to look at, but counted nowhere
else. It is for a ledger that is finished, such as one from years ago or another country, so that
everything else in the wallet is about the ledgers in use.

## Data (copy version 5)

- `ledgers.archived`, true or false, false when missing.
- It is new data after copy version 4, so it takes copy version 5 (docs/next.md, "Rules every change
  follows"): a phone or page from before it refuses a version 5 copy instead of writing ledgers back
  without the field. The copy becomes version 5 with the first change a phone 2.1 sends, or the
  first ledger the page 0.4 archives. From then on the server refuses (409) changes and whole copies
  from an older app, which keeps them until it is updated.
- The phone's database gets the column (default false) in a migration.

## What an archived ledger leaves out

Its bills and recurring rules count nowhere outside its own page:

1. **Home:** the ledger switcher lists only ledgers in use, and "All ledgers" means all of those. When
   the ledger open on Home is archived, Home shows the default ledger (docs/default-ledger.md), as
   when one is deleted.
2. **Reports and Search:** with no ledger picked, archived ledgers are left out. Their chips come last,
   under "Archived"; picking one counts it, so the old ledger can still be looked at on purpose.
3. **Calendar, Upcoming, budgets** (inBudget or not), **Analysis, subscriptions, tax, insights,
   suggestions** (notes, shops), **templates and bank-notice drafts** leave archived ledgers' bills
   and rules out. Rules in an archived ledger record no bills. A tracked subscription whose bills are all in
   archived ledgers counts at no cost, as one with no bill does.
4. **Pickers** (bill, recurring rule, template, notice settings) offer only ledgers in use. A bill
   already in an archived ledger shows that ledger and can be moved out of it. A new bill never starts
   in an archived ledger.
5. **Ledgers page:** archived ledgers come last, under "Archived". Each ledger has Archive or
   Unarchive. The last ledger in use can't be archived.
6. **Account balances are unchanged:** a bill is money that moved, whatever its ledger. To keep an old
   ledger out of every balance too, put its bills on an account of its own and archive that account.
7. **xrnhub** reads the same copy and leaves archived ledgers' bills and rules out of everything it
   shows: the API's bill lists and search, money review, the daybook, the budget and the launcher's
   search. Its API lists ledgers with `archived`.

## One answer everywhere

`docs/cases/archived-ledgers.json` is a small wallet with an archived ledger and what each place
counts. The phone, the page and xrnhub (as `tests/cases/xrnwal-archived-ledgers.json`) are all
tested against it.
