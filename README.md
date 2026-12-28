<p align="center">
  <img src="docs/icon.svg" width="72" height="72" alt="">
</p>

<h1 align="center">xrnwal</h1>

A local-first personal money tracker for Android: ledgers, accounts, categories, budgets, recurring
bills, savings plans, bills shared with people, holdings, reports, reminders, CSV and backup files, and
sync to a server of your own, which also serves the same wallet as a page for the laptop. Your data
lives on the phone. Only two things use the network: the sync, if you connect a server (each day's
exchange rates come with it), and the exchange-rate refresh, which sends the base currency code and
runs only when you press the refresh button.

Kotlin and Jetpack Compose, with Room for storage. Minimum Android 8.0. Version 2.6.0 (build 38).
Laid out and working like the money app it replaced, in its own code and with its own artwork; see
[where it differs](#where-it-differs-from-money-manager). It was called xrnwallet
(`com.xern.xrnwallet`) until 0.6.0; its backup files restore as they are.

## Screenshots

Drawn without a phone from the made-up wallet in `ui/Previews.kt` (fourteen months of a student
with a job), and the widgets from the made-up month in `ui/WidgetPreviews.kt`, with
`android preview render`, at phone size.

| Home | Reports | Reports, further down |
| --- | --- | --- |
| ![Home: the month's expenses, income and balance, the budget ring and the bills by day](docs/screenshots/home.png) | ![Reports: the month's trend against its average](docs/screenshots/reports.png) | ![Reports: spending pace and daily spending](docs/screenshots/reports-charts.png) |
| The month's figures, the budget ring, the next recurring bill, and the bills by day. | The trend against its average, fitted to the card. | Spending pace against last month and the budget, and the month day by day. |

| Categories | Twelve months | Add a bill |
| --- | --- | --- |
| ![Reports: categories ranked as a pie and rows](docs/screenshots/reports-categories.png) | ![Reports: twelve months of income and expenses, and of categories](docs/screenshots/reports-months.png) | ![The add page: categories, the account, the amount and the keypad](docs/screenshots/add-bill.png) |
| Categories ranked, each row opening its bills. | Twelve months of income against expenses, and of the largest categories. | Templates, categories, the account, and a keypad that adds up sums. |

| Accounts | Calendar | Light |
| --- | --- | --- |
| ![Accounts: net assets as a ticket and as a chart, and the accounts by type](docs/screenshots/accounts.png) | ![Calendar: each day's totals](docs/screenshots/calendar.png) | ![Home in the light theme](docs/screenshots/home-light.png) |
| Net assets, now and by month, then each account by type. | Each day's expenses and income, and the chosen day's bills. | Home in the light theme. |

| Splitting a bill | Bills to confirm | Guide |
| --- | --- | --- |
| ![The add page with a receipt split over Food, Daily necessities and Drink, the first keeping the rest](docs/screenshots/split-bill.png) | ![Home with four bills to confirm, drafted from bank notices](docs/screenshots/to-confirm.png) | ![The Guide: a search box and short pages by topic](docs/screenshots/guide.png) |
| One receipt over three categories; the first keeps the rest. | Drafts from the banks' notices, each recorded with ✓. | Short pages on every feature. |

| Widgets | Widgets, dark mode | Running ahead |
| --- | --- | --- |
| ![Today's spending in a ring and the month's against its budget, in a pale olive](docs/screenshots/widgets-light.png) | ![The same widgets in a deep olive, as the phone in dark mode shows them](docs/screenshots/widgets-dark.png) | ![The widgets against a smaller budget, the spending that runs ahead in cream](docs/screenshots/widgets-ahead.png) |
| Today against what the day may spend; the month against its budget, the mark at today. | They follow the phone's dark mode. | Over what today may spend, and the month ahead of its days. |

## What it does

- **Bills:** expenses, income and transfers between accounts, with fees, tags, notes, photos and
  future dates. The keypad adds up sums as you type. Tap a bill to change it, or hold it to edit it,
  add it again today or delete it; Undo brings a deleted bill back for a few seconds. A new bill
  starts on the account the last one was recorded on. Save an everyday bill as a template with a
  name and an icon ("Coffee", $5.50, Everyday, Food) and its tile fills the add page with one tap,
  as does the app icon's long-press menu. A receipt over several categories is split in place: pick
  a second category, type its part, and the first keeps the rest. Closing a half-typed bill asks
  first. A photo comes from the camera or the gallery. A bill in another currency shows what it
  comes to in the base as it is typed ("≈ A$97.71" under ₫1.700.000). The time's minutes turn by
  quarters, and the other bills of the day are one tap away ("12:41 · Coles"), for a receipt entered
  as a bill per category; for a few minutes after a bill is saved, the next one also offers its time
  beside Tags. Holding ✓ saves and stays, for the receipt's next bill.
- **Guide:** in Mine, illustrated chapters from the first bill to the deepest settings, each step with
  the page it tells of one tap away, and a searchable list of everything the app can do.
- **People:** a bill shared with others counts only your own part as spending, split evenly or by
  amounts, and one somebody else paid is still yours, owed to them. Accounts shows who owes whom, and
  Settle on a person's page fills in the transfer that makes you even.
- **Bank notices:** the notification CommBank, Westpac, Revolut, Vietcombank, Google Wallet or another
  app of your choice shows for a purchase becomes a bill to confirm: one tap on "Food ✓" in xrnwal's own
  notification, or on Home. Amount, shop, account, card and currency are read on the phone, in English
  and Vietnamese, and nothing read leaves it. A shop remembers its category, and after three unchanged
  bills can record by itself. A purchase told by two apps, typed by hand, or due from a recurring bill
  stays one bill ([docs/bank-notices.md](docs/bank-notices.md)).
- **Home and Calendar:** expenses, income and balance for one ledger or all of them, by week, month,
  year or a range of your own, with search, a budget card and checklists. Under Today, Upcoming
  lists what recurring bills record in the next seven days, with their total, and the budget card
  names the soonest expense among them ("Rent in 3 days"). Calendar shows each day's
  totals. Months follow your start of month, a year is twelve of them, and future bills count only
  with Include future bills on, here, in Reports and on the widgets alike.
- **Reports:** by week, month, year or range, with a filter by tag, ledger and account. A trend line
  against its average, fitted to the card or scrolling, read by touch; spending pace against the
  period before and the budget; daily spending as a shaded calendar with the average per weekday;
  twelve months of income, expenses and net, of the five largest categories and of net assets;
  categories ranked as a pie and rows, each row opening its bills; and the ten largest bills.
- **Accounts:** each balance in its own currency, converted for net assets, net assets
  at the end of each of the last twelve months, and an eye that hides the amounts, here and on
  Home, Calendar and Reports.
  On an account's page a transfer reads as money in or out of that account, in its currency, the
  fee on the paying side. Balance Correction (or editing Current balance) records the real
  balance as a correction in the account's history, and the balance counts from it; deleting it
  undoes it. An account named after a known bank or wallet shows that brand's logo.
- **Holdings:** shares, funds, coins, gold or anything you value yourself, with each purchase and sale,
  what it gained and what it is worth now, counted in Net Assets. With a server, listed ones take each
  day's closing price.
- **Subscriptions and tax:** the app notices what is paid again and again; say which are subscriptions
  and it adds them up per month and per year and says when one goes up. Bills can carry a tax label,
  and Tax pack gathers a financial year's labelled bills and says which receipts are missing. Reports,
  Filter and Export take a financial year too.
- **Welcome:** a fresh install opens on three first steps (add an account, a first bill, a budget),
  each ticked once done, plus importing from another app or restoring a backup.
- **Planning:** a monthly budget, with Rollover carrying a month's rest (or overspend) into the
  next, and budgets per category, recurring bills that record themselves
  (and ask what to do about dates already past), and savings plans that are fixed, growing or open,
  each deposit moving money from the account it is paid from into the plan's. A plan can be changed
  once begun, and a deposit deleted, with Undo.
- **Currencies:** a base currency, others with their rates, and a converter. Rates come each day from
  your own sync server, unless you type one; each currency has its line over time. A bill takes the
  rate of its own day and keeps it, so history doesn't move when rates change.
- **Made to fit:** ledgers (one that is finished can be archived, and then counts only on its own
  page), categories and subcategories, tags, light and dark with colour accents, your own start of
  month, number formats, reminders that ring on the minute (their page says when notifications,
  Autostart or battery optimisation would stop one) and eight icon colours.
- **Widgets:** Today, two by two, a ring for how much of what today may spend is gone; and Month,
  four by two, the month's spending over a bar against its budget (or its income) with a mark at how
  far through the month today is. Spending that runs ahead is drawn in the widget's ink, and
  spending over the budget as a red line across the bar, as long as the share it is over by (a fifth
  over, a fifth of the bar), which turns the Today ring red too. Both take the tile's olive, pale in
  light mode and deep in dark, have a + for a new bill, turn to the new day at midnight, and are
  drawn again at their new size when stretched.
- **Control centre:** a New bill tile, which asks for the app's lock first when one is set.
- **Lock:** a PIN of 4 to 8 digits, a pattern or biometrics. After five wrong tries it waits 30
  seconds, twice as long after each further miss. While a lock is set, widgets show dots instead of
  amounts and empty charts, and Recents keeps no picture of the app.
- **Files:** CSV export and import, in its own format or a general template, and backup files that
  hold everything but the app lock and this phone's view, photos included.

Every gesture has a button that does the same, and no bill is ever deleted by a swipe.

## Sync

Optional. The phone sends each change by itself, about a second after it is made: only the fields it
changed, with the time they were changed (bill photos go up one by one beside it). The server merges
them with other devices' changes, and while the app is open it hears theirs within a second or two; in
the background it checks every 6 hours. Changes made offline wait and go up in order. A password the
server turns down isn't sent again until you enter it under Sign in again. It uses the shared sync
login of the owner's other apps, or a device login of its own (`xrndev_…`), which replaces the
password on the phone once pasted under Device login.

Nothing asks which copy to keep. Edits to different fields of a bill both stay, the later edit of one
field wins, and a deleted bill stays deleted. A new phone takes the server's copy, and bills of its own
that the server lacks are filed under Earlier copies first. The server keeps every copy it replaces
whole, the last 20 and the first of each day for 60 days, so Earlier copies can undo a choice.
[docs/feature-spec.md](docs/feature-spec.md#sync) has the full table of cases.

The app lock and this phone's view (the ledger shown, hidden amounts, the account a new bill starts
on) never leave the phone: taking the server's copy, or restoring a backup file, keeps this phone's
own. Home, Reports and Search open on the default ledger, the first in use, and a ledger picked goes
back to it on another tab or when the app is opened anew
([docs/default-ledger.md](docs/default-ledger.md)). The login is stored encrypted with a key in the
phone's keystore, and the release build only accepts `https://` addresses.

## Build and test

```sh
./gradlew :app:testDebugUnitTest      # 518 unit tests
ANDROID_USER_HOME=$HOME/.android ./gradlew :app:assembleRelease   # app/build/outputs/apk/release/app-release.apk
adb install -r app/build/outputs/apk/release/app-release.apk
ANDROID_USER_HOME=$HOME/.android ./gradlew :app:assembleDebug     # app/build/outputs/apk/debug/app-debug.apk
android preview render "?:app" --fqn=com.xern.xrnwal.ui.PreviewsKt.ReportsMonthPreview
```

The unit tests cover adding bills and sums, dates, the domain rules (balances, corrections, budgets,
recurring rules, currencies, split and shared bills, holdings, tax labels), Reports' figures, CSV,
backup files, the sync engine and the phone's side of the server, the app lock, reminders, reading
banks' notices and matching them, the widgets' figures and the look's colours. CI
(`.github/workflows/ci.yml`) runs them with a debug build and lint, and the server and deploy tests
on Python 3.12 and 3.14, and the laptop page's tests in Node and Chrome, on every push to `main` and
every pull request.

The debug build's `ui/Previews.kt` draws Reports (every period and both chart looks), the add page,
Welcome, twelve months, the bank notices' pages, the category icons and the app tiles from made-up
bills, with no phone, through Google's `android` command.

Use the release build day to day. A debug build responds about three times slower, because Android
can't precompile it. Both are signed with the build machine's debug key, so either installs over the
other and keeps the app's data. That key isn't in the repo and must never be added to it. Build with
`ANDROID_USER_HOME=$HOME/.android`: without it, AGP 9 makes and uses a different debug key in
`~/.config/.android/`, and installing over the phone's copy fails as an incompatible update.

## Laptop page

| Home | Analysis |
| --- | --- |
| ![The laptop page's Home: the month's figures, the budget and the bills by day](docs/screenshots/laptop-home.png) | ![Analysis: spending by category down the side and by month along the top, shaded by size](docs/screenshots/laptop-analysis.png) |

Pictures from a throwaway server with a made-up wallet, in headless Chromium.

The sync server also serves a page for the laptop, at the server's address ending in `/xrnwal/`, and
in the xrnhub window as Wallet. It reads the copy the phone syncs, shows the same figures and changes
it as the phone would. It does everything the phone app does, except what only a phone can do, and
adds Analysis, which only it has:

- **Home:** a week, month or year, with Expenses, Income, Balance, the budget card, the open
  checklists, the bills by day and Upcoming; search and the Filter.
- **Calendar:** the accounting month's grid with each day's figures and its bills.
- **Bills:** the phone's add and edit page in full: templates, splitting, categories, the account card,
  tags, photos (from a file, dropped or pasted), notes, date and time with the day's other times, the
  currency, the keypad, transfers with swap and fee, and Add again today.
- **Reports:** the trend line, category rankings, Spending pace, Daily spending, Income and
  expenses, Categories by month, Net Assets and the ten largest bills, for a week, month, year or
  any span, filtered by tags, ledgers and accounts.
- **Analysis:** the bills in a grid, rows by category, account, ledger, tag, person, tax label, shop or
  weekday, columns by week, month, quarter or year, each cell opening its bills; saved views, CSV, and
  Duplicates, which finds bills that look entered twice.
- **Accounts:** net assets over time, people and what they owe; accounts made, changed, archived,
  corrected and reordered.
- **Budget:** the monthly and category budgets and Rollover, all editable.
- **Mine:** the Guide, holdings, subscriptions, tax labels and the tax pack, templates, savings plans,
  recurring bills, ledgers, categories, tags, checklists, reminders,
  shops, currencies and rates, the exchange rate, export and import (the phone's CSV), earlier
  copies, Start of Month, Balance Carryover, and every preference and colour.

On a laptop it adds keys for nearly everything (`n` a new bill, Ctrl+Enter save and next, arrows
through periods, days and charts, Enter and Escape in every dialog), right-click menus where the
phone has a long press, and drag to reorder. Bills picked with Ctrl or Shift are changed all at once.

Every change goes up by itself, as the phone's do, and what another device changes shows on the page
within moments, with no reload. A copy from a newer app is shown but not written. The page signs in with the
sync login (a cookie the other home-server pages share) or, in the xrnhub window, with the window's
device login. It never records a recurring bill by itself; the phone does that. Version 0.8.0.

```sh
node --test web/test/*.test.mjs        # the page's figures and edits, and its writes to a real server
node --test web/e2e/*.e2e.mjs          # every page in headless Chromium against the real server
node web/e2e/shots.mjs <folder>        # screenshots, dark and light, from a made-up wallet
                                       # (and shots-<area>.mjs for each part of the page)
```

The browser suite and the screenshots use Playwright's headless shell from `~/.cache/ms-playwright`,
or the Chromium named in `XRNWAL_CHROME`, with a throwaway profile.

## Sync server

`server/xrnwal-sync.py` keeps a copy of the wallet on a home server. It is one Python file, needing
only `bcrypt` beyond the standard library. Use Python 3.12 or newer, in a recent patch release: an
old one, like Ubuntu's 3.12.3, answers a malformed request with no HTTP status line, which the
server tests check for.

```sh
python3 -m unittest server/test_xrnwal_sync.py   # server tests
python3 -m unittest server/test_deploy.py        # deploy.sh against a made-up phone
server/deploy.sh [ssh-host]                      # install or update it (Termux, runit, Funnel)
```

In the app: Mine, Data synchronization, then the server's address ending in `/xrnwal`.

It keeps one JSON document per user (the backup format, without the app lock) and the bill photos,
behind HTTP Basic auth checked against the htpasswd users file shared with the other xrn sync
servers, or a device token (`Authorization: Bearer xrndev_…`): a login of one device's own, for
the services it uses, kept as a SHA-256 in `device-tokens.json` beside the users file and revoked
on its own. Every write needs `If-Match`, so a phone that never synced can't wipe the copy by
accident; `/versions` lists the earlier copies, every one of them even where a rollback made two
share a number, and `/health` answers without a login. A copy
that can't be read is moved aside, and the newest kept copy takes its place. Ten different wrong
passwords lock an address out for a while, but for the devices already signed in there. Behind a proxy that passes the path on, it answers under `/xrnwal`.

Devices can send just what they changed (`POST /changes`), which the server merges with the other
devices' changes field by field, and listen for changes (`GET /changes?wait=25`), which reach every
device listening as they are made. A log of what each version changed sits beside the earlier
copies, a file a day, for 30 days. The protocol is in `docs/feature-spec.md`, "Sending changes".

Once a day the server fetches every currency's exchange rate (`GET /rates`, `GET /rates/series`)
and the closing prices of the shares, funds and coins in each wallet, which it writes into the
wallet as changes of its own. These are the only requests it makes: the rate sources learn nothing
about the wallets, and the price sources learn which symbols are held, not how many. Start it with
`--no-fetch` to turn this off.

`deploy.sh` runs the server tests and the laptop page's tests first and changes nothing if they
fail; it installs the page (`web/`, without its tests) with the program. It runs the server as the
runit service `xrnwal-sync` on port 5237 from `~/xrnwal-sync` (data in `~/xrnwal-sync/data`, log in
`$PREFIX/var/log/sv/xrnwal-sync`) and publishes it under `/xrnwal` with Tailscale Funnel. Its run
script first calls `~/.local/bin/sv-guard`, the home server's guard that stops a copy of the program
left running after its supervisor died, so the deploy refuses to start without it. It ends by saying
what it did.

## Limits

- When two devices change the same field of a bill, only the later change is kept.
- English only; no voice entry.
- Biometric unlock and Recents on HyperOS haven't been tested ([docs/status.md](docs/status.md)).
- The bank and wallet logos in `res/drawable-nodpi/logo_*` (Investment apart) are their owners'
  trademarks, used only to label your own accounts. The app is not affiliated with any of them.

## Where it differs from Money Manager

xrnwal (then xrnwallet) replaced Money Manager (an Android expense tracker) on the owner's phone,
with every bill imported from its CSV export and the totals, balances and net assets matching. It
follows its screens, flows and words, without its mascot, notebook covers, key doodles or icons.

- **Added:** bills from banks' notifications; sync to your own server, a change at a time, with
  Earlier copies and Disconnect; the laptop page; shared bills and people; holdings; subscriptions;
  tax labels and the tax pack; Reports' spending pace, daily calendar and twelve-month charts; the
  budget switch on the add page; Upcoming on Home, and the soonest expense on the budget card;
  budget rollover; the base amount under a foreign one as it is typed.
- **Done differently:** a tap on a bill opens its editor (one tap, not two); swipes only turn pages
  and a bill is deleted by holding it; Balance Correction asks for the real balance and keeps a
  correction, where Money Manager only checks its stored balance; averages use calendar days, so a
  month with the daylight-saving change isn't a day short; net assets over time is a twelve-month
  line on Accounts and Reports, where Money Manager has its asset trend; templates (its Bookmarks)
  sit along the add page's top and in the app icon's menu, a tap filling the page; one font; five
  accent colours instead of whole themes; widgets of its own design.
- **Missing:** the other 12 languages, voice entry, Google Drive sync (replaced), and
  Rate, Share, Feedback, More Apps and Restore Purchase.

[docs/status.md](docs/status.md) has the full list, how the comparison was made, and what moving
across from its CSV export involves.

## Credits

- MiSans by Xiaomi, used under the MiSans font licence (free for commercial use when the software
  notes that it uses MiSans; the Mine page does). The font files are not covered by this repository's
  licence. https://hyperos.mi.com/font/en/ (see [docs/licenses/misans.txt](docs/licenses/misans.txt)).
- The phone app's numbers are a font of their own, `xrn_hand.ttf`, drawn for the xrn apps; MiSans
  itself is unchanged.
- The colour icons are drawn from Microsoft's [Fluent Emoji](https://github.com/microsoft/fluentui-emoji)
  (MIT licence, see [docs/licenses/fluentui-emoji.txt](docs/licenses/fluentui-emoji.txt));
  `tools/fluent_icons.py` makes them, and makes the ones a new emoji in the code needs.
- The bank and wallet logos are their owners' trademarks, used only to label your own accounts.

## Licence

MIT, see [LICENSE](LICENSE). The MiSans font files and the bank and wallet logos are not covered by it.

## Docs

- [Feature spec](docs/feature-spec.md): what every screen does.
- [Status](docs/status.md): what has been tested, and where the app differs from the spec's reference.
