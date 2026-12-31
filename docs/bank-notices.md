# Bills from bank notices

How xrnwal 1.7.0 turns a bank's notification into a bill.

## What it's for

Most purchases already reach the phone as a notification from the bank's own app. xrnwal reads that
notification and drafts the bill: amount, shop, account and time. One tap records it. Typing a bill
stays as it is, and a purchase that was also typed by hand is never counted twice.

**Done** means an ordinary day's card purchases are recorded with one tap each, and the month's total is
the same as if they had all been typed.

## What is read

Nothing is read until Notification access is given and an app is switched on. The listener drops every
other app's notifications by package name, before it looks at their text.

| App | Package | What it tells | Where its wording was seen |
| --- | --- | --- | --- |
| CommBank | `com.commbank.netbank` | Card purchases, money in | Its help page |
| Westpac | `org.westpac.bank` | Deposits, withdrawals, card purchases | Nowhere: the general rules only |
| Google Wallet | `com.google.android.apps.walletnfcrel` | Purchases made by tapping the phone, with the card's last digits | Other apps' tests |
| Revolut | `com.revolut.revolut` | Purchases, transfers, top-ups, refunds | Recorded notices ([sms-formats](https://github.com/zenmoney/sms-formats)) |
| Vietcombank | `com.VCB` | Every change of the balance, card purchases | The same |
| Wise | `com.transferwise.android` | Purchases, transfers | The same, purchases only |
| PayPal | `com.paypal.android.p2pmobile` | Payments | Nowhere: the general rules only |

Any other app on the phone can be added from the same page.

The banks don't publish their wording, and they can change it. So one general reader does the work, in
English and Vietnamese, with or without accents, and it has no pattern for any one bank. A notice with an
amount that can't be read is shown, not lost (Not read, below).

### The general reader

1. **No amount, no draft.** A notice without an amount of money is dropped and not kept: a sign-in code,
   an offer, a statement.
2. **One-time codes are dropped** even with an amount beside them ("code", "OTP", "verify", "passcode").
   What follows "Not you?" doesn't count, unless a code stands there.
3. **Which way the money went** comes from a sign on the amount ("-65,000 VND"), or else from words. Out:
   spend, spent, paid, purchase, payment to, sent, withdrawal, debit. In: received, deposit, paid you,
   credited, refund, and whatever was paid or sent "to your account" or "to you", unless you sent it
   yourself. A dash with a space after it is a sign only where no word says the money came in. Google
   Wallet's "with" and a card is out. Declined or failed anywhere means no
   bill. Reverted, cancelled, updated and on hold change an earlier one, which is the owner's to do: those go
   to Not read. Balance, limit, due, available, offer and earn mean no bill only where none of the
   words for a direction stands before them: "Paid $4.50 at Corner Coffee. Your balance is $120" is a
   purchase. "Số dư TK VCB 0123456789 -65,000 VND … Số dư 1,886,900 VND" is one too: the signed amount is
   what moved, the other is what is left. What a week, a month, a year or a budget came to is no bill
   where no shop is named ("You spent $2,310 in December", "$400 of your $500 budget"), nor is what is
   still to be paid ("Payment due: $250", "goes out tomorrow"). "Your scheduled payment of $50 was made"
   is one: it has gone out.
4. **The amount is the first one beside such a word.** CommBank's own example has two: "$15 spend at
   Sandwich Co. So far this month you've spent $40 on Food." The bill is $15. Abroad, Revolut adds the
   charge in brackets, "Paid €4.20 (A$7.10) at Café Lune": the one in the account's currency is the bill's.
5. **The shop** is what follows at, from or to, up to the end of the sentence, or the title when the
   title isn't the app's name (Google Wallet's title is the shop). A full stop after a single letter
   ("J. Smith Butcher") doesn't end it. Vietcombank has it after "Ref", behind its own numbers.
6. **The currency** is the code or symbol beside the amount: A$, US$, €, £, ₫, AUD. A bare $ or ¥ is the
   account's own currency.
   A card number, a time or a date just before it isn't the amount: "Card ending 1234 $12.50".
7. **The number** is read by its own marks, not by the app's Thousands Separator setting: the last mark
   with exactly two digits after it is the decimal. Đồng and yen have none, dinars three.
8. Both a direction and an amount make a draft. An amount without a direction goes to Not read, unless
   it is only a balance or a total.

The shop's name is tidied: "SQ *SANDWICH CO 0412 SYDNEY AU" becomes "Sandwich Co". Text from a notice is
cut to 80 characters and loses its control characters before it is stored or shown.

## Drafts

A draft is a bill that waits. It counts in no total, report, budget or widget, and isn't synced, until
it is recorded.

- **Time:** the notification's own, in the phone's time zone.
- **Account:** the one chosen for that app. Where a Google Wallet notice names a card ("•••• 1234"), the
  account chosen for that card.
- **Category, note, tags, budget switch:** what the shop had last time (Shops, below). Otherwise the
  category of the newest bill whose note is the shop's name, so bills already in the wallet teach it
  from the first day. Otherwise the category the notice names ("on Food"), where the wallet has one of
  that name. Otherwise none.
- **Ledger:** the one a new bill would get.
- **A currency the wallet has no rate for:** the draft waits with the currency in red, and a tap opens
  Currencies.

### One purchase, one bill

Each rule needs the same currency, the exact amount, and the same account or a bill on no account. A
notice whose account isn't known matches a bill on any.

| Case | What happens |
| --- | --- |
| The same notification is posted again, or read again from the shade | The same draft: the same words at the bank's same time, or within a minute |
| Google Wallet and the bank both tell of one purchase | One draft when they come within 10 minutes from different apps, or within 12 hours when both name the same shop, also when the first was recorded or turned down already. The bank's account and the cleaner shop name win |
| The same, but the card's account isn't known yet and the two shops' names are nothing alike | Two drafts |
| The same, abroad: Wallet in the shop's currency, the bank in dollars | One draft when the card is that bank's account, they come within 3 minutes, and the amounts are within 5% at today's rate. The bank's amount wins |
| The bill was typed by hand, on the same day or within 6 hours | No draft |
| It is typed by hand while the draft waits | The draft closes. Of two at that amount, the one the bill names, or else the nearest in time |
| A bill of that amount was typed the day before | A draft: yesterday's coffee isn't today's |
| One receipt was typed as several bills | Bills of one time and note count by their sum, or of one time with a note each |
| A recurring rule recorded it, or will | No draft within 3 days where the notice has the rule's name, or else on its own day only. A rule in another currency may be 5% off |
| A transfer between two accounts is already recorded (a top-up) | No draft for the money leaving, nor for it arriving, up to 24 hours apart |
| Two coffees at one price on one day, from the same app | Two drafts. One bill answers one notice only |

Where it can't be sure, the draft waits: one to turn down is better than a purchase that is missing. Names
are alike when one holds the other, as "Corner Coffee" and "CORNER COFFEE CO" do.

Drafts closed this way are listed under **Already in** on the Bank notices page for 30 days, each with
the bill it was matched to and a button to record it after all.

### A receipt in parts

A receipt is often entered as one bill per category. Recording less than the draft's amount leaves the
rest waiting, at the same time and shop and without that category: $50 at Coles, $30 recorded as Food,
$20 still to confirm.

## Screens

### Home

A card **To confirm** above Today, only while something waits, on the period holding today. Its header
has the count and total. Each draft is a bill row: category icon, category, shop and account, amount, time
(or the day, for an older one), and a ✓.

- **✓** records it as shown. Undo for a few seconds.
- **A draft without a category** has the icon of none, and its ✓ opens the category grid. Choosing one
  records it.
- **A tap** opens the add page filled in. Delete's place there reads **Not a bill**.
- **Holding** offers Edit, Already in, Not a bill, Copy wording.

More than five collapse to four and "2 more". **All** records every draft that has a category, with one
Undo. After a shop's third unchanged bill the card asks "Record by itself?", once. **Not read** shows how
many notices couldn't be read since that page was last open, so a bank that changes its wording is seen.

### The notification

One silent notification, updated as drafts come, so the phone doesn't ring twice for one purchase.
xrnfit passes on no silent ones, so the watch stays quiet too.

- One draft: "Sandwich Co  $15", with **Food ✓** and **Edit**. Without a category: **Edit** only.
- Several: "3 to confirm  $84", opening Home.
- A button's bill is confirmed with "Recorded" and Undo, for 20 seconds. One that recorded itself says so
  for a day.
- Swiped away, or seen on Home, it stays away until the next one, which is then shown by itself.
- With an app lock set it shows the count only, with no shop, amount or button, as the widgets do. Those
  that still say "Recorded" with a shop go when the lock is set.
- Undo does nothing once something else became of the bill or its draft.

### Mine → Bank notices

- **Notification access,** and **Notifications**, **Autostart** and **Battery** while one is off, each
  with its fix, as on Reminders. HyperOS turns Autostart off at every install, and then drops the
  listener.
- **Last read:** when a notice of one of the apps last came.
- **Apps:** those above that are on the phone, each with a switch and its account, found by name at first
  ("CommBank" → the account called CommBank). + adds any other.
- **Cards:** last four digits → account. One is added when a notice first names it. It gets its account
  when the bank tells of the same purchase, or from its first bill.
- **Notify:** Off, Silent, With sound.
- **Shops:** what was learned. Each has its name, category, the account a transfer is with, tags, the
  budget switch and Record by itself, with delete. A change is taken over by the bills that wait.
- **Not read:** notices that had an amount but no meaning. Each shows its text with the amounts as
  chips. A tap on one opens the add page with it. Once it is recorded with the shop as its note,
  **Copy wording** copies the text with every digit as 0 and the shop as SHOP, so a rule can be added
  without giving away a purchase.
- **Already in:** as above.
- **Hidden by Android:** shown only when it happens, and can still happen again (Missed notices, below).

## Shops

What a recorded draft teaches, by the shop's name as the notice wrote it: the name you gave it, the
type, category, tags, the budget switch, and for a transfer the account on the other side. So "Revolut"
in a CommBank notice can become a transfer to Revolut after the first time. Money to a name and money
from it are learned apart.

The last choice wins, but for the name: it is the first bill's, and changed on the Shops page, so a note
such as "with Jane" stays with its bill. A shop recorded under two or more categories in its last five bills, as a
supermarket is, counts as having none: its ✓ opens the grid with those first, and the notification has a
button for the two newest.

**Record by itself** is a switch on each shop, off at first and offered after three bills with nothing
changed. Such a bill is recorded as the notice arrives, and the notification says so with Undo. It waits
all the same when another app told of the same amount that day, since that may be this purchase.

## Where it's kept

| What | Where | How long |
| --- | --- | --- |
| Drafts | This phone only | Until recorded or turned down |
| A notice's text | This phone only, with its draft or under Not read | Deleted with the draft; Not read after 30 days |
| Already in: shop, amount and the bill, without the text | This phone only | 30 days |
| Which notices were dealt with: a hash, the amount, the time and the account | This phone only | 7 days |
| Apps, cards, Notify | This phone only, like the app lock | – |
| Shops | With the wallet: backups and the server's copy | Until deleted |

- A notice's text is in no backup file, server copy or log. It leaves the phone only when Android copies
  everything to a new one. Undo on a notification holds it as long as that notification is there.
- A recorded bill syncs as any bill does.
- Shops go into the copy as `shops`, left out while there are none, as `templates` are. Older apps
  ignore the key, so `BACKUP_VERSION` stays at 3.
- Taking the server's copy or restoring a file keeps the drafts. One whose category or account is gone
  loses only that, as when it is deleted. One whose bill isn't in that copy waits again, without its shop.
- Delete all data removes drafts, texts, hashes and shops.

## Missed notices

When the listener starts again after a reboot, an update or HyperOS stopping it, it reads what still
hangs in the notification shade. What was swiped away in between is missed and has to be typed. The page
shows when the last notice was read. One older than 7 days is left alone: by then it is forgotten whether
it was dealt with, and it would come back as a new bill.

Android 15 and later hide the text of a notification they take for a one-time code from every app like
this one, and a bare number of four digits or more is enough: "HARBOUR GROCER 0412 SYDNEY", "card ending
1234" and Google Wallet's "Visa •••• 1234" were all hidden on an Android 15 emulator. **Hidden by
Android** on the page says when that last happened. A computer can lift it for xrnwal, once, and updates
keep it:

```sh
adb shell cmd appops set --user 0 com.xern.xrnwal RECEIVE_SENSITIVE_NOTIFICATIONS allow
```

Android looks at that only as it connects the listener. So at the next hidden notice xrnwal has itself
connected again, and reads it from the shade.

## Trying it without a purchase

A debug build takes a notification posted from the shell as that of the app its tag names:

```sh
adb shell "cmd notification post -t CommBank com.commbank.netbank 'Paid \$5 at Corner Coffee'"
```

## Not in this version

- Notices that only change a bill: a petrol station's hold, a tip added later. The bill is edited by
  hand.
- Pairing money out of one bank with money into another as one transfer. Two drafts, until Shops learns
  it.
- Bank statements and bank APIs.
- SMS alerts.

## In the code

`domain/Notices.kt` reads a text, with no Android in it. `data/Drafts.kt` holds a draft against the wallet
and `data/Shops.kt` what a shop learned; `Repository.take` and the functions after it keep both in the
database, version 8. `work/NoticeListener.kt` hears the notifications, `work/DraftNotes.kt` shows the
app's own, and `ui/Notices.kt` has Home's card and the pages. `NoticesTest`, `DraftsTest` and
`NoticeListenerTest` have the rules above, each of "One purchase, one bill" in both orders.
