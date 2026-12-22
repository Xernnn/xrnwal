# Next: eight bigger changes

Planned 2026-12-17, after the laptop page reached the phone (0.2.0). This is the spec for all eight
and the order they are built in. Pages show figures and short labels, as everywhere else in xrnwal.

1. [Sync by changes, live](#1-sync-by-changes-live)
2. [Each day's exchange rate](#2-each-days-exchange-rate)
3. [Split bills, and money between you and other people](#3-split-bills-and-money-between-you-and-other-people)
4. [Financial year and tax](#4-financial-year-and-tax)
5. [Subscriptions](#5-subscriptions)
6. [Net worth beyond cash](#6-net-worth-beyond-cash)
7. [Analysis on the laptop](#7-analysis-on-the-laptop)
8. [Review in xrnhub](#8-review-in-xrnhub)

## Rules every change follows

- **The phone keeps only what it knows.** It reads a copy ignoring unknown tables, fields and settings
  keys, and writes back only what its database holds. So every new table, field and setting reaches
  the phone in the same release as the page and the server, even where the phone shows none of it.
- **New data means a new copy version.** A phone that doesn't know a table must refuse the copy rather
  than send it back without it, as it already refuses one newer than it (`BACKUP_VERSION`). All the
  new tables below come in one step, copy version 4 (part 1), so the later parts add pages and
  figures, not data. Anything added after that takes version 5, and so on.
- **The whole copy stays on the server.** xrnhub reads `state.json` directly (Today, Review, the
  personal API, search), and backups and earlier copies are whole copies. Part 1 changes how
  devices send and receive changes, not what the server keeps.
- **One answer everywhere.** A figure worked out on the phone (Kotlin), the page (JavaScript) and the
  hub (Python) comes from the same rule, checked against the same cases: shared test files in
  `docs/cases/`, copied into xrnhub's tests.
- Made-up wallets only in tests and screenshots.

## New data (copy version 4)

| Table | Columns | For |
|---|---|---|
| `billParts` | billId, categoryId, amountCents, note | split bills (3) |
| `billShares` | billId, accountId, amountCents | what others owe for a bill (3) |
| `holdings` | id, name, kind, symbol, currency, includeInTotal, archived, sort, note | net worth (6) |
| `lots` | id, holdingId, epochDay, units, cents, billId | buying and selling (6) |
| `valuations` | holdingId, epochDay, valueCents | values you enter (6) |
| `prices` | symbol, epochDay, price, currency | fetched prices, a cache the server fills (6) |
| `subscriptions` | id, key, name, categoryId, cadence, status, recurringId | decisions about subscriptions (5) |
| `taxKinds` | id, name, sort | tax labels (4) |
| `views` | id, name, spec, sort | saved views on the laptop (7) |

New columns: `accounts.kind` takes 2 = a person (3); `bills.taxId` and `categories.taxId` (4).
New settings: `fyStartMonth` (default 7), `ratesAuto` (default true), `ratesManual` (the currencies
whose rate was typed by hand, comma separated, default "", which the daily update leaves alone) (2).

Ids: from version 4, a new row's id is `(milliseconds since 2026-01-01) × 128 + a random 0–127`. Two
devices can make rows at once without asking the server, ids keep their order in time, the largest
for a century is below 2^49 (15 digits, which xrnhub's links already accept and JavaScript holds
exactly), and an id is never given twice. Existing ids stay as they are. An id is never below 2^32
either, so a device whose clock reads before 2026 still never gives one an older row has.

The phone's database (version 9) also gets `pendingChanges` (seq, tableName, rowKey, atMillis), its own
list of changes not yet sent for part 1; it is in neither backups nor the copy.

## 1. Sync by changes, live

**Now:** each device sends the whole copy. When two devices change it at once, the later one is
refused (412); the page redoes its edit on the newer copy, and the phone asks which copy to keep.
Nothing tells a device a change was made elsewhere until it next asks.

**Then:** devices send only what changed, the server merges changes to different rows itself, and
every open page and phone hears of a change within a second or two.

### Server

- `POST /changes` with `{base, changes: [...]}`, where `base` is the version the device last had and
  each change is one of:
  - `{table, id, set: {field: value, ...}}`: a new row (all its fields) or the fields an edit changed;
  - `{table, id, delete: true}`;
  - `{settings: {key: value, ...}}`.
  Rows are keyed by `id`, except `rates` (code), `billTags` (billId, tagId), `billParts`
  (billId, categoryId), `billShares` (billId, accountId), `valuations` (holdingId, epochDay) and
  `prices` (symbol, epochDay). One request is one step: all of it is kept or none.
- **Merging:** the server applies the changes to the newest copy. A field changed on both sides since
  `base` takes the later change. An edit to a row deleted meanwhile is dropped and named in the
  answer (`gone`), so the device can say "deleted on another device". A delete that cascades on the
  phone (an account, a category, a ledger) is sent as all the changes it makes, so it lands whole.
- **Answer:** `{version, tag, applied, gone, others: [...]}`, where `others` is every change made by
  other devices since `base`, for the device to apply too. The copy is then exactly the server's.
- `GET /changes?after=<version>&wait=25`: waits up to 25 s for a change after that version and answers
  with them, or 204 if none came. Too far behind (the log keeps 30 days or 20,000 steps): 410, and
  the device reads `/state` once.
- `PUT /state` and `GET /state` stay, for restores, the first copy of a new device, and older apps.
  A whole copy put on top of another is turned into changes by comparing the two, so devices that
  are listening still hear of it.
- The log is a file per day of changes, next to `history/`. `state.json` is written as now.

### Phone

- Each write to the database also records what changed, in a `changes` table, in the same
  transaction as the write.
- The sync worker sends what is waiting with `POST /changes` (the 5 s pause after a change stays),
  then applies `others` in one transaction.
- While the app is open it listens with `GET /changes?wait=25`; in the background the 6-hourly
  worker stays.
- The conflict dialog goes. Only a restore or a copy from another phone still replaces the wallet.

### Laptop page

- Each edit already knows the rows it changed; it sends those instead of the whole copy, so it is no
  longer redone on a newer copy.
- It listens while open, and a change from the phone appears at once, with no "newer copy" bar.

### Tests

- Server: merging (same row, other rows, same field, delete against edit, cascades), the answer's
  `others`, waiting and timing out, 410, a whole copy turned into changes, the log kept and pruned.
- A run of random edits on two simulated devices, checked that both end with the server's copy.
- Phone and page: changes recorded match the rows written; applying `others` gives the server's copy.

## 2. Each day's exchange rate

**Now:** rates change only when you press refresh on the phone, which asks an outside service for
today's rates. A bill keeps the rate it was saved with. The laptop page can't refresh rates. Net worth
over past months uses today's rates.

**Then:** the server keeps every day's rates and both apps use them.

- **Server:** once a day it fetches the day's rates for every currency against the US dollar and
  keeps them, one small file per day in a folder shared by all users (rates aren't personal). On first
  start it fills past days from 2024 onwards. Source: the free daily currency files published on a
  public CDN (`@fawazahmed0/currency-api`), which cover the dong and nearly every other currency;
  if that fails, the service the phone uses today.
- `GET /rates?day=YYYY-MM-DD&codes=...` and `GET /rates/series?code=...&from=...&to=...`, worked out
  against the wallet's base currency. Signed in, like everything else.
- **Bills:** a new bill takes the rate of its own day, not today's, so a bill entered late or for a trip
  is right. Moving a bill to another day takes that day's rate. Saved bills keep theirs.
- **Currencies page:** rates update by themselves each day (`ratesAuto`), on the phone and the page.
  A rate you type yourself stays until you choose automatic again. Each currency shows its line over
  the last year.
- **Net worth over time** values each past month at that month's rates.
- The phone stops calling the outside service: it asks its own server.

**The editor's rate** (decided while building it; `RateRules.editorRate` on the phone, `editorRate` in
`web/lib/rates.js`). The rate a bill is saved at is, in this order:

1. a rate typed for this bill in the editor (a tap on its ≈ estimate), while the bill is still in that
   currency: it stays through a change of day, and goes with a change of currency; *Day's rate* takes
   it back;
2. the saved bill's own rate (or what swapping a transfer's accounts left), while it is in its own
   currency on its own day: opening and saving a bill changes nothing;
3. the server's rate of the bill's day, for a currency that follows the server (`ratesAuto` on and not
   in `ratesManual`), once the app has it;
4. the saved bill's own rate still, or for a new bill or another currency the copy's rate, as before.

So a new bill takes its day's rate, moving a bill to another day takes that day's, moving it back
restores its own, and a rate the server can't give (no login, a day before its first, a currency kept
by hand) is never put over a saved bill's own. A lot's bill follows the same rule for the lot's day.
The edit carries the rate it worked out, so replaying it on a newer copy gives the same.

**Who writes the daily rates.** One device a day: the phone updates on the first open (and in its
six-hourly background work) of each day it is used, by its own clock; the page updates only when
nothing has for a whole day (`ratesUpdatedAt` 24 hours old). Both skip it while `ratesAuto` is off.
The refresh on Exchange Rate updates at once. Neither touches a currency in `ratesManual`. Typing a
rate on Currencies (or a currency's page) puts its currency in `ratesManual`, unless it is the rate
the server offered when adding it; turning *Manual* off gives it back and takes today's rate. Without
a sync login the phone asks nothing, rates stay as typed, and Currencies offers *Sign in* instead of
*Automatic*.

## 3. Split bills, and money between you and other people

### Split bills

A bill can be shared out over several categories: one supermarket bill that is food and household.

- `billParts` holds the parts, one per category; they add up to the bill. The bill's own `categoryId` is its largest
  part, so anything that knows only one category still sees a sensible one.
- Editor: a Split button puts the parts over the keypad, on the bill's own page; one part always
  takes the rest of the total (since 2.3.0; before that a page of its own with "left to place").
- Every sum by category uses the parts: Reports, Budget, Home, the widgets, the laptop page, and in
  xrnhub Today (`daybook.py`), Review (`review.py`) and `/api/v1/money/transactions` (`api.py`),
  which then lists each part with its category.

### People

People are names in your wallet; nobody else signs in or sees anything.

- A person is an account of kind 2. Its balance is what they owe you (above 0) or you owe them
  (below 0). People appear in their own section on Accounts and in net worth, as money owed is an
  asset or a debt, and not among the accounts you pay from unless you choose "Paid by".
- **You paid for others:** a bill shared with people (`billShares`): the whole amount leaves your
  account, each share is added to that person's balance, and only your own part counts as spending,
  in every report and budget. "Split evenly" shares the bill between you and the people chosen.
- **Someone paid for you:** a bill paid from the person: your spending counts, and you owe them.
- **Settling up:** a transfer between the person and one of your accounts.
- With parts and shares on one bill, the shares come out of each part in proportion.
- A person's page lists everything between you, with the balance, and "Settle" fills the transfer.

### Tests

- The case file `docs/cases/allocation.json` (bill, parts, shares: what each category and person
  gets) is run by the phone, the page and the hub.
- Budget and reports count only your part; balances of accounts and people match the bills.

## 4. Financial year and tax

- **Financial year:** `fyStartMonth` (default July). The period pickers in Reports, Filter, Export and
  the laptop's analysis gain "Financial year", labelled like "FY 2026–27".
- **Tax labels** (`taxKinds`): a short list you keep, such as "Work", "Study", "Donations". A bill can
  have one (`bills.taxId`), and a category can give one to its new bills (`categories.taxId`).
- **Tax pack:** for a financial year, per label: the bills, their total, and whether each has a
  receipt photo; also income by category. "Save pack" writes a CSV and a zip of the receipts, named
  by date, amount and note. On the laptop it is a page; on the phone, a share.
- Bills with a label and no receipt are counted, so the gap is visible before tax time.

## 5. Subscriptions

- **Finding them:** bills of the same shop or note, the same category, and amounts within 10% of
  each other, at least three of them, a week, a month or a year apart (give or take 3 days). Worked
  out on each device from the bills, by one rule with a shared case file.
- **Page** (Mine, and on the laptop): each subscription with how often, the last amount, the cost
  per year, when the next one is due, and a mark when the price went up. Totals per month and year
  of the tracked ones, as xrnhub's Review counts them; a tracked one two charges late has stopped,
  counts in neither and is listed under Ended, still with its choices.
- **Choices,** kept in `subscriptions` so every device has them: "Track" (keep showing it), "Not a
  subscription" (never offered again), "Make recurring" (fills a recurring bill from it).
- **Notices on the phone:** a tracked one that charged more than last time; a yearly one due in 7 days.

## 6. Net worth beyond cash

- **Holdings** of kinds: shares and funds, crypto, super, property, vehicle, other.
  - **Priced** (shares, funds, crypto): you give the symbol (such as `VAS.AX`, `BTC`) and record what
    you buy and sell as `lots` (day, units, cost). A purchase can come from an account as a transfer,
    so the money leaving your bank and the units arriving are one step.
  - **Valued** (super, property, vehicle, other): you enter a value from time to time (`valuations`);
    between two values it stays at the last.
- **Prices:** the server fetches each symbol's closing price daily (from Yahoo Finance's public chart
  data; Stooq if that fails; crypto from CoinGecko), keeps the history, and fills a new symbol's past
  from its first lot. The source learns which symbols you ask about, not how many units you hold. With
  no price, a holding shows its last known one, marked.
- **Figures:** each holding's value, cost, gain (amount and %), and change since last month. Net worth
  becomes accounts + people + holdings, as a chart stacked by kind, each month valued at that month's
  prices and rates.
- On the phone: a Holdings section on Accounts. On the laptop: the same, wider, with each holding's
  chart. In xrnhub: `/api/v1/money` includes holdings in net worth.

**Decided while building it (2026-12-17):**

- **A purchase is a transfer to no account.** A holding isn't an account, so the money can't land in
  one. Recording a lot with an account saves, in one step, the lot and a transfer: a purchase leaves
  the account (`accountId` the account, `toAccountId` null), a sale's proceeds arrive in it
  (`accountId` null, `toAccountId` the account). `lots.billId` names it; its amount is the lot's
  cost in the holding's currency, its note the units and symbol ("10 VAS.AX"). Every balance rule
  stays as it was: a transfer already leaves its paying account and lands in its receiving one,
  whichever of the two is there, and counts in no spending, income or budget; net worth swaps the
  cash for the units. An expense in an "Investments" category was turned down: it would count as
  spending in Reports, by category and in xrnhub, however it was kept out of the budget. Changing the
  lot changes its bill; deleting the lot, or the holding, deletes it; opening the bill from a list
  opens the lot, as the bill editor can't save a transfer with one side. A lot whose bill was deleted
  elsewhere stays, its money no longer recorded. A lot that cost nothing (a gift) moves no money.
- **Figures:** a priced holding's value is its units up to the day (the lots' exact sum) times its
  symbol's latest price on or before the day, worked out in floating point and rounded a half away
  from zero to cents, in the price's currency, as xrnhub works it out; with no price it is worth 0 and
  shows "No price". A valued holding is worth its latest value on or before the day. Cost is the sum
  of the lots' cents, a sale's proceeds taken off (so it is what you put in, net); gain is value less
  cost in the base, and the % is over the cost while that is above 0. "Since last month" is the
  change from the end of the last accounting month. `docs/cases/holdings.json` holds the shared cases,
  made with xrnhub's own code.
- **Net worth by kind:** accounts, people, shares and funds, crypto, super, property, vehicles,
  other. People are what net assets counts beyond your own accounts; holdings not in the total, and
  archived ones, don't count; one worth less than nothing is a debt. Each past month is valued at the
  prices and values of its last day; rates come from one function per app (`Snapshot.rateOn`,
  `rateOn` in `web/lib/holdings.js`), today's until each day's rate (part 2) is kept.
- **Symbols** are kept in capitals: letters, digits and `. - ^ =`, at most 20. Units are typed with at
  most 10 places, as xrnhub rounds a sum of them to 10.

## 7. Analysis on the laptop

What a phone can't do well, on the laptop page only.

- **A grid:** rows by category (or top category, account, ledger, tag, person, shop, weekday),
  columns by month (or week, quarter, financial year, year), cells showing spending, income, net,
  count or average. Totals for each row and column, each cell shaded by size, and the change from
  the column before. Clicking a cell lists its bills. Every Filter choice applies.
- **Saved views** (`views`): a grid with its filters, named, in the side bar. They sync, so the phone
  can show them later.
- **Changing many bills at once:** in any bill list, pick with Shift and Ctrl (or select all), then set
  category, tags, account, ledger, tax label, "in budget", or move the dates; or delete. One Undo
  takes it all back.
- **Duplicates:** bills of the same amount and account within a day of each other, side by side, to
  merge (keeping the one with the photo and the note).
- **Export** of any grid or list as CSV.

## 8. Review in xrnhub

A month's and a year's review of money in xrnhub's Review, on the laptop window and the hub phone app
(which shows no money today).

- **Month:** spent against budget; against the month before and the same month last year; the three
  categories that rose most and the three that fell most; the largest bills; days with no spending;
  savings rate ((income − spending) ÷ income); net worth's change; subscriptions' total; what people
  owe you and you owe them.
- **Year** (calendar and financial): spending per month as bars, each category's share, the top
  shops, the savings rate, net worth from start to end.
- Server: a new section next to `money` in `review.build()`, worked out from the wallet copy as now,
  with the shared rules (parts, shares, rates). Web: a card for it in `review.js`. Phone: a `money`
  field in its review document and a section in `Review.kt`.
- Each figure opens the wallet page at what it counts (a category's bills, a person, a holding).

## Order

| Step | Parts | Phone | Laptop page | Server | xrnhub |
|---|---|---|---|---|---|
| 1 | Copy version 4 (all new tables), new ids, sync by changes | 2.0 | 0.3 | changes, log, listening | reads version 4 |
| 2 | Each day's exchange rate | 2.1 | 0.4 | daily rates | — |
| 3 | Split bills and people | 2.2 | 0.5 | — | parts and shares in its sums |
| 4 | Financial year and tax | 2.3 | 0.6 | — | — |
| 5 | Subscriptions | 2.4 | 0.7 | — | — |
| 6 | Net worth beyond cash | 2.5 | 0.8 | daily prices | holdings in net worth |
| 7 | Analysis on the laptop | — | 0.9 | — | — |
| 8 | Review in xrnhub | — | — | — | Review on laptop and phone |

Step 1 comes first because everything after it adds rows the old way of syncing would have to send as
whole copies, and because the new tables must reach every device before any page uses them. Within
each step the server is deployed first, then the page, then the phone, as now.

All eight steps were built together and ship as one release: phone 2.0.0, laptop page 0.3.0 and the
server together, then xrnhub. A phone from before 2.0.0 can't read a version 4 copy, so the phone is
updated straight after the server, before the page is opened (the page writes the day's rates when it
opens, which makes the copy version 4).

xrnloop's ticks read only `at` and `repeating` from `/api/v1/money/transactions`, so they keep working;
a settle-up transfer counts as an entry, as any transfer does today.

## Not in these steps

- Sharing a ledger with another sign-in (people stay names; decided 2026-12-17).
- Bank connections and automatic statement downloads.
- Prices for anything without a public symbol.
