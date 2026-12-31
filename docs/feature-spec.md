# xrnwal feature spec

Behavioural spec for xrnwal (xrnwallet until 0.6.0), written from a screen-by-screen walkthrough of
the app it replaces. It records what the app must do. Code, art, icons, mascot and branding are all
our own: features and workflows are matched, assets are not.

## Navigation

Bottom bar: Home, Reports, centre + button (Add bill), Accounts, Mine. Solid icons with no words
under them, the chosen one in the accent and the rest grey; their names are read out by TalkBack. The
+ sits on the bar.

Touches are ignored while two pages are on screen, so a second tap can't save twice or open a page
twice.

## Welcome

- Shown once, on a phone with no bills. Someone updating the app with records in it never sees it.
  Mine, Getting started opens it again.
- The app's tile, then "Welcome". The tile is drawn in the colour chosen on App Icons, cut to the
  xrn family's rounded square.
- Start here: add a bank or card, add a first bill, set a budget. Each step opens its page and comes
  back, and is ticked once the data shows it's done.
- Already have records?: Import from another app (Import Data) and Restore a backup (Data
  synchronization).
- Guide opens the Guide (under Mine).
- Get started closes it.

## Home

- Top bar: ledger chip, period picker, search, calendar.
- Ledger switcher: every ledger in use plus **All ledgers** (those ledgers); + creates a ledger.
  Archived ledgers are left out (docs/archived.md). Home opens on the default ledger, the first in
  use; another pick is a filter that goes back to it on another tab or when the app is opened anew
  (docs/default-ledger.md).
- Period picker (shared): drops from just under the title. Month shows month names with the current
  month outlined and empty months faint, and This month jumps back. Week lists week numbers with their
  dates beside them ("Week 45  Nov 2 - 8"), oldest first, opening on the chosen week. Year lists years
  with bills, and Reports adds Custom. One tap chooses and closes.
- Arrows sit either side of the period name, and tapping the name opens the picker.
- Summary card: Expenses, Income, Balance in one of four styles (Preferences). Style 3/4 lead with
  one big figure and tapping cycles Expense/Income/Balance.
- Budget card: ring with % remaining, Budget, Carried (with rollover), Remaining (%), Daily avg.
  Tapping opens Budget. On the period holding today it ends with the soonest expense under Upcoming,
  "🏠 Rent in 3 days  $1.650", which opens its rule.
- Incomplete checklists, when enabled.
- To confirm, above Today on the period holding today: the bills read from banks' notices that wait
  ([bank-notices.md](bank-notices.md)), each with a ✓ that records it, or asks for a category first. A
  row counts the notices that couldn't be read since Not read was last open.
- Bills grouped by day. Day header: date + weekday, day totals with arrows (expense and/or income).
- Today's section with "No record for today" when empty.
- Upcoming, under Today on the period holding today: the bills recurring rules will record in the
  next seven days, soonest first, as bill rows with their date and time, under a header with their
  expense and income totals in the base currency at today's rates. Only the ledger shown (or all);
  a rule that would record nothing (its account or ledger deleted, or its times used up) shows
  nothing, nor does a step already due, which the next start records. A tap opens the rule.
- Bill row: category icon, category name, account + note, amount, time, tag chips. A bill split over
  categories has the two largest parts' icons side by side in its circle, "+1" under them for a
  third, "Food + Daily nes." or "Food + 2" for its name, and a line of each part's icon and amount,
  largest first. In a list of one category (from Reports or Filter) the row's figure is that
  category's part with "of 84.20" under it, so the rows add up to the category's total.

## Add / edit bill

- Close, Save as template, ledger picker. Editing a bill, also Add again today and Delete (each with
  Undo on the page underneath). Tabs: Expenses, Income, Transfer.
