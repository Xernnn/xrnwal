# The default ledger

Home, Reports and Search open on one ledger, the default: the first ledger in use, in the order My
Ledgers lists them (by `sort`, then `id`; archived ledgers are not in use, docs/archived.md). Picking
another ledger, or All ledgers, is a filter for the moment, not a setting.

## When a pick goes back to the default

- **Another tab is opened:** on the phone Home, Reports, Accounts or Mine; on the laptop page its
  top-level sections. Pages opened over a tab (a bill, Calendar, a category's bills, Search) keep the
  pick, so Back finds the tab as it was.
- **The app is opened anew:** on the phone, started, or come back to after more than a minute away
  (the minute the app lock waits before it asks again); on the laptop page, loaded, or shown again
  after more than a minute hidden.
- **The ledger picked is archived or deleted:** Home shows the default ledger.

A pick is kept on the device that made it and never goes to the server.

## What opens on the default ledger

1. **Home:** the switcher still lists every ledger in use and All ledgers; it opens on the default
   ledger.
2. **Reports:** the Ledgers chips start with the default ledger picked, and Reset picks it again.
   Clearing every chip counts every ledger in use, as before. Net Assets and the budget line show
   while nothing but ledgers is filtered and the ledgers are the default one or every one in use,
   as Home shows the budget beside the default ledger's figures; any other filter hides them, as
   before. Reset is offered whenever the filter differs from the one Reports opens with.
3. **Search** (and the bills of a category or day opened from Home or Reports): the ledger chips start
   with the ledger Home shows picked: the default ledger, or the one picked on Home, or none (every
   ledger in use) while Home shows All ledgers. From another tab Home is back on the default ledger,
   so Search starts on it there. The laptop page's search box on Home looks in the ledger Home shows
   too, and hands it to the Filter.
4. **A new bill** starts in the ledger Home shows, or the default ledger while Home shows All
   ledgers; never an archived one. A new recurring rule the same. Bank-notice drafts recorded from a
   notification, and the home-screen widgets, use the default ledger.
5. **xrnhub** counts the default ledger where it counted the ledger Home showed: Today's money, as
   Home opens. Its budget still spans every ledger in use, as the phone's budget card does.

## Data

Nothing new goes in the copy, so the copy version doesn't change.

- `settings.homeLedger` was written by phones 2.0 and 2.1 as the ledger Home last showed, and read by
  the page and xrnhub. From phone 2.2 and page 0.5 nothing reads or writes it; copies that have it
  keep it.
- The phone's own `activeLedger` setting is read no more.

## One answer everywhere

`docs/cases/archived-ledgers.json` gives the default ledger as `defaultLedger`: as the wallet is, once
the first ledger (Main) is archived, and once Trip is moved before Main; and Home's figures as it
opens are those of `picked` [1]. The phone, the page and xrnhub each test against it.