- Leaving with something entered (Close, Back, or a page opened from this one) asks first: "Discard
  this bill?", or "Discard changes?" for one already saved. A new bill counts what was typed or
  attached; one opened filled in (from a template, a bank's notice, Settle, or a saved one) any change
  to it. Saving, deleting and Not a bill don't ask, and a notice left this way stays waiting.
- Templates (the reference's Bookmarks): Save as template keeps what the page holds but its date,
  photo, ledger and split (type, category, account or both accounts and the fee, amount, currency,
  note, tags, the budget switch). A sheet asks its name (starting as the note, else the category, else
  "From » To") and icon (starting as the category's); saving what is already a template opens that
  one's sheet instead. The amount may be left empty, for a price that changes. On a new bill they are
  a row of tiles under the tabs: icon, name on up to two lines, and the amount. A tap fills the page,
  leaving out a category, account or tag deleted since and an archived account; Save then records it.
  Holding one offers Edit, Arrange and Delete. The Templates page (Mine, and Arrange) has them in a
  grid: drag to order, tap to edit. The first four in that order are also in the app icon's long-press
  menu, each opening the add page filled from it; a widget can't answer a long press, so its + stays a
  tap. None are offered there while an app lock is set.
- Split (the button beside the tags): a strip over the keypad lists the bill's categories with their
  amounts, and the category grid and keypad work on the one chosen. Tapping another category adds it.
  One part is always "rest", the first at the start: it takes what the others leave of the total, so
  the parts always add up. Typing into the rest fixes it and the next part becomes the rest; tapping
  the total lets the keypad change that, and the rest follows; with no total typed first, the total is
  the sum of the parts. ✕ takes a part off, and at one part the bill is an ordinary one again. A rest
  below 0 is shown in the expense colour and can't be saved. The rules are shared with the laptop page
  (`docs/cases/split-rest.json`).
- Category grid of in-use categories; choosing a parent with subcategories offers them. Income has
  an Edit tile that opens the category editor.
- Account chip. Its picker is a page of cards grouped Savings / Credit, each with "Balance" over the
  amount and the current one outlined; + to create, "Do not bind personal accounts" at the foot.
  A new bill starts on the account of the expense or income recorded last (kept across restarts,
  Add again today included), not the newest-dated bill's, which can be next month's rent or a
  recurring bill. Edits, transfers and bills on no account leave that choice alone. Before anything
  has been recorded: the account of the bill entered most recently, then the first open account. An
  archived account is passed over.
- Tag button (multi-select, + to create).
- Budget icon at the right of the row, like the tag button: lit and struck through when a bill is
  left out of the budget, with a short message saying which. Our addition: the reference has this
  switch only on its bill detail page, which a tap no longer opens.
- Keypad and note box at the reference's size, measured on the phone: keys 117 px tall and 15 px
  apart, the note box 159 px, 43 px margins (46.8 dp, 6 dp, 63 dp and 17 dp at the phone's 2.5 px
  per dp). The categories get the rest.
- Photo attachment: Camera or Gallery. The camera writes its picture into the cache through the
  app's FileProvider, and either picture is shrunk to 1600 px on the long edge as below. Tap the
  thumbnail to see it large, or remove it. Note, amount with currency switch (billing currencies
  only); in another currency than the base, "≈ A$97.71" beside it, at the rate the bill will be
  saved at, as the amount or sum is typed (nothing for a currency with no rate). The amount changes in place as digits are typed, with no motion,
  and is grouped in threes as it is typed ("1.234,5+6.789"), each number of a sum on its own, as the
  reference's is. Full size is 24 sp, the reference's digit size ("12.345" is 180 x 47 px there). It
  stays at full size until it is 111 dp wide (the reference's 277 px), then gets smaller to keep that
  width, down to 12 sp.
- Keypad: digits, decimal, backspace, + - x /, date button ("Today"), save. While a sum is pending
  the save key shows =, which evaluates.
- Save and next (our addition): hold the save key on a new bill to save it and stay, on an empty page
  with its date and time, ledger, account and currency, on the same tab, for a receipt entered as a
  bill per category. The page closes with ✓ or ✕ as ever. Not for a stored bill, a bank's notice or
  Settle; while a sum is pending a hold evaluates it, as a tap does. The laptop page has Ctrl+Enter.
- Date and time picker: the month, with the time on hour and minute wheels below it in the same
  card (as the reference), 24-hour or with AM/PM as the phone is set. Each step ticks. Future dates
  are selectable only through recurring items. The minutes step by quarters (00, 15, 30, 45; our
  change); a time off them, as a bill's own 12:41 or a new bill's now, is one more stop in its place,
  so confirming without turning keeps it. The same wheels set reminders' and recurring rules' times.
- The other bills of the day picked (our addition, for one receipt entered as a bill per category):
  chips under the time, "12:41 · Coles" (the note, else the category, else "From » To"), entered
  last first, each minute once, at most four, in the page's ledger; not the bill being edited nor
  those recurring rules recorded. A tap takes that time and closes the picker.
- Same time as last (our addition): for five minutes after a new bill is saved, the next new bill
  shows that bill's time as a chip beside Tags (with its date when not today). A tap gives the page
  that date and time, lit; a second tap puts the page's own back. Kept while the app runs, never
  stored or synced.
- Transfer: one card with Payment account and Receive account side by side, each a 54 dp square
  button (+ until an account is chosen, then its logo with its name below), a swap between them.
  A transfer is typed in its paying account's currency. Swapping the accounts takes the currency
  across too: the amount becomes what the receiving account got and the amount paid becomes what
  the new receiving account gets, at the same exchange, so the new paying account isn't left to
  float with the rates. A transfer typed in a third currency swaps only its accounts.
  The tag button and a Fee chip (requires an account first, tip: "Please select an account") sit
  above the keypad, the chip reading "Fee $3" once a fee is set.

## Bill detail

The reference opens this on a tap: Category, amount, Notes, Ledger (change), Accounts (change),
Included in budget switch, Date; duplicate, delete, edit. Here a tap opens the edit page instead,
which holds all of it, so changing a bill takes one tap rather than two.

Transfers appear in account history as "From >> To" and count in neither expenses nor income.

## Reports

- Period picker with Custom. Filter sheet: tags, ledgers, accounts; reset and confirm.
- Months are accounting months (Start of Month) and a year is twelve of them, January's to
  December's, as on Home and the widgets. Future bills count only with Include future bills on.
- Trend line chart with average line. Switch Expenses/Income.
  - Two looks, switched by the >< button beside Expenses/Income (lit when fitted) and kept across
    restarts. It opens fitted to the card, every point at once, labelled on a pattern of dates that
    fits (1, 4, 7...; 1, 8, 15, 22; 1, 11, 21; month starts; a month's 1st reads as its name). The
    other look scrolls sideways at 38 dp a point, as the reference's does. Tap a point, or hold and
    drag along the line, for its date and figure.
  - Month view: daily points. Year view: monthly points, one per accounting month.
  - Average = total / elapsed units (days in month, accounting months so far this year).
  - Use calendar days. The original computes days from hours, so a month containing the DST change
    comes out one day short (October 2026 divides by 30). Do not reproduce that.
- Category ranking: pie, then ranked rows (name, %, amount, bill count, bar), top 5 with expand.
  Categories are coloured by rank in eight hues, stepped for each theme and ordered so neighbours
  stay apart for colour-blind eyes too; from the ninth on they're the grey of Other. A thin line of
  the card's colour separates the slices.
  Switches: Expenses/Income, Top level category/All categories. A row opens that category's bills.
- Bill Amount Ranking TOP 10 with Expenses/Income switch.

Our additions, between them (none is in the reference):

- Spending pace (Week, Month, Year): expenses added up through the period, against the period before
  and, on a month with an overall budget and no filter, an even spread of the budget. Tap a day for
  both totals at that day. The figure beside this period's is of the same days of the one before, and
  its name says which (`docs/cases/same-days.json`): "1–15 Feb" on 15 March, "2026 to 15 Mar" for a
  year, the whole once this one has ended.
- Daily spending: each day shaded in four steps, set at 40, 70 and 90 in a hundred of the days with
  any spending, so one rent day doesn't pale the rest. Up to 42 days it's a calendar, longer it's
  columns of weeks. Under it, the average per weekday, leaving out bills recorded by recurring rules.
  Tap a day for its date and figure; it opens on the dearest day.
- Income and expenses: twelve accounting months (a year's own, else the twelve up to the period),
  income above the line and expenses below, the net as a line. Tap a month for its three figures.
- Categories by month: the same twelve months stacked by the five largest top-level categories and
  the rest (uncategorised included), the chosen month naming each share.
- Net Assets: Accounts' line (below) over the same twelve months, up to now at the latest, opening
  on the chosen month. Not shown while a filter is on, or while Accounts' eye hides amounts.

## Accounts

- Net Assets card: Net Assets, Assets, Debts. Eye hides amounts (shows ****, Net Assets word
  "Prosperous"), and with them every amount on Home, Calendar and Reports (our addition): totals,
  bills, the budget card, bills to confirm, and the figures on the charts, whose shapes and percentages
  stay. The Filter, an account's page, Budget and the bill page show theirs, as pages opened to read or
  change one. Widgets go by the app lock alone. Kept on each device, never synced. The laptop page's eye
  covers the same pages there, a category's own page in Reports included.
- Net Assets over time (our addition, after the reference's asset trend): a line of net assets at the
  end of each accounting month, from the first with a bill, correction or deposit, at most twelve,
  the last point being now (the figure above). Each month counts what was dated in or before it:
  opening balances, the latest correction by then and what came after. The same accounts count in
  every month (in the total, not archived), at today's rates, as rates keep no history. The month
  picked (tap the line) shows its figure and the change from the month before. Hidden with the eye.
- An account named after a known bank or wallet shows its logo: CommBank, Westpac, Revolut, Vietcombank,
  PayPal, Google Wallet, Amazon Pay, Apple. Investment and Cash get their own marks. The name is the only
  setup, so imported and restored accounts show theirs too.
- Accounts grouped by type. Foreign accounts show native balance plus base-currency value.
- Create account: type picker, Current balance, Currency (billing currencies only), Notes, Included in
  total assets.
- Types. Savings: PayPal, Google Wallet, Amazon Pay, Cash, Apple Card, Bank Card (custom name and
  icon), Other (custom). Credit: Apple Card, Debt, Credit Card (custom), Other (custom).
- Detail: icon, name, Included in total assets chip, Current balance, history including transfers
  and balance corrections. Menu: Edit, Archive, Balance Correction, Delete.
- On an account's page a transfer reads as what it did to that account, in its currency: out of the
  paying account with the fee counted ("-$101,50", "Fee $1,50" under it) in the expense colour, into
  the receiving one ("+₫1.700.000") in the income colour. Lists of every account show it unsigned in
  the bill's currency, as before.
- Correcting a balance, by changing Current balance under Edit (as in the reference) or through
  Balance Correction, which asks for the real balance, keeps a correction in the account's history:
  the account's icon with a small up-and-down mark, "After adjust: 250", and the difference (+$200)
  in the income or expense colour. Its Details page shows Before adjust, After adjust and Date, with
  a delete button. The balance is then the latest correction plus what came after it, so bills dated
  before it no longer change the balance, as the reference warns; deleting it undoes it. A correction
  is neither spending nor income: Home, Reports, budgets and the day's totals leave it out. Seen on
  the reference 2026-11-17 on a test account, since deleted.

## Mine

Profile (avatar picker, nickname), all-time Expenses, Income, Records, then:

**Commonly used**: Guide, Budget, Savings Plan, Recurring Transactions, Calendar, Holdings, My
Ledgers, Category, Tags, Templates, Checklist.

**Assistive**: Appearance, Reminders, Bank notices, Password Protection, Exchange Rate, Filter, Data
synchronization, Export Data, Import Data, Start of Month, Balance Carryover, Preference Settings.

**Other**: Currencies and exchange rates, Languages, Haptic feedback, App Icons, Getting started, Delete
all data.

### Guide

- Chapters from a first bill to earlier copies, in six levels (Start, Every day, Plan, Together,
  Understand, Deep). A step is a title, a sentence or two, a picture and Try it, which opens the page
  it tells of. The button at a chapter's end ticks it and opens the next. Ticks stay on the phone.
- Everything it can do: every feature on a line of its own, each opening its page.
- One search over the chapters and the features.
- The pictures are the app's own pages, drawn small from a made-up wallet (`data/GuideWallet.kt`), so
  they follow the theme and the app. They take no touch and can't reach the real wallet.
- The text is one file for the phone and the laptop page, `app/src/main/assets/guide.json` and
  `web/guide.json`, kept identical by a test on each side; `only` marks what one of them lacks. A
  test also fails when a step or feature names a page that isn't there. Explaining sentences belong
  here and nowhere else in the app. A new feature gets its line here, and a step when it needs one.

### Budget

- Master switch. Off shows a note and hides the Home card.
- Monthly budget amount; Remaining; Daily avg = remaining / days left in the period, today included.
- Category budgets: add by category, edit, delete; each shows Budget, Expenses, Remaining, %.
- Bills with Included in budget off do not count. Budgets are global, not per ledger.
- Rollover (our addition; off by default): from the month it is switched on (or the month chosen
  under From), each accounting month's rest of the monthly budget carries into the next, and an
  overspend comes off it. Carried shows it (+ or -, amber when less) between Budget and Remaining,
  here and on Home's budget card; Remaining, Daily avg, the ring, Reports' budget line and the
  widgets all count the budget with it. A month still running carries what it has left so far. The
  budget amount is today's for every month, as budgets keep no history. Category budgets don't roll
  over. The setting is synced as `rolloverFrom` ("2026-12", absent while off).

### Savings Plan

Types: Fixed, Increment, Flexible. Fields: icon, name, target, currency, receive account, pay from
account, notes. A deposit moves its amount out of the pay from account into the receive account,
like a transfer, at today's rate where a currency differs; one into an account asks for the account
it comes out of first, which the plan's page can change for later deposits. A deposit made before
deposits came out of an account (1.1.2 and earlier) is kept as it was, adding to the receive account
alone.
- Hold a deposit, or tap it, for Delete, with Undo: both accounts go back to what they were without it,
  and Undo puts it back as it was. On a Fixed or Increment plan the steps ticked are its deposits, oldest
  first, so the menu says when that step's deposit was made and how much it was; the steps after it move
  up one. Deposits past the last step are listed under the schedule.
- Fixed: start, end (derived), period, repetitions, amount per repetition = target / repetitions.
- Increment: starting amount, each deposit adds the starting amount; target = start x n(n+1)/2.
  Weekly 52 from 10 gives 13780. Schedule screen lists each date and deposit.
- Flexible: target only.
- My Plans list.
- The pencil on a plan's page changes it: name, icon, amount, dates, both accounts and notes, not its
  kind. Once it has deposits its currency and receive account stay, as they are counted in them, and
  each deposit keeps the account it came out of. The laptop page has the same rules (`plan.save`).

### Recurring Transactions

Tabs Income/Expenses and Transfer. Category, note, amount per repetition, currency, start date,
Repeat (a wheel of Every N Days, Weeks, Months or Years, then a weekday or day-of-month grid), time,
Repeat times (a number, or Repeat forever), account, ledger, Included in budget, tags. Transfer has payment and receive accounts,
which must differ, a swap button and notes. Card: amount/period, Start time, Repeat, Recorded (n bills, total), Remaining
(n bills, total), Account. Detail lists generated bills; delete and edit.
While an account it names is deleted, a rule records nothing and its Account reads Deleted; saving
it asks for another account first.
Saving a rule that has passed dates without bills, new or edited, asks what to do with them. Bills
already in the records for those dates are linked to the rule and never recorded again. If some dates
have no bill it offers to add just those, and if none do it offers to record them or skip.

### My Ledgers

Cover, name, currency. Detail: Expenses, Income, Balance, Bills, history; delete, edit, Archive or
Unarchive. Long press reorders. Archived ledgers come last, under Archived, and count nowhere but
their own page (docs/archived.md). The last ledger in use can't be archived or deleted: a new bill
needs a ledger to be in.

### Category

Expenses/Income tabs, In use and Not used lists, minus badge moves to Not used, long press
reorders. Tapping opens a panel under the row with the category, its subcategories and +
Subcategory. Custom: Expenses/Income, icon, name, then tabs Style1 to Style4 and emoji.

### Tags

Show on bill card switch. Name plus a choice of 12 colours.

### Checklist

Show incomplete lists on homepage switch. Name and items.

### Appearance

Light, Dark, Automatically follow system; colour themes. The font is always MiSans, whose credit
is shown at the bottom of Mine and must stay there.

### Reminders

Name, time, repeat (Daily, Weekly, Monthly), notification content presets or custom title/body.
While a reminder is on, the page lists what can keep it from ringing, each opening its fix:
"Notifications off" (refused when first asked, or switched off since: the app's notification
settings), "Autostart off" (HyperOS turns it off at every install, and then a reminder doesn't come
back after a reboot until the app is opened) and "Battery optimised" (Android's question to let the
app run in the background).

### Bank notices

Notification access and what can stop it, whose notices are read and into which account, cards, shops,
and what couldn't be read or was in already: [bank-notices.md](bank-notices.md).

### Password Protection

Digital (PIN of 4 to 8 digits), Gesture (pattern), Biometric unlock. Hint to set two methods. A PIN
or pattern is kept as PBKDF2-HMAC-SHA256; one kept by an earlier build as a single SHA-256 is kept the
new way the first time it opens the app. After five wrong PINs or patterns in a row the lock screen
waits 30 seconds, doubling with each further miss; closing the app doesn't end the wait, and
biometrics still open it. While any lock is set, widgets print dots instead of amounts and draw
their charts empty, and Recents keeps no picture of the app. Both reach past the lock screen, so the
session being unlocked changes neither. Screenshots stay allowed on Android 13
and later. Older versions have no way to leave out only the Recents picture, so screenshots are
blocked there.

### Links from xrnhub's search

`xrnwal://draft/<id>` is the app's own, for its notification of a bill to confirm.

`xrnwal://bill/<id>`, `xrnwal://account/<id>` and `xrnwal://plan/<id>` open a bill, an account or a savings
plan as a tap on it does, over the page that was open. They only show something. With a lock set the page opens once the app is
unlocked, and nothing is built behind the lock screen before that. `xrnwal://new?cents=<hundredths>&code=<currency>` opens a new
bill with that amount, from an answer in xrntool's calculator; it is saved, or not, as any other new bill. An id that isn't in the wallet
opens Home. Web pages can't open these links.

### Exchange Rate

Converter: editing one currency's amount updates all others. Amounts are typed as anywhere else in
the app, following the Thousands Separator, and the others are written with its decimal mark.
Refresh button (with a sync login): today's rates from the phone's own server at once, but for the
currencies kept by hand. The phone asks no other service.

### Filter (also Home search)

Search box: comma-separated terms over categories, amounts, tags, notes. Chips: Bill type, Category,
Ledger, Account, Tags, Amount (range plus presets 0-199, 200-499, 500-999, 1000-1499, 1500-2999,
3000-9999), Time. Summary: Records, Expenses, Income. Results list.

### Export Data

Start time, End time, Ledgers, Accounts, Bill type, Category, Tags, bill count, Export to CSV.

A name or a note that starts as a formula does (`=`, `+`, `-`, `@`, a tab or a carriage return) is
written behind a no-break space, in this file, the tax pack's and Analysis's, so a spreadsheet shows it
and doesn't work it out. Numbers stay numbers, and Import Data takes the guard off again
(`docs/cases/csv-guard.json`).

### Import Data

Choose file, Data source (this app's CSV or the general template), Download general template. A file
shared to the app waits on this page until it is imported, even if the app closes
first. A foreign currency with no exchange rate blocks the import until a rate is added.

### Start of Month

Wheels for the start day; On weekends (No change, Forward, Backward); Belonging month (Start date
this month, Start date next month), with a live preview.

### Balance Carryover

When on, Home's Balance is the running balance carried from earlier periods. Calendar's Balance
stays period-only.

### Preference Settings

Show base currency symbol; Thousands Separator ($1,000.01, $1.000,01, Adaptive); Decimal places
(Adaptive, 1, 2); First Day of Week; Income-Expense Card Type (Style 1-4); Enable note
recommendations; Show account on bill card; Income-Expense Colors (arrows, amounts, reset, preview);
Arrow Direction (Default, Reverse); Include future bills. Colors has separate rows for each arrow and
amount, a 12-colour dialog, reset and a preview.

Amounts typed in a field follow the Thousands Separator: with $1.000,01, "500.000" is five hundred
thousand and "500,5" five hundred and a half; with $1,000.01 the other way round. In a currency without
cents, such as the dong, one mark before three digits is always thousands. A CSV file names no
separator, so there one mark before three digits is still a decimal.

### App Icons

Eight colours of the logo in a grid, the current one outlined. Choosing one closes the app and
reopens it under the new icon, because Android closes an activity whose launcher entry is turned off.

### Gestures

Every gesture also has a visible way to do the same thing.

- Pages: Home, Reports, Calendar, date pickers and the picker's months sit on endless sideways pages.
  A page follows the finger with the next one beside it, in both directions, and arrows turn it too.
- The add page's Expenses, Income and Transfer tabs are pages in the same way.
- Other pages cross-fade in about 130 ms, the new one growing the last 2% into place, and go in
  about 90 ms: the reference cross-fades in about 70 ms, and a quarter-second slide read as waiting.
- Hold a bill: Edit, Add again today, Delete. A swipe is never a delete, because it would catch people
  turning pages. Deleting a bill offers Undo for a few seconds, not a confirmation.
- Hold a savings deposit, or tap it: Delete, with Undo.
- Hold the save key on a new bill: save, then the next bill. Without it, + and the last time beside Tags.
- Hold backspace on the keypad: clear the amount.

### New bill tile

A tile for the control centre, "New bill", opening the add page as a widget's + does. A lock set on the
app is asked for first, and a locked phone is unlocked before that. The tile shows nothing of the wallet.

### Widgets

Two in the picker, each in the tile's olive: pale (Sage) while the phone is in light mode and deep
(Moss) in dark, switching with it.

- Today, two by two: the day's spending in an open ring that fills towards what today may spend,
  the budget left this morning shared over the days still to come, the date under it. Past what
  today may spend, the ring is all ink, and red once the month is past its budget.
- Month, four by two: the period's spending of its budget, then a thick bar with a mark at how far
  through the month today is, then what is left and what each day may spend. Spending beyond the
  mark is drawn in ink. Past the budget, a thinner red line lies over the full bar from its left
  end, as long as the overspend is a share of the budget: 20% over covers the first fifth, and twice
  the budget or more the whole bar.

With no budget (or budgets off) both compare with the month's income; with neither, Month shows
income and balance and an empty bar. A Month placed under 0.7.0's Pace · Month · Dark carries on as
Month. Every widget opens the app when tapped, and its + opens a new bill. The figures use the Home
header's rules for the active ledger, future bills, carryover and start of month, and count the
budget as the budget card does, with what rollover carried in: a budget an overspend carried to
nothing or less counts as all spent. They redraw after any change, including any setting, hourly, at
midnight (an alarm that doesn't wake the phone), when the clock or time zone is changed, and when a
widget is resized, at its new size. While an app lock is set, amounts are dots and the charts are drawn empty,
and the + still works because the new bill page opens behind the lock screen.

### Currencies

Base currency, billing currencies with rates, full ISO list, long press sorts, swipe deletes.
Automatic (`ratesAuto`, with when the rates last came): each day's rates from the sync server, once
on each day the phone is used (docs/next.md part 2). A rate typed by hand is marked Manual
(`ratesManual`) and kept. A currency added is offered at the server's rate of today. Without a sync
login the row says Sign in, and every rate stays as typed. A tap on a currency opens its page: the
rate of the latest day kept and the change over the span, its line over 30 days, a year or every day
the server keeps (a day picked by a tap or a drag), and Rate, Manual, Make base currency and Remove.

### Haptic feedback

On/off plus three strengths.

## Calendar

Month grid with arrows; each day shows expense and income totals; month totals; selected day's
bills; + adds a bill on that date. A page is an accounting month (Start of Month), so with months
from the 25th a page runs from a 25th to the next 24th, and future bills show only with Include
future bills on, as on Home.

## Multi-currency rules

- Each bill keeps the rate it was recorded with, so history does not move when rates change. A new
  bill in another currency takes the rate of its own day from the server; the editor's rule, and
  typing a bill's own rate, are in docs/next.md part 2 ("The editor's rate").
- Account balances are held natively and converted at the current rate for display and net assets.
- A bill or transfer into an account in another currency keeps the amount it put there, worked out
  at the rates of the moment it was saved or recorded. Bills saved before that are still worked out at
  today's rate.

## Out of scope for the first build

Ads, purchases, restore purchase, rate, share, feedback, more apps, privacy policy.

## Backups

A backup is one JSON file holding every table, the settings and the attached photos. Photos are
stored at most 1600 pixels on the long edge, turned upright, so a backup stays a sensible size.
Restoring replaces everything, and the file is fully read before anything is removed.

Backups and the server's copy are the same document, at copy version 5 since database version 10
(version 4 since database version 9, `docs/next.md`, "New data"). Version 5 adds `archived` on
ledgers (docs/archived.md), false when missing. Version 4 adds:

- The lists `billParts`, `billShares`, `holdings`, `lots`, `valuations`, `prices`, `subscriptions`,
  `taxKinds` and `views`, always written, empty or not, each in a fixed order: by id, by code, or by
  both keys of a row that has two (`billParts` by bill and category, `prices` by symbol and day).
- `taxId` on bills and categories, left out while there is none.
- The settings `fyStartMonth` (1 to 12, 7 by default), `ratesAuto` (true by default) and
  `ratesManual` (the currencies whose rate was typed by hand, comma separated, empty by default).
- People: accounts of kind 2. They stay in the copy and in backups, but never among the accounts
  shown, picked, counted in a figure or moved between, on the phone or the page.
- Ids: a new row's id is the milliseconds since 2026-01-01 (UTC) × 128 plus a random 0 to 127, and
  one past the last id given when that isn't above it. It is never below 2^32, so it never meets an
  id counted up from 1 before version 4, even on a device whose clock is wrong; existing ids stay.

The phone reads copies of versions 1 to 5 and refuses a newer one. It also refuses a version 4 copy
with a holding of a kind it lacks, a lot whose units or day it can't read, a value or price on no
calendar day, a price that isn't positive, or a subscription of a cadence or status it lacks. A
part or share whose bill isn't there is kept as it is. The phone's list of changes not yet sent
(`pendingChanges`) is its own: it is in neither backups nor the copy.

The server refuses (409) a whole copy older than version 4 sent over a copy of version 4 or later,
even with `If-Match: *`: an app from before it drops the new tables as it writes, so a copy from
that phone would take them away. Over a copy of version 4 or later it refuses, the same way, any
whole copy of a version below the copy's, and changes whose `copyVersion` is below it (Sending
changes): a 2.0 phone (version 4) can't write over a version 5 copy (docs/archived.md), whole or
change by change. Such an app says the server refused and changes nothing on the phone; its
changes wait until it is updated.

## Sync

Replaces the reference's Google Drive sync with a server of your own, keeping the same controls:
automatic syncing, last sync time, sync photo, and sync now. Earlier copies and Disconnect are added.

The phone sends each change by itself, about a second after it is made: only the fields it changed,
each at the time it was made (Sending changes, below). The server merges it with other devices'
changes, the later of two edits to one field winning and a delete always standing, and answers with
what they did meanwhile. While the app is open it also listens, so a change made on another device
or the page shows within a second or two; in the background it checks every 6 hours. If it can't
reach the server it keeps the changes, in the order they were made, and sends them when it can.
Every copy the server replaces whole is kept: the last 20, and the first of each day for 60 days.
Earlier copies lists each of them once, newest first, even where a rollback on the server made two
share a number.

A password the server turns down is not sent again by itself: no change, opening or 6-hourly check
syncs until the password is entered again under "Sign in again", which keeps the server and the copy
this phone matched.

A device login (`xrndev_…`, made on the server with xrn-device) can stand in for the password:
pasted under "Device login", in the password box when connecting (no user name needed) or under
"Sign in again". It is tried, then kept in the password's place, encrypted the same way, and sent as
`Authorization: Bearer`; the password is forgotten. Refused, it reads "Wrong device login."; made
for other services only, "This device login doesn't reach xrnwal." After "too many wrong passwords" it waits out the server's 15 minutes. Each try
would count as one more wrong password, and ten lock the phone's address out.

- The app lock never leaves the phone. Taking a copy from the server keeps this phone's own lock, so
  a new phone starts with no lock until one is set.
- How this phone looks at the wallet (the ledger picked, hidden amounts, the trend scrolled, the
  account a new bill starts on) stays on the phone too, so a switch of ledger or a tap on the eye
  sends nothing. xrnhub's money counts the default ledger, as Home opens (docs/default-ledger.md);
  `homeLedger`, which phones 2.0 and 2.1 sent, is read no more.
- The login is kept encrypted with a key held in the phone's keystore. Addresses must be `https://`.
- Templates go in the copy as `templates`, a list of rows like the other tables', left out while
  there are none, so a wallet without them writes the same copy as before. Apps from before them
  ignore the key, as they ignore any they lack, so the copy's version stays 3; such an app that
  sends a copy back sends it without them (Earlier copies still has them).
- Shops learned from bank notices go in the copy as `shops`, on the same terms as `templates`. The bills
  to confirm, the notices' text and the switches stay on the phone. The database was then version 8;
  copy version 4 (Backups) makes it 9.
- Rollover's start goes in the copy's settings as `rolloverFrom`, an accounting month ("2026-10"),
  left out while it is off. Apps from before it ignore the key, so they count each month on
  its own, and one that sends a copy back sends it with rollover off. xrnhub counts the budget the
  same way only once it reads the key too.
- Backup files are separate from sync. They hold everything but the app lock, so restoring one keeps
  this phone's own lock too.

The phone records each change in `pendingChanges` as it is written (SQLite triggers on every synced
table, made as the database opens): the row's key, when, and the fields it changed, or that the row
was made or deleted. A change to the copy's settings is marked by key. Changes that come from the
server are put in in one transaction whose own marks are dropped, so nothing that came down goes back
up. A field changed on the phone and not yet sent keeps the phone's value until the server answers.
No situation asks which copy to keep:

| Situation | What happens |
| --- | --- |
| Two devices edit different fields of one row | Both edits stay |
| Two devices edit one field | The later edit stays, whichever device sends first |
| One device deletes a row another edits | It stays deleted; the edit is dropped |
| A phone was offline | Its changes go up in order when it can reach the server, each keeping its time |
| An answer was lost | The changes are sent again; the server's merge makes that harmless |
| The server can't say what came after the phone's version (410: restored from a backup, its log trimmed) | The phone reads the server's copy, makes its waiting changes again on it, and sends them |
| Part of the server's copy was replaced whole (`top`) | As for 410 |
| The server has no copy (409) | The phone's copy goes up whole |
| A new phone, a reinstalled one, or one connected again | It takes the server's copy. Bills of its own the server lacks are filed under Earlier copies first, from where they can be brought back |
| All data deleted on this phone | Nothing is sent: the server's copy comes back at the next sync |
| A backup restored from a file | It goes over the server's copy whole, for every device; the server keeps the one it replaces under Earlier copies |
| Going back to an earlier copy | The phone's waiting changes go up first, then that copy goes over the server's whole and comes down to every device |
| The first sync after the update from 1.7.2 or earlier, which recorded no changes | The phone compares its wallet with the copy it last had (the server's, or the earlier copy with that version and tag) and sends each difference as a change, so what it hadn't synced yet still goes up, over what other devices did meanwhile. Without that copy, only the rows the server lacks go up, and the server's copy is taken for the rest |

A whole copy goes up only over the version the phone last had (`If-Match`), except for a restore,
which was asked for. An upload whose answer was lost is recognised by its hash.

### Sending changes

Besides the whole copy (`GET /state`, `PUT /state`), the server takes and gives the changes alone.
Each copy has a `version`, one more with each write, and a `tag`, new with each write; answers
carry them as `ETag: "<version>"` and `X-Tag`. `X-Device` names the device in the log (64
characters at most): the phone sends its name, the page `Laptop`, and the server's own changes are
`server`.

`POST /changes`, JSON, gzipped or not (`Content-Encoding: gzip`), at most 8 MB:

```json
{"base": 41, "tag": "5d0c2e81a6f4b9e3", "copyVersion": 4, "changes": [
  {"table": "bills", "id": 2731, "set": {"amountCents": 1250, "note": "Lunch"}, "at": 1797000000000},
  {"table": "bills", "id": 2732, "set": {"ledgerId": 1, "type": 0, "amountCents": 420}, "new": true, "at": 1797000000500},
  {"table": "billTags", "id": {"billId": 2732, "tagId": 1}, "set": {}, "new": true, "at": 1797000000500},
  {"table": "bills", "id": 17, "delete": true, "at": 1797000001000},
  {"settings": {"weekStart": 1, "rolloverFrom": null}, "at": 1797000002000}
]}
```

- `base` is the version the device's copy is at, and `tag` that version's tag. Send the tag: it is
  how a server put back from a backup, whose numbers start again, is told apart. `copyVersion`
  (optional) is the copy format the device writes; it can only raise the copy's `version` field.
  One below the copy's version, once that is 4 or later, is an app older than the copy: refused
  (409) with nothing kept. The page sends it only when it raises the copy, and the server's own
  jobs not at all; neither is refused.
- `id` names the row. It is the row's `id` field, given bare, except in `rates` (the `code`) and
  the tables keyed by two fields, where it is an object of both: `billTags` (billId, tagId),
  `billParts` (billId, categoryId), `billShares` (billId, accountId), `valuations` (holdingId,
  epochDay) and `prices` (symbol, epochDay). A table the server doesn't know is kept, keyed by `id`.
  Key values are whole numbers or strings.
- `set` holds only the fields the change set. A field sent unchanged counts as set at that moment,
  and would win over another device's earlier change to it. The key's fields can be left out and
  can't change.
- `new: true` marks a row the device made, with every field. Without it, a `set` for a row the
  server doesn't have is dropped, as that row was deleted.
- `at` is when the change was made on the device, in milliseconds since 1970. Without it the change
  counts as made when it arrives; a time past the server's clock counts as now. Send it, so a change
  that waited on a phone offline keeps its place.
- `settings` sets keys of the settings one by one, in the settings string; `null` takes a key out.
- One request is one step: all of it is kept or none. A change that can't be read turns the whole
  request down.

The server holds each change against every change logged since `base`, and since the earliest
`at` sent:

- A field (or setting) that another change set later keeps that change's value. A field nobody
  else set takes this one's. Setting a field to the value it has changes nothing, and a request
  that changes nothing makes no new version.
- An edit of a row that isn't there (deleted meanwhile) is dropped and named in `gone`. So is a
  new row that was deleted after it was made; one deleted before it was made is made again (a tag
  taken off a bill and put back).
- A delete always stands. It does to the rows naming the row what the phone does (table below),
  rows the device didn't know of included, made meanwhile on another device; rows deleted so take
  theirs in turn.
- A new row for a parent that isn't there is dropped, as are rows made for it in turn, and named in
  `gone`. A bill made or moved onto an account that isn't there has that field set to null.
- Rows stay in the order the phone writes them, by key, so the copy is still the one `GET /state`
  gives and its hash the phone's.

| Deleting | Deletes | Sets to null |
| --- | --- | --- |
| `ledgers` | `bills`, `recurring` (by `ledgerId`) | |
| `bills` | `billTags`, `billParts`, `billShares` (by `billId`) | |
| `tags` | `billTags` (by `tagId`) | |
| `categories` | `categories` (by `parentId`), `budgets` (by `categoryId`) | |
| `accounts` | `adjustments`, `billShares` (by `accountId`) | `bills.accountId`, `bills.toAccountId` |
| `checklists` | `checklistItems` (by `checklistId`) | |
| `plans` | `deposits` (by `planId`) | |
| `holdings` | `lots`, `valuations` (by `holdingId`) | |

The answer, 200:

```json
{"version": 42, "tag": "a91e07c3d2b85f16",
 "applied": [{"table": "bills", "id": 2731, "set": {"amountCents": 1250, "note": "Lunch"}}],
 "gone": [{"table": "bills", "id": 2650}],
 "others": [{"version": 41, "by": "Laptop", "table": "tags", "id": 3, "set": {"name": "Trip"}, "at": 1796999990000}]}
```

- `applied` says how each change sent stands now: `{"table", "id", "set"}` with each field sent and
  the value it has now; for a row made, `"new": true` and the whole row; `{"table", "id", "delete":
  true}`; `{"settings"}` with each key sent and its value now (`null` for none). Then what the server
  did as well: the rows the deletes took, fields set to null, and `{"top": {"version": n}}` when
  `copyVersion` raised the copy's version.
- `gone` names the rows the device's changes were dropped for.
- `others` is every change logged after `base`, in order, each with its `version` and `by`: other
  devices' and the server's, and this device's own from a request whose answer it lost. They have
  the shapes above (a made row with `"new": true` and every field) and one more: `{"top": {"<key>":
  value}}`, a key of the copy replaced whole (a table, `settings` or `version`) by a whole copy put
  over it, `null` when it was taken out.
- The device applies `others` in order, then `applied`, then deletes the rows in `gone`. Its copy is
  then the server's, `version` and `tag`.

Refusals answer `{"error", "version", "tag"}` with the server's version and tag:

| Status | When | The device |
| --- | --- | --- |
| 400 | The body, `base`, `tag`, `copyVersion` or a change can't be read (`change 3: no such table`) | Nothing was kept |
| 401, 403 | As for `/state` | |
| 409 | No copy here yet, one that can't be changed row by row (a table that isn't a list, settings that aren't JSON), or a `copyVersion` below the copy's version 4 or later (an app older than the copy) | Sends a whole copy with `PUT /state`, which the server refuses too while the app is older than the copy |
| 410 | The log doesn't reach back to `base` (older than 30 days or 20,000 versions, a server put back from a backup, a `tag` that isn't that version's), or what came after it is over 4 MB | Reads `GET /state`, makes its waiting changes again on it, and sends them with the new base |
| 413 | Over 8 MB | |

`GET /changes?after=<version>&tag=<tag>&wait=<seconds>` hears of changes:

- 200 `{"version", "tag", "changes": [...]}` as soon as there are changes after that version, in the
  shapes of `others`. The device applies them and asks again from `version`.
- 204, no body, when `wait` seconds pass with none. `wait` runs from 0 (answer at once) to 25; more
  counts as 25.
- 410 as for `POST /changes`; 400 when `after` isn't a version or `wait` a number.
- Waiting holds no lock, so any number of devices can listen at once, and none slows a write.

A whole copy put over another (`PUT /state`) is logged as the changes between them, by the device
in `X-Device`: rows added (`"new": true`), fields changed, fields taken out (`null`), rows deleted,
settings by key, and `top` for a table that came or went. Devices listening hear of it like any
other. The first copy on a server isn't logged: the log starts there.

The log is a file a day, `changes/YYYY-MM-DD.jsonl` beside `history/`, a line per version
(`{"v", "tag", "prev", "at", "by", "changes"}`), kept 30 days and at most 20,000 versions.
Earlier copies, daily copies, photos and logins are as before.

### Exchange rates and prices

Once a day the server fetches every currency's rate against the US dollar, a file a day in
`rates/` beside the users' folders, shared by them all: from the daily currency files of
`@fawazahmed0/currency-api` on jsDelivr, its mirror on pages.dev if that fails, then
`open.er-api.com` (today only). It fills past days from 2024-03-02, newest first, one every few
seconds; a day no source has stays a gap. No source is asked more than once a second.

- `GET /rates?day=2026-12-11&codes=USD,EUR&base=AUD`: 200 `{"day": "2026-12-11", "from":
  "2026-12-10", "base": "AUD", "rates": {"USD": 1.5, "EUR": 1.666666667}}`. A rate is what one unit
  of the code is worth in `base`, as the phone keeps rates, to 10 significant digits. `day` is today
  (UTC) by default; `from` is the day the rates are from, the nearest earlier day kept when that
  day has none. `codes` is every currency kept by default (500 at most); codes the day lacks are
  left out. `base` is the wallet's `baseCurrency` by default (AUD without one). 404 `{"error"}`
  when no rates in `base` are kept on or before `day`; 400 for a day, code or base that isn't one.
- `GET /rates/series?code=EUR&from=2026-01-01&to=2026-12-17&base=AUD`: 200 `{"code", "base",
  "from", "to", "rates": [{"day", "rate"}]}`, a point for each day kept in the span. `to` is today
  by default, `from` a year before `to`, and the span 3,700 days at most.

The same thread prices the wallets' holdings: those of kind 0 (shares and funds) or 1 (crypto)
whose symbol is letters, digits and `. - ^ =`, 20 at most. A coin without a pair is priced in the
holding's currency (`BTC` is asked as `BTC-AUD`). The closing prices come from Yahoo Finance's
chart data, and for shares it has none for, Stooq's (US, `.DE`, `.T` and `.HK` symbols only).

- Once a day, and within a minute of a change to holdings or lots, for a symbol whose prices don't
  go back to its first lot yet. A symbol's first prices go back to its holding's first lot (30 days
  with no lots); after that the last 5 days are asked again, as a close can settle late.
- They go into the copy as `prices` rows, `{"symbol", "epochDay", "price", "currency"}`, under the
  symbol as the holding has it, in the currency the market quotes (pence are turned into pounds).
  They are one change by `server`, logged and heard like any other.
- A symbol no source knows is asked again the next day. An archived holding is filled once.
- `GET /prices?symbol=VAS.AX&from=&to=`: 200 `{"symbol", "prices": [{"day", "epochDay", "price",
  "currency"}]}` from the wallet's copy, the last year by default.

## Laptop page

The sync server serves a page at its address ending in `/xrnwal/`, shown in the xrnhub window as
Wallet. It works on the copy the phone syncs, with the phone's own rules for every figure and every
change, and follows the phone's look: its dark and light palettes (as the system has them, or as
chosen on this laptop), the accent and the expense and income colours from the synced settings,
MiSans and the phone's icons. Where one of those colours, or a tag's, is the colour of words it is
darkened (light) or lightened (dark) just until they read, 4.5 to 1 (`web/lib/colour.js`); rings,
bars and icons keep it as picked. Wide windows get a side bar and two columns; narrow ones a bar at the
foot and one column. Since 0.2.0 it has every page of the phone's but those that only make sense on
a phone (below).

- **Sign-in:** the sync login, which sets the cookie the other home-server pages share. In the
  xrnhub window the window's device login signs it in, with no form.
- **Home:** a week, month or year (accounting months and the first day of the week as set), with
  previous and next, a picker that dims empty periods, and This month; the default ledger or any other,
  or every ledger (docs/default-ledger.md); Expenses, Income and Balance in the card style chosen, with
  Balance Carryover; the budget card with the next recurring expense; the open checklists; the bills
  by day with each day's totals, Today with nothing yet, and Upcoming: the recurring bills of the
  next seven days. Search over the ledger Home shows, and the Filter from it. ← → step the period, T goes to
  today's, F opens the Filter, `/` searches.
- **Calendar:** the accounting month's grid with each day's expense and income, the month's figures,
  and the day picked with its bills and +. Arrows move the day, PageUp, PageDown, `[` and `]` the
  month, T today; Enter or a double click adds a bill on the day.
- **Filter:** words (comma separated, as the phone matches them), bill type, category, ledger,
  account, tags, amount (typed or the phone's ranges) and time, with Records, Expenses and Income
  over the bills found. Other pages open it with a query in its address.
- **Add / edit bill:** everything the phone's page has: templates (tiles to use, save, edit,
  arrange and delete), splitting in place, the category grid with subcategories, the account card with balances and New account, tags (made in place),
  Counted in the budget, a photo (from a file, dropped or pasted; shrunk and sent as the phone sends
  its own), a note with recommendations, the date picker and typed time with the day's other bills'
  times and Same time as last, the currency and its ≈ base estimate, the keypad with + − × ÷, a
  transfer's accounts, swap (the currency moving with it) and fee, the ledger, Add again today and
  Delete with Undo. Enter saves, Ctrl+Enter saves and opens the next, Alt+1 to 3 switch the type,
  Escape or a click beside it closes (a bill holding something not saved asks first, however it is
  left: the window closing and Back too), `n` opens a new bill, and the number and operator keys type into the keypad.
  `#/bill/<id>` opens a bill over Home, which the laptop's search links to.
- **Reports:** week, month, year or any span, over every ledger or one, filtered by tags, ledgers and
  accounts; the trend line with its average (fitted or scrolled), each type's category ranking with
  its pie, a category's own bills, Spending pace, Daily spending with weekday averages, Income and
  expenses and Categories by month over twelve accounting months, Net Assets, and the ten largest
  bills. Charts answer the pointer and the arrow keys.
- **Analysis** (laptop only): a grid of the bills the Filter keeps, rows by category, top category,
  account, ledger, tag, person, tax label, shop or weekday, columns of weeks, accounting months,
  quarters, financial years (from the synced `fyStartMonth`) or years, each cell spending, income,
  net, the count or the average, shaded by size, with totals and each cell's change from the one
  before; in the column still going, from the same days of the one before
  (`docs/cases/same-days.json`), leaving out bills dated ahead. A split or shared bill counts by the allocation rule (`docs/cases/allocation.json`). A
  cell opens its bills; the grid and any bill list save as CSV. Saved views (the `views` table) keep
  a grid with its filters, at `#/analysis/<id>`; Duplicates lists bills that look entered twice,
  to merge (the one with the photo and note kept) or to keep apart on this laptop. Arrows move in
  the grid, Enter opens a cell, ← → move the columns off it, T comes back to today's. One row of
  controls stands over the grid: the span, menus for the columns and the figure, and Filter (F),
  which opens the Filter's choices and Search; folded, only the ones in use show.
- **Picking bills:** in Home's list, the Filter's results, the Calendar's day and an Analysis cell,
  Ctrl-click, Shift-click and Ctrl+A pick bills and Escape lets go; a bar then changes their
  category, tags, account, ledger, tax label or budget, moves their dates or deletes them, by the
  bill editor's own rules (a bill a change doesn't suit is skipped and counted), with one Undo.
- **Accounts:** Net Assets, Assets and Debts, the eye (kept on this laptop), Net Assets over twelve
  months, the accounts grouped with logos and foreign balances; making, changing, archiving,
  deleting and reordering accounts; Balance Correction and a correction's details; an account's
  history with transfers and corrections.
- **Budget:** the switch, the monthly amount, Rollover and its first month, and category budgets
  made, changed and deleted.
- **Mine:** the nickname and avatar, the all-time figures, and every tool: the Guide (the phone's
  text, with Analysis and without what only a phone does; its ticks stay in this browser), Templates,
  Savings Plan (the three
  types, deposits from a paying account, the schedule), Recurring Transactions (the phone's repeats,
  and the question about dates already past: link the bills there, add the missing ones or skip),
  My Ledgers, Category (in use and not, subcategories, icons, order), Tags, Checklist, Appearance,
  Reminders, Shops (learned from the banks' notices), Exchange Rate, Filter, Data synchronization
  (the server's copy and the earlier copies, which can be gone back to), Export Data and Import Data
  (the phone's CSV, both ways), Start of Month, Balance Carryover, Preference Settings, and
  Currencies and exchange rates (rates typed, the base changed as the phone changes it, Automatic and
  Manual, and each currency's page with its line over time).
- **Everywhere:** a right click (or the menu key) offers what a long press offers on the phone;
  rows reorder by dragging or with Alt and the arrows; N makes a new one on a list page; Enter and
  Escape answer every dialog; deleting has Undo where the phone has it.
- **Saving:** every change is one edit, which leaves the copy as the phone's own action would,
  cascades included (a ledger deleted takes its bills, their tags and its recurring rules). A bill
  saved changes only that bill, as the phone's Save would (a transfer has no
  category, the others no second account or fee; it is saved at the rate the editor worked out, the
day's or one typed, else a new currency takes its rate now; the amount
  fixed into an account in another currency is worked out again only when the amount, type,
  account or currency changed, or when the bill had none). A bill keeps its moment unless its date
  or time were changed; then it is in the laptop's zone. A new bill takes the moment the editor opened and the laptop's
  zone. A new row of any table takes an id by version 4's rule (Backups), and past every id the copy
  holds or names, so an id of a row that has gone but is still named is never given again. A copy
  that comes to hold what only version 4 has (a person, a tax label, a row of a new list, a new
  setting) is written as version 4 (`copyVersion`), and one with an archived ledger as version 5
  (docs/archived.md), so an app from before it refuses the copy rather than drop them; a copy's
  version is never lowered. Edits go out one at a time, each sending only what it changed (Sending changes):
  the rows it made, changed (only the fields changed) or deleted, and settings by key, with the moment
  it was made. The server merges them with what other devices changed meanwhile, and the page's copy
  is then the server's. A change to a bill deleted meanwhile is dropped and the page says it was
  deleted on another device. When the server can't say what came after the page's copy (410), the
  page reads the copy and does the same edit to it. What changes can't say (a field taken out of a
  row, a table taken away, a changed table left out of key order), a copy the server can't change row
  by row (409), and going back to an earlier copy go up whole with `If-Match` and `X-Base-Tag`, as the
  phone sends it; when another device wrote first, the page reads that copy and does the same edit
  to it, so it never writes over a newer copy. Everything the page doesn't edit, keys it doesn't know
  included, stays as it came.
- **Live:** while it is open and shown, the page hears each change another device makes (`GET
  /changes`) and shows it within moments, with no reload. What the owner is doing stays: an open
  bill keeps its form (its save sends only the fields changed in it), a scrolled page its place,
  picked bills those still there, a field being typed in its words; while a button is held or the
  keyboard is in a field the page can't draw back as it was, the page is drawn again once that is
  over. A bill open on the page that another device deleted closes, saying so. Hidden, the page
  asks nothing, and catches up when shown again. With the server away the foot of the rail says
  Offline until it answers again; a save then is refused in words, what was typed staying to be
  saved again. Nothing is kept to be sent later: the page only changes the server's copy.
- **People** (Backups) are kept out of the page's accounts, its pickers, lists and figures, and out
  of the accounts an imported file's rows can go to.
- **Read only:** a copy from a newer app (past version 5), one whose settings can't be read, or one with a whole
  number past 2^53 (which a browser can't keep exactly) is shown but never written.
- **Only on the phone:** the app lock, haptics, app icons, widgets, the language, reading the
  banks' notifications and their drafts, the camera, and backups to a file. The page updates the
  rates only when the phone hasn't for a day (docs/next.md part 2). The page never records a recurring
  rule's due bills by itself, so the phone and the page never both record the same one.
