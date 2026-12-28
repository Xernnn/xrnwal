package com.xern.xrnwal.ui

import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.material.icons.filled.SwapHoriz
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.PhotoCamera
import androidx.compose.ui.semantics.Role
import com.xern.xrnwal.data.AccountKind
import androidx.compose.material.icons.outlined.CreditCardOff
import androidx.compose.material.icons.outlined.AddBox
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.ui.window.DialogProperties
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.Animatable
import android.content.ActivityNotFoundException
import android.content.Context
import androidx.core.content.FileProvider
import com.xern.xrnwal.data.BillSplit
import com.xern.xrnwal.data.PhotoFiles
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Backspace
import androidx.compose.material.icons.automirrored.filled.Label
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material3.TextButton
import androidx.compose.material.icons.filled.DonutLarge
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Group
import androidx.compose.material.icons.automirrored.filled.CallSplit
import androidx.compose.material.icons.filled.SwapVert
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import com.xern.xrnwal.domain.MoneyFormat
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.ripple
import androidx.compose.runtime.*
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xern.xrnwal.data.Account
import com.xern.xrnwal.data.Bill
import com.xern.xrnwal.data.BillCsv
import com.xern.xrnwal.data.BillPage
import com.xern.xrnwal.data.BillTemplate
import com.xern.xrnwal.data.DraftState
import com.xern.xrnwal.data.billOf
import com.xern.xrnwal.data.newBillLedger
import com.xern.xrnwal.data.noteSuggestions
import com.xern.xrnwal.data.fill
import com.xern.xrnwal.data.baseEstimate
import com.xern.xrnwal.data.knownRate
import com.xern.xrnwal.data.TypedRate
import com.xern.xrnwal.data.timesOn
import com.xern.xrnwal.data.LastEntry
import com.xern.xrnwal.data.NextBill
import com.xern.xrnwal.data.sameTimeFor
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.outlined.BookmarkAdd
import androidx.compose.material.icons.outlined.History
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.BillWhole
import com.xern.xrnwal.data.Category
import com.xern.xrnwal.data.Snapshot
import com.xern.xrnwal.data.Tag
import com.xern.xrnwal.data.SplitForm
import com.xern.xrnwal.data.owedLabel
import com.xern.xrnwal.domain.Calculator
import com.xern.xrnwal.domain.Currencies
import com.xern.xrnwal.domain.Dates
import com.xern.xrnwal.domain.Money
import java.io.File
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Where the camera writes its full-size picture, through the app's FileProvider ("camera" in
 * res/xml/file_paths.xml), before [savePhoto] shrinks it into the photos folder.
 */
private fun cameraShot(context: Context): File =
    File(File(context.cacheDir, PhotoFiles.CAMERA_FOLDER).apply { mkdirs() }, "shot.jpg")

/**
 * Stores a shrunken JPEG, which keeps receipts readable while keeping backups a sensible size.
 * Encoding drops the original orientation tag, so the turn it describes is applied here.
 */
private fun savePhoto(context: Context, uri: Uri): String? = runCatching {
    val resolver = context.contentResolver
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
    val sample = PhotoFiles.sample(bounds.outWidth, bounds.outHeight)
    val decoded = resolver.openInputStream(uri)?.use {
        BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample })
    } ?: return@runCatching null
    val turn = when (resolver.openInputStream(uri)?.use { ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, 0) }) {
        ExifInterface.ORIENTATION_ROTATE_90 -> 90f
        ExifInterface.ORIENTATION_ROTATE_180 -> 180f
        ExifInterface.ORIENTATION_ROTATE_270 -> 270f
        else -> 0f
    }
    val scale = PhotoFiles.scale(decoded.width, decoded.height)
    val matrix = Matrix().apply {
        postScale(scale, scale)
        postRotate(turn)
    }
    val upright = Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true)
    val target = File(File(context.filesDir, "photos").apply { mkdirs() }, "${UUID.randomUUID()}.jpg")
    target.outputStream().use { upright.compress(Bitmap.CompressFormat.JPEG, 85, it) }
    target.absolutePath
}.getOrNull()

data class BillStart(val accountId: Long?, val currency: String)

/**
 * Where a new bill starts: on the account of the expense or income recorded last, [remembered], or,
 * before one has been, the account of the one entered most recently (the highest id; not the latest
 * date, which can be next month's rent or a recurring bill), or else the first open account. In that
 * account's currency, as picking it would set, or in [base] with no account: otherwise 20 typed for
 * a US card would leave it as A$20. An account archived since is passed over, and so are the bills of
 * archived ledgers.
 */
fun Snapshot.billStart(base: String, remembered: Long? = null): BillStart {
    fun open(id: Long?) = id?.let(accountById::get)?.takeUnless { it.archived }
    val entered = billsInUse.filter { it.accountId != null && it.type != BillType.TRANSFER && it.recurringId == null }.maxByOrNull { it.id }
    val account = open(remembered) ?: open(entered?.accountId) ?: accounts.firstOrNull { !it.archived }
    return BillStart(account?.id, account?.currency ?: base)
}

/** The bill page; after Save and next, an empty one in its place ([NextBill]). */
@Composable
fun BillEditScreen(id: Long, date: Long, initialType: Int, template: Long = 0, draftId: Long = 0, cents: Long = 0, code: String? = null, settle: Long = 0, sample: BillSplit? = null) {
    var next by remember { mutableStateOf<NextBill?>(null) }
    key(next) {
        val carried = next
        if (carried == null) {
            BillPageContent(id, date, initialType, template, draftId, cents, code, settle, sample, carried = null) { next = it }
        } else {
            BillPageContent(0, NO_DATE, carried.type, carried = carried) { next = it }
        }
    }
}

@Composable
private fun BillPageContent(
    id: Long,
    date: Long,
    initialType: Int,
    template: Long = 0,
    draftId: Long = 0,
    cents: Long = 0,
    code: String? = null,
    settle: Long = 0,
    sample: BillSplit? = null,
    carried: NextBill?,
    onNext: (NextBill) -> Unit,
) {
    val s = snap()
    // Android may have stopped the app behind this page and bring it back before the wallet has loaded.
    // Filled now, it would be a new, empty bill.
    if (s.ledgers.isEmpty()) return
    val settings = prefs()
    val f = fmt()
    val nav = LocalNav.current
    val repo = LocalRepo.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val ui = LocalAppUi.current
    val existing = remember { s.bills.firstOrNull { it.id == id } }
    val stored = remember { existing?.let { BillWhole(it, s.tagIdsOf(it.id), s.partsOf(it.id), s.sharesOf(it.id)) } }
    // A bill read from a bank's notice, which saving records. One the reader couldn't make out comes with
    // the amount picked for it.
    val notice = remember {
        s.drafts.firstOrNull { existing == null && it.id == draftId }
            ?.let { if (cents > 0 && code != null) it.copy(amountCents = cents, currency = code) else it }
    }
    // Settling up with a person (their page's Settle): the transfer that squares you, into or out of the
    // account a new bill starts on.
    val settling = remember {
        if (existing != null || settle == 0L) null
        else s.personById[settle]?.let { person ->
            s.settleUp(person, s.accountById[s.billStart(settings.baseCurrency, settings.lastAccountId).accountId], s.newBillLedger(ui.ledgerPick), System.currentTimeMillis())
        }
    }
    val opened = remember {
        existing ?: notice?.let { s.billOf(it, s.newBillLedger(ui.ledgerPick)) } ?: settling
    }
    // A new bill opened from a template (the app icon's menu) starts filled from it.
    val filled = remember { if (existing == null) s.templates.firstOrNull { it.id == template }?.let(s::fill) else null }

    // Its currency, when only an amount was handed over (a link from xrntool).
    val asked = code?.takeIf { cents > 0 && opened == null }

    var tab by remember { mutableIntStateOf(opened?.type ?: filled?.type ?: initialType) }
    var categoryId by remember { mutableStateOf(opened?.categoryId ?: filled?.categoryId) }
    // A new bill starts in the ledger Home shows, or the default one while it shows All ledgers
    // (docs/default-ledger.md); never in an archived ledger. One already in one shows it, and can be moved out.
    var ledgerId by remember { mutableLongStateOf(opened?.ledgerId ?: carried?.ledgerId ?: s.newBillLedger(ui.ledgerPick)) }
    val usable = s.accounts.filter { !it.archived }
    val start = remember { carried?.let { BillStart(it.accountId, it.currency) } ?: s.billStart(settings.baseCurrency, settings.lastAccountId) }
    var accountId by remember { mutableStateOf(if (opened != null) opened.accountId else filled?.accountId ?: start.accountId) }
    var toAccountId by remember { mutableStateOf(opened?.toAccountId ?: filled?.toAccountId) }
    var note by remember { mutableStateOf(opened?.note ?: filled?.note.orEmpty()) }
    var amount by remember { mutableStateOf(sample?.total ?: opened?.let { Calculator.format(Money.fromCents(it.amountCents)) } ?: filled?.amount ?: asked?.let { Calculator.format(Money.fromCents(cents)) } ?: "0") }
    var currency by remember { mutableStateOf(opened?.currency ?: filled?.currency ?: asked ?: start.currency) }
    var feeCents by remember { mutableLongStateOf(existing?.feeCents ?: filled?.feeCents ?: 0) }
    var photo by remember { mutableStateOf(existing?.photo) }
    var at by remember {
        mutableStateOf(
            opened?.dateTime
                ?: carried?.at
                ?: if (date != NO_DATE) LocalDate.ofEpochDay(date).atTime(LocalTime.now()) else LocalDateTime.now(),
        )
    }
    // The bill saved a moment ago, for the next part of the same receipt: one tap gives this one its
    // time, and a second puts back the page's own.
    val sameTime = remember { if (opened == null) ui.lastEntry.sameTimeFor(at, System.currentTimeMillis()) else null }
    var timeBefore by remember { mutableStateOf<LocalDateTime?>(null) }
    var tagIds by remember { mutableStateOf(if (existing != null) s.tagIdsOf(existing.id) else notice?.tags ?: filled?.tagIds.orEmpty()) }
    var inBudget by remember { mutableStateOf(opened?.inBudget ?: filled?.inBudget ?: true) }
    // Split over categories and shared with people (docs/next.md part 3). No split: one category.
    var split by remember { mutableStateOf(sample ?: existing?.let { BillSplit.of(s.partsOf(it.id)) }) }
    // A part or the total just chosen: the next digit starts its amount again rather than adding to it.
    var fresh by remember { mutableStateOf(false) }
    var shares by remember { mutableStateOf(existing?.let { SplitForm.startShares(s.sharesOf(it.id)) }.orEmpty()) }
    val paidByPerson = s.allocations.isPerson(accountId)
    // Its tax label (TaxChip.kt): a new bill's follows the category until one is picked by hand.
    var taxPicked by remember { mutableStateOf(existing != null) }
    var pickedTax by remember { mutableStateOf(existing?.taxId) }
    // The bill as stored, or as a swap of its accounts left it: saving keeps its rate and fixed amount where they still fit.
    var basis by remember { mutableStateOf(existing) }
    // The day [basis] was on, whose own rate holds only there, and a rate typed for this bill (data/Rates.kt editorRate).
    var basisDay by remember { mutableStateOf(existing?.date) }
    var typedRate by remember { mutableStateOf<TypedRate?>(null) }
    // Moves on as the server's rates come, so the rate and its estimate are worked out again.
    val rateVersion by repo.rates.version.collectAsState()
    val undo = LocalBillUndo.current
    val budgetTick = rememberTick()

    val tabs = rememberPagerState(initialPage = tab) { BillType.TRANSFER + 1 }
    LaunchedEffect(tabs) {
        snapshotFlow { tabs.currentPage }.collect { page ->
            val kept = SplitForm.switched(page, split, shares, s.allocations.isPerson(accountId), changed = page != tab)
            split = kept.split
            shares = kept.shares
            if (!kept.keepsPayer) {
                accountId = start.accountId
                s.accountOrPerson(start.accountId)?.let { currency = it.currency }
            }
            tab = page
        }
    }

    var dialog by remember { mutableStateOf<String?>(null) }
    // The page as it opened, or as a template tapped since filled it, and whether that was a new bill from
    // nothing: what leaving goes by (BillPage.changedFrom).
    var opening by remember { mutableStateOf<BillPage?>(null) }
    var blank by remember { mutableStateOf(opened == null && filled == null) }

    /** The split as it now is, the bill's amount with it. Down to one part, the bill is that category's again. */
    fun splitTo(next: BillSplit) {
        amount = next.total
        if (next.parts.size == 1 && (split?.parts?.size ?: 0) > 1) {
            categoryId = next.parts.single().categoryId
            split = null
        } else {
            split = next
        }
    }

    /** Ends the split, leaving the bill its largest part's category. */
    fun endSplit() {
        split?.let { open -> categoryId = open.parts[open.cents.indices.maxBy { open.cents[it] }].categoryId }
        split = null
        fresh = false
    }
    // The template being named or changed, and the one to delete.
    var sheet by remember { mutableStateOf<BillTemplate?>(null) }
    var deleting by remember { mutableStateOf<BillTemplate?>(null) }

    // A bill in another currency asks the server for its day's rates when the phone hasn't heard them.
    LaunchedEffect(currency, at.toLocalDate()) {
        if (currency != settings.baseCurrency) repo.rates.ensureDay(at.toLocalDate(), listOf(currency), s.rates.map { it.code })
    }

    /** Fills the page from [t], as [fill] checks it against the wallet; the date and photo stay the page's. */
    fun use(t: BillTemplate) {
        val page = s.fill(t)
        split = null
        shares = emptyList()
        tab = page.type
        page.categoryId?.let { categoryId = it }
        page.accountId?.let { accountId = it }
        if (page.type == BillType.TRANSFER) page.toAccountId?.let { toAccountId = it }
        amount = page.amount
        currency = page.currency
        feeCents = page.feeCents
        note = page.note
        inBudget = page.inBudget
        tagIds = page.tagIds
        basis = null
        opening = null
        blank = false
        scope.launch { tabs.scrollToPage(page.type) }
    }

    // Opened from the icon's menu as the app starts, the wallet may load after the page opens.
    var pendingTemplate by remember { mutableLongStateOf(if (existing == null && filled == null) template else 0) }
    LaunchedEffect(pendingTemplate, s.templates) {
        val wanted = s.templates.firstOrNull { it.id == pendingTemplate } ?: return@LaunchedEffect
        pendingTemplate = 0
        use(wanted)
    }

    // A photo still being shrunk is one attached.
    var attaching by remember { mutableStateOf(false) }
    fun attach(read: suspend () -> String?) {
        attaching = true
        scope.launch {
            try {
                photo = withContext(Dispatchers.IO) { read() } ?: photo
            } finally {
                attaching = false
            }
        }
    }

    val photoPicker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) attach { savePhoto(context, uri) }
    }
    // A receipt at the till: the camera's picture goes through the same shrink as one from the gallery.
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { taken ->
        attach {
            val shot = cameraShot(context)
            (if (taken && shot.length() > 0) savePhoto(context, Uri.fromFile(shot)) else null).also { shot.delete() }
        }
    }
    fun takePhoto() {
        val shot = cameraShot(context).apply { delete() }
        try {
            camera.launch(FileProvider.getUriForFile(context, "${context.packageName}.files", shot))
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(context, "No camera app", Toast.LENGTH_SHORT).show()
        }
    }

    val categories = s.categories.filter { it.type == tab && it.parentId == null && it.active }
    if (tab != BillType.TRANSFER && s.categoryById[categoryId]?.type != tab) categoryId = categories.firstOrNull()?.id
    // After the category is settled, so the chip shows its label from the first frame.
    val taxId = if (taxPicked) pickedTax else s.labelFor(categoryId)

    fun toast(text: String) = Toast.makeText(context, text, Toast.LENGTH_SHORT).show()

    // The page closes only after the write, so a second tap can arrive first and record the bill twice.
    var saving by remember { mutableStateOf(false) }

    /**
     * The rate the bill is saved at (docs/next.md part 2, "The editor's rate"): one typed for it, its
     * own while in its currency on its own day, else its day's from the server, else its own or the copy's.
     */
    fun billRate(): Double = repo.rates.billRate(currency, at.toLocalDate(), s::rate, typedRate, basis, basisDay)

    /** The page as a bill of [type], valued as it will be saved. */
    fun draft(type: Int, cents: Long): Bill = Bill(
        id = existing?.id ?: 0,
        ledgerId = ledgerId,
        type = type,
        categoryId = if (type == BillType.TRANSFER) null else categoryId,
        accountId = accountId,
        toAccountId = if (type == BillType.TRANSFER) toAccountId else null,
        amountCents = cents,
        currency = currency,
        rate = billRate(),
        feeCents = if (type == BillType.TRANSFER) feeCents else 0,
        note = note.trim(),
        photo = photo,
        atMillis = BillCsv.millisOf(at),
        inBudget = inBudget,
        recurringId = existing?.recurringId,
        taxId = if (type == BillType.TRANSFER) null else taxId,
    ).let { it.copy(toAmountCents = s.fixedAmount(it, before = basis)) }

    val entered = BillPage.of(
        draft(tab, 0), amount, tagIds, split, shares, paidByPerson,
        rate = typedRate?.takeIf { it.currency == currency && it.rate != existing?.rate }?.rate,
    )
    // A template leaves the photo as it was, so one attached before it still counts.
    val first = opening ?: entered.copy(bill = entered.bill.copy(photo = existing?.photo)).also { opening = it }
    val unsaved = !saving && (attaching || entered.changedFrom(first, blank))
    // Where to go once what was entered is let go; asked while it isn't null.
    var leaving by remember { mutableStateOf<(() -> Unit)?>(null) }

    /** Goes [to] another page, or back: first asking, when the bill holds something not saved. */
    fun leave(to: () -> Unit = { nav.leavePage() }) {
        if (unsaved) leaving = to else to()
    }
    BackHandler(enabled = unsaved) { leave() }

    /** Records the bill and closes the page, or, with [next], leaves an empty one for the receipt's next bill. */
    fun save(next: Boolean = false) {
        if (saving) return
        val cents = Calculator.cents(amount)
        if (cents == null && Calculator.evaluate(amount) != null) {
            toast("That amount is too large")
            return
        }
        if (cents == null || cents <= 0) {
            toast("Please enter the amount")
            return
        }
        if (tab == BillType.TRANSFER) {
            if (accountId == null || toAccountId == null) {
                toast("Please select an account")
                return
            }
            if (accountId == toAccountId) {
                toast("Choose two different accounts")
                return
            }
        }
        val open = split
        if (open != null && !open.fits) {
            toast(SplitForm.TOO_MUCH)
            return
        }
        val divided = SplitForm.split(tab, cents, categoryId, open?.entries().orEmpty())
        if (divided is SplitForm.Split.Problem) {
            toast(divided.message)
            return
        }
        val shared = SplitForm.shares(tab, cents, paidByPerson, shares)
        if (shared is SplitForm.Shares.Problem) {
            toast(shared.message)
            dialog = "share"
            return
        }
        val splitParts = (divided as SplitForm.Split.Saved).parts
        val sharedWith = (shared as SplitForm.Shares.Saved).shares
        val bill = draft(tab, cents).let { if (tab == BillType.TRANSFER) it else it.copy(categoryId = divided.categoryId) }
        saving = true
        scope.launch {
            if (notice != null) {
                val recorded = repo.recordDraftAs(notice, bill, tagIds, splitParts, sharedWith)
                if (recorded != null) undo.recorded(listOf(recorded)) else toast("Already recorded")
            } else {
                val page = BillWhole(bill, tagIds, splitParts, sharedWith)
                if (stored != null) repo.saveBill(page, opened = stored) else repo.saveBill(bill, tagIds, splitParts, sharedWith)
                repo.store.update { it.recorded(bill, new = existing == null) }
            }
            if (existing == null) ui.lastEntry = LastEntry(at, System.currentTimeMillis())
            if (next) {
                toast("Saved")
                onNext(NextBill.after(bill, at, carried))
            } else {
                nav.leavePage()
            }
        }
    }

    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .statusBarsPadding()
            .imePadding(),
    ) {
        Row(Modifier.fillMaxWidth().height(60.dp).padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton({ leave() }) { Icon(Icons.Filled.Close, "Close") }
            Spacer(Modifier.weight(1f))
            // A bill opens straight into this page, so what its details page offered is here: the
            // stored bill again for today, or gone, each with Undo on the page underneath.
            IconButton({
                // With no amount yet it is a template that asks for one. One that is there already opens to be changed.
                val kept = BillTemplate.of(draft(tab, (Calculator.cents(amount) ?: 0).coerceAtLeast(0)), tagIds, sort = 0)
                sheet = s.templates.firstOrNull { it.sameAs(kept) } ?: kept
            }) { Icon(Icons.Outlined.BookmarkAdd, "Save as template") }
            if (existing != null) {
                IconButton({
                    undo.copyToToday(existing, s.tagIdsOf(existing.id))
                    nav.leavePage()
                }) { Icon(Icons.Outlined.ContentCopy, "Add again today") }
                IconButton({
                    undo.delete(existing, s.tagIdsOf(existing.id))
                    nav.leavePage()
                }) { Icon(Icons.Outlined.Delete, "Delete", tint = Color(0xFFFF3B30)) }
            }
            if (notice != null && notice.state != DraftState.MATCHED) {
                Text(
                    "Not a bill",
                    Modifier
                        .clickable {
                            undo.close(notice, DraftState.TURNED_DOWN)
                            nav.leavePage()
                        }
                        .padding(12.dp),
                    color = Color(0xFFFF3B30),
                    style = MaterialTheme.typography.bodyLarge,
                )
            }
            Text(
                s.ledgerById[ledgerId]?.name ?: "No ledger",
                Modifier.clickable { dialog = "ledger" }.padding(12.dp),
                style = MaterialTheme.typography.bodyLarge,
            )
        }
        UnderlineTabs(listOf("Expenses", "Income", "Transfer"), tab, onSelect = { scope.launch { tabs.animateScrollToPage(it) } })
        if (existing == null && split == null && s.templates.isNotEmpty()) {
            TemplateRow(s.templates, onUse = ::use, onEdit = { sheet = it }, onArrange = { leave { nav.navigate("templates") } }, onDelete = { deleting = it })
        }
        HorizontalPager(tabs, Modifier.weight(1f).fillMaxWidth(), verticalAlignment = Alignment.Top) { page ->
            if (page == BillType.TRANSFER) {
                TransferForm(
                    from = s.accountOrPerson(accountId),
                    to = s.accountOrPerson(toAccountId),
                    onFrom = { dialog = "from" },
                    onTo = { dialog = "to" },
                    onSwap = {
                        // The currency and what was fixed go with the accounts (Snapshot.swapped).
                        val cents = Calculator.cents(amount)?.coerceAtLeast(0) ?: 0
                        val turned = s.swapped(draft(BillType.TRANSFER, cents))
                        accountId = turned.accountId
                        toAccountId = turned.toAccountId
                        if (turned.currency != currency) {
                            currency = turned.currency
                            if (cents > 0) amount = Calculator.format(Money.fromCents(turned.amountCents))
                            feeCents = turned.feeCents
                        }
                        basis = turned
                        basisDay = at.toLocalDate()
                    },
                )
            } else {
                // A split bill rings each part's category; a tap goes to that part, new when there is none.
                val open = split?.takeIf { page == tab }
                val ringed = if (open != null) open.parts.mapNotNull { s.topCategory(it.categoryId)?.id }.toSet()
                else setOfNotNull(categoryId?.let { s.topCategory(it)?.id })
                CategoryGrid(
                    categories = s.categories.filter { it.type == page && it.parentId == null && it.active },
                    selected = ringed,
                    showEdit = page == BillType.INCOME,
                    onEdit = { leave { nav.navigate("categories") } },
                ) { category ->
                    val subs = s.categories.any { it.parentId == category.id && it.active }
                    val now = split
                    if (now != null) {
                        val at = now.parts.indexOfFirst { s.topCategory(it.categoryId)?.id == category.id }
                        split = if (at >= 0) now.choose(at) else now.pick(category.id)
                        fresh = true
                        // A new part, or one tapped again, may be one of its subcategories.
                        if (subs && (at < 0 || at == now.chosen)) dialog = "sub"
                        return@CategoryGrid
                    }
                    categoryId = category.id
                    if (subs) dialog = "sub"
                }
            }
        }
        val chips = remember { List(7) { MutableInteractionSource() } }
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            // The chips on the left; the budget switch stays at the right edge.
            Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
                if (tab != BillType.TRANSFER) {
                    // Measured last, so a long name is what gets cut short, not the time beside Tags.
                    Box(
                        Modifier
                            .weight(1f, fill = false)
                            .widthIn(max = 200.dp)
                            .springPress(chips[0])
                            .clip(RoundedCornerShape(12.dp))
                            .background(MaterialTheme.colorScheme.primary)
                            .clickable(chips[0], ripple()) { dialog = "account" }
                            .padding(horizontal = 14.dp, vertical = 6.dp),
                    ) {
                        Text(
                            s.accountOrPerson(accountId)?.name?.trim() ?: "No account",
                            color = Color.Black,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    Spacer(Modifier.width(8.dp))
                }
                ChipIcon(Icons.AutoMirrored.Filled.Label, "Tags", lit = tagIds.isNotEmpty(), source = chips[1]) { dialog = "tags" }
                if (tab != BillType.TRANSFER) {
                    Spacer(Modifier.width(8.dp))
                    ChipIcon(Icons.AutoMirrored.Filled.CallSplit, "Split", lit = split != null, source = chips[5]) {
                        if (split != null) endSplit() else splitTo(BillSplit.start(categoryId, amount))
                    }
                }
                if (tab == BillType.EXPENSE && !paidByPerson) {
                    Spacer(Modifier.width(8.dp))
                    ChipIcon(Icons.Filled.Group, "Share", lit = shares.isNotEmpty(), source = chips[6]) { dialog = "share" }
                }
                if (tab != BillType.TRANSFER && s.taxKinds.isNotEmpty()) {
                    Spacer(Modifier.width(8.dp))
                    TaxChip(s.taxKinds.firstOrNull { it.id == taxId }?.name) { dialog = "tax" }
                }
                if (sameTime != null) {
                    Spacer(Modifier.width(8.dp))
                    val taken = at == sameTime
                    ChipIcon(
                        Icons.Outlined.History,
                        "Same time as last",
                        lit = taken,
                        source = chips[4],
                        text = if (sameTime.toLocalDate() == LocalDate.now()) Dates.time(sameTime) else Dates.full(sameTime),
                    ) {
                        if (taken) {
                            timeBefore?.let { at = it }
                        } else {
                            timeBefore = at
                            at = sameTime
                        }
                    }
                }
                if (tab == BillType.TRANSFER) {
                    Spacer(Modifier.width(8.dp))
                    Box(
                        Modifier
                            .springPress(chips[3])
                            .clip(RoundedCornerShape(12.dp))
                            .background(MaterialTheme.colorScheme.primary)
                            .clickable(chips[3], ripple()) { if (accountId == null) toast("Please select an account") else dialog = "fee" }
                            .padding(horizontal = 14.dp, vertical = 6.dp),
                    ) {
                        // In the bill's currency, which the fee is typed and kept in, not the paying account's.
                        Text(
                            if (feeCents == 0L) "Fee" else "Fee ${f.money(feeCents, currency)}",
                            color = Color.Black,
                            maxLines = 1,
                        )
                    }
                }
            }
            if (tab != BillType.TRANSFER) {
                Spacer(Modifier.width(8.dp))
                // An icon like the tag one, lit when the bill is left out, as tags light when set.
                ChipIcon(
                    Icons.Filled.DonutLarge,
                    if (inBudget) "Counted in the budget" else "Left out of the budget",
                    lit = !inBudget,
                    struck = !inBudget,
                    source = chips[2],
                ) {
                    budgetTick()
                    inBudget = !inBudget
                    toast(if (inBudget) "Counted in the budget" else "Left out of the budget")
                }
            }
        }
        if (settings.noteSuggestions && tab != BillType.TRANSFER) {
            val notes = remember(s, categoryId, note) { s.noteSuggestions(categoryId, note) }
            if (notes.isNotEmpty()) {
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    notes.forEach { Pill(it, false, Modifier.weight(1f, fill = false)) { note = it } }
                }
            }
        }
        Surface(
            color = MaterialTheme.colorScheme.surface,
            shape = RoundedCornerShape(topStart = 22.dp, topEnd = 22.dp),
        ) {
            // Margins, note box and keypad measured from the reference: 17 dp at the sides, a
            // 63 dp note box, 17 dp above the keys. What that saves goes to the categories.
            Column(Modifier.navigationBarsPadding().padding(horizontal = 17.dp, vertical = 10.dp)) {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .background(MaterialTheme.colorScheme.surfaceVariant)
                        .heightIn(min = 58.dp)
                        .padding(horizontal = 12.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    val preview = photo?.let { photoAt(it, 34.dp) }
                    if (preview == PhotoRead.Reading) {
                        Spacer(Modifier.size(34.dp))
                    } else if (preview is PhotoRead.Read) {
                        Image(
                            preview.image,
                            "Attached photo",
                            Modifier.size(34.dp).clip(RoundedCornerShape(6.dp)).clickable { dialog = "photo" },
                            contentScale = ContentScale.Crop,
                        )
                    } else {
                        Icon(
                            Icons.Outlined.PhotoCamera,
                            "Attach photo",
                            Modifier.size(28.dp).clickable { dialog = "source" },
                        )
                    }
                    // Camera | pencil, then the note, as the reference lays its note line out.
                    Box(Modifier.padding(start = 10.dp).width(1.dp).height(22.dp).background(MaterialTheme.colorScheme.outline))
                    Icon(Icons.Outlined.Edit, null, Modifier.padding(start = 10.dp).size(18.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                    BasicTextField(
                        value = note,
                        onValueChange = { note = it },
                        modifier = Modifier.weight(1f).padding(start = 6.dp, end = 12.dp).semantics { contentDescription = "Note" },
                        textStyle = MaterialTheme.typography.bodyMedium.copy(color = MaterialTheme.colorScheme.onSurface, fontSize = 16.sp),
                        cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
                        singleLine = true,
                        decorationBox = { inner ->
                            if (note.isEmpty()) Muted("Add a note")
                            inner()
                        },
                    )
                    val accent = MaterialTheme.colorScheme.primary
                    Column(horizontalAlignment = Alignment.End) {
                        // While split, a tap has the keypad type the total again, and a line says that it does.
                        val open = split
                        Box(
                            if (open == null) Modifier
                            else Modifier.selectable(open.chosen == null, role = Role.RadioButton) {
                                split = open.choose(null)
                                fresh = true
                            }.drawBehind {
                                if (open.chosen == null) drawLine(accent, Offset(0f, size.height), Offset(size.width, size.height), 2.dp.toPx())
                            },
                        ) { AmountText(amount, settings.moneyFormat) }
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            // What a foreign amount comes to in the base, at the rate the bill will be saved at;
                            // a tap shows that rate, to type another.
                            val own = typedRate?.currency == currency || basis?.currency == currency
                            val rate = if (rateVersion >= 0 && (own || s.knownRate(currency) != null)) billRate() else null
                            baseEstimate(amount, currency, settings.baseCurrency, rate)?.let {
                                Text(
                                    "≈ ${f.money(it)}",
                                    Modifier
                                        .padding(end = 8.dp)
                                        .clickable { dialog = "rate" }
                                        .semantics { contentDescription = "Rate" },
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    fontSize = 13.sp,
                                    maxLines = 1,
                                )
                            }
                            Text(
                                currency,
                                Modifier.clickable { dialog = "currency" },
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                fontSize = 13.sp,
                                textDecoration = TextDecoration.Underline,
                            )
                        }
                    }
                }
                split?.let { open ->
                    SplitStrip(
                        open,
                        onChoose = {
                            split = open.choose(it)
                            fresh = true
                        },
                        onRemove = {
                            splitTo(open.remove(it))
                            fresh = true
                        },
                    )
                }
                Spacer(Modifier.height(if (split == null) 17.dp else 8.dp))
                Keypad(
                    amount = split?.typing ?: amount,
                    fresh = fresh && split != null,
                    decimal = settings.moneyFormat.decimalChar,
                    dateLabel = if (at.toLocalDate() == LocalDate.now()) "Today" else Dates.short(at.toLocalDate()),
                    onAmount = { text ->
                        fresh = false
                        split?.let { splitTo(it.type(text)) } ?: run { amount = text }
                    },
                    onDate = { dialog = "date" },
                    onSave = { save() },
                    // For a new bill of one's own; one from a notice or Settle is a single payment.
                    onSaveNext = if (opened == null) ({ save(next = true) }) else null,
                )
            }
        }
    }

    sheet?.let { shown -> TemplateSheet(shown, onDismiss = { sheet = null }) }
    deleting?.let { gone -> DeleteTemplateDialog(gone) { deleting = null } }
    leaving?.let { go ->
        ConfirmDialog(
            if (existing != null) "Discard changes?" else "Discard this bill?",
            confirm = "Discard",
            onDismiss = { leaving = null },
        ) {
            leaving = null
            go()
        }
    }

    when (dialog) {
        "source" -> OptionDialog("Photo", listOf("Camera", "Gallery"), null, { it }, { dialog = null }) {
            dialog = null
            if (it == "Camera") takePhoto() else photoPicker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
        }
        "photo" -> PhotoDialog(photo, onDismiss = { dialog = null }) {
            photo = null
            dialog = null
        }
        "ledger" -> LedgerDialog(s.ledgersInUse, ledgerId, allowAll = false, onDismiss = { dialog = null }) {
            ledgerId = it
            dialog = null
        }
        "account", "from", "to" -> {
            val target = dialog
            val selectedId = if (target == "to") toAccountId else accountId
            AccountDialog(
                accounts = usable,
                allowNone = target == "account",
                onDismiss = { dialog = null },
                selected = selectedId,
                onCreate = { dialog = null; leave { nav.navigate("account/edit") } },
                // People pay only as "Paid by" on an expense; a transfer with one is settling up.
                people = when {
                    tab == BillType.EXPENSE -> s.people.filter { !it.archived || it.id == selectedId }
                    tab == BillType.TRANSFER -> s.people.filter { !it.archived || it.id == selectedId }
                    else -> emptyList()
                },
                peopleTitle = if (tab == BillType.TRANSFER) "People" else "Paid by",
            ) { picked ->
                when (target) {
                    "to" -> toAccountId = picked
                    else -> {
                        accountId = picked
                        s.accountOrPerson(picked)?.let { if (target == "from" || tab != BillType.TRANSFER) currency = it.currency }
                    }
                }
                dialog = null
            }
        }
        "share" -> SharePage(Calculator.cents(amount) ?: 0, currency, shares, onChange = { shares = it }) {
            shares = shares.filter { SplitForm.cents(it.amount) != 0L }
            dialog = null
        }
        "tags" -> TagDialog(s.tags, tagIds, onDismiss = { dialog = null }, onCreate = { dialog = null; leave { nav.navigate("tags") } }) {
            tagIds = it
            dialog = null
        }
        "tax" -> TaxLabelDialog(s.taxKindsInOrder(), taxId, onDismiss = { dialog = null }) {
            taxPicked = true
            pickedTax = it
            dialog = null
        }
        "currency" -> CurrencyDialog(onDismiss = { dialog = null }) {
            currency = it
            dialog = null
        }
        // The bill's own rate, typed: kept through a change of day, gone with a change of currency.
        "rate" -> InputDialog(
            "1 $currency in ${settings.baseCurrency}",
            rateInput(billRate()),
            numeric = true,
            below = if (typedRate?.currency == currency) {
                {
                    TextButton({
                        typedRate = null
                        dialog = null
                    }, Modifier.fillMaxWidth()) { Text("Day's rate") }
                }
            } else null,
            onDismiss = { dialog = null },
        ) { text ->
            parseRate(text)?.let { if (it != billRate()) typedRate = TypedRate(currency, it) }
            dialog = null
        }
        "date" -> DateTimeDialog(
            at,
            latest = LocalDate.now(),
            times = { day -> s.timesOn(day, ledgerId, except = existing?.id ?: 0) },
            onDismiss = { dialog = null },
        ) {
            at = it
            dialog = null
        }
        "fee" -> InputDialog(
            "Fee",
            initial = if (feeCents == 0L) "" else Calculator.format(Money.fromCents(feeCents)),
            numeric = true,
            onDismiss = { dialog = null },
        ) {
            feeCents = f.parse(it, currency) ?: 0
            dialog = null
        }
        "sub" -> {
            // The bill's own category, or while split the chosen part's.
            val now = split
            val held = if (now != null) now.chosen?.let { now.parts[it].categoryId } else categoryId
            val parent = s.topCategory(held)
            val options = listOfNotNull(parent) + s.categories.filter { it.parentId == parent?.id && it.active }
            OptionDialog(parent?.name ?: "Category", options, s.categoryById[held], { it.name }, { dialog = null }) {
                if (now != null) split = now.recategorise(it.id) else categoryId = it.id
                dialog = null
            }
        }
    }
}

/** The categories as the bill page shows them, four to a row; every one of [selected] is ringed (a split bill's parts). */
@Composable
internal fun CategoryGrid(
    categories: List<Category>,
    selected: Set<Long>,
    showEdit: Boolean,
    onEdit: () -> Unit,
    onPick: (Category) -> Unit,
) {
    val tick = rememberHaptic(android.view.HapticFeedbackConstants.CLOCK_TICK)
    LazyVerticalGrid(
        columns = GridCells.Fixed(4),
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 8.dp, end = 8.dp, top = 8.dp, bottom = 8.dp),
    ) {
        items(categories, key = { it.id }) { category ->
            val source = remember { MutableInteractionSource() }
            val chosen = category.id in selected
            val bounce = remember { Animatable(1f) }
            var wasChosen by remember { mutableStateOf(chosen) }
            LaunchedEffect(chosen) {
                // Only a change bounces: a page opening on its category stays still.
                if (chosen && !wasChosen) {
                    bounce.animateTo(1.14f, spring(stiffness = Spring.StiffnessHigh))
                    bounce.animateTo(1f, spring(dampingRatio = 0.35f, stiffness = Spring.StiffnessMedium))
                }
                wasChosen = chosen
            }
            val ring by animateColorAsState(
                if (chosen) MaterialTheme.colorScheme.primary else Color.Transparent,
                tween(160),
                label = "ring",
            )
            Column(
                Modifier
                    .clip(RoundedCornerShape(12.dp))
                    .clickable(source, null) { tick(); onPick(category) }
                    // Rows a little further apart than before, as the reference's are, now the keypad
                    // leaves the room.
                    .padding(vertical = 9.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Box(
                    Modifier
                        .springPress(source, depth = 0.88f)
                        .graphicsLayer { scaleX = bounce.value; scaleY = bounce.value }
                        .size(60.dp)
                        .clip(CircleShape)
                        .background(bubbleColour(category.icon))
                        .border(2.dp, ring, CircleShape),
                    contentAlignment = Alignment.Center,
                ) { Glyph(category.icon, 36.dp) }
                Text(
                    category.name,
                    Modifier.padding(top = 4.dp),
                    // Two lines are for two words. One word on two lines would break in the middle.
                    maxLines = if (' ' in category.name) 2 else 1,
                    overflow = TextOverflow.Ellipsis,
                    textAlign = TextAlign.Center,
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
        }
        if (showEdit) {
            item {
                Column(
                    Modifier.clip(RoundedCornerShape(12.dp)).clickable(onClick = onEdit).padding(vertical = 6.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Box(
                        Modifier.size(60.dp).clip(CircleShape).background(MaterialTheme.colorScheme.surface),
                        contentAlignment = Alignment.Center,
                    ) { Icon(Icons.Filled.Edit, null) }
                    Text("Edit", Modifier.padding(top = 4.dp), style = MaterialTheme.typography.bodyMedium)
                }
            }
        }
    }
}

private val SWAP_WIDTH = 64.dp

/**
 * A transfer as the reference lays it out: one card, the two accounts side by side, each a square
 * button (+ until one is chosen, then its logo, its name below), a swap between them. Labels,
 * buttons and names are each a row of their own, so the two sides stay level whatever is chosen.
 */
@Composable
private fun TransferForm(
    from: Account?,
    to: Account?,
    onFrom: () -> Unit,
    onTo: () -> Unit,
    onSwap: () -> Unit,
) {
    val tick = rememberTick()
    Column(Modifier.fillMaxSize().padding(horizontal = 17.dp, vertical = 20.dp)) {
        Panel {
            Column(Modifier.fillMaxWidth().padding(vertical = 22.dp)) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text("Payment account", Modifier.weight(1f), textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyLarge)
                    Spacer(Modifier.width(SWAP_WIDTH))
                    Text("Receive account", Modifier.weight(1f), textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyLarge)
                }
                Row(Modifier.fillMaxWidth().padding(top = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.weight(1f), contentAlignment = Alignment.Center) { TransferButton("Payment account", from, onFrom) }
                    val source = remember { MutableInteractionSource() }
                    Box(
                        Modifier
                            .width(SWAP_WIDTH)
                            .springPress(source, depth = 0.85f)
                            .clip(CircleShape)
                            .clickable(source, ripple()) { tick(); onSwap() }
                            .padding(vertical = 10.dp)
                            .semantics { contentDescription = "Swap accounts" },
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(Icons.Filled.SwapHoriz, null, Modifier.size(32.dp), tint = MaterialTheme.colorScheme.primary)
                    }
                    Box(Modifier.weight(1f), contentAlignment = Alignment.Center) { TransferButton("Receive account", to, onTo) }
                }
                if (from != null || to != null) {
                    Row(Modifier.fillMaxWidth().padding(top = 8.dp)) {
                        listOf(from, null, to).forEachIndexed { i, account ->
                            if (i == 1) {
                                Spacer(Modifier.width(SWAP_WIDTH))
                            } else {
                                Text(
                                    account?.name?.trim().orEmpty(),
                                    Modifier.weight(1f).padding(horizontal = 6.dp),
                                    textAlign = TextAlign.Center,
                                    style = MaterialTheme.typography.bodyMedium,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

/** One end of a transfer: a 54 dp square, as the reference's, with + until an account is chosen. */
@Composable
private fun TransferButton(label: String, account: Account?, onClick: () -> Unit) {
    val source = remember { MutableInteractionSource() }
    Box(
        Modifier
            .springPress(source, depth = 0.9f)
            .size(54.dp)
            .clip(RoundedCornerShape(16.dp))
            .background(if (account == null) Color.White else Color.Transparent)
            .clickable(source, ripple(), onClick = onClick)
            .semantics { contentDescription = account?.name?.trim() ?: "Choose the ${label.lowercase()}" },
        contentAlignment = Alignment.Center,
    ) {
        if (account == null) {
            Icon(Icons.Filled.Add, null, Modifier.size(28.dp), tint = Color.Black)
        } else {
            AccountBubble(account.name, account.icon, account.color, 54.dp)
        }
    }
}

private val KEY_GAP = 6.dp

// The reference's amount, measured on the phone: full size until it is 277 px wide, then smaller to stay
// that wide (both "1.234,5+6.789" and "123.456.789.012" came out 277 px). That is 111 dp at 2.5 px per dp.
// At full size its "12.345" is 180 x 47 px; 24 sp gives about 181 x 46 here (25 sp gave 189 x 48).
private val AMOUNT_WIDTH = 111.dp
private const val AMOUNT_LARGEST_SP = 24
private const val AMOUNT_SMALLEST_SP = 12

/** The largest whole size from [largest] down to [smallest] that [fits], or [smallest] when none does. */
internal fun fittingSize(largest: Int, smallest: Int, fits: (Int) -> Boolean): Int =
    (largest downTo smallest).firstOrNull(fits) ?: smallest

/**
 * The keypad's amount, grouped in threes as the reference shows it. It changes in place on each key, in
 * a single frame, as the reference's does (screen recording, 2026-11-15): sliding it half a line and
 * fading it read as a jump. A long amount gets smaller to keep the reference's width, measured before
 * it is drawn, so it never shows at one size and then another.
 */
@Composable
private fun AmountText(amount: String, format: MoneyFormat) {
    val shown = Calculator.display(amount, format.groupChar, format.decimalChar)
    val style = LocalTextStyle.current.merge(TextStyle(fontWeight = FontWeight.Bold, lineHeight = 28.sp))
    val measurer = rememberTextMeasurer()
    val room = with(LocalDensity.current) { AMOUNT_WIDTH.roundToPx() }
    val size = remember(shown, style, room) {
        fittingSize(AMOUNT_LARGEST_SP, AMOUNT_SMALLEST_SP) { sp ->
            measurer.measure(shown, style.copy(fontSize = sp.sp), maxLines = 1, softWrap = false).size.width <= room
        }
    }
    Text(shown, style = style.copy(fontSize = size.sp), maxLines = 1, softWrap = false)
}

/** A small square chip holding one icon; lit in the accent when it holds something other than the usual. */
@Composable
private fun ChipIcon(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    label: String,
    lit: Boolean,
    source: MutableInteractionSource,
    struck: Boolean = false,
    text: String? = null,
    onClick: () -> Unit,
) {
    val ink = if (lit) Color.Black else MaterialTheme.colorScheme.onSurface
    Row(
        Modifier
            .springPress(source)
            .clip(RoundedCornerShape(12.dp))
            .background(if (lit) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceVariant)
            .clickable(source, ripple(), onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 6.dp)
            .semantics(mergeDescendants = true) { contentDescription = label },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            icon,
            null,
            Modifier.size(20.dp).drawWithContent {
                drawContent()
                // Struck through, for "left out".
                if (struck) drawLine(ink, Offset(2f, size.height - 2f), Offset(size.width - 2f, 2f), strokeWidth = 2.dp.toPx(), cap = StrokeCap.Round)
            },
            tint = ink,
        )
        if (text != null) {
            Text(text, Modifier.padding(start = 6.dp), color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
        }
    }
}

@Composable
@OptIn(ExperimentalFoundationApi::class)
internal fun Keypad(
    amount: String,
    decimal: Char,
    dateLabel: String,
    onAmount: (String) -> Unit,
    onDate: () -> Unit,
    onSave: () -> Unit,
    /** Holding the save key, where there can be a next bill. */
    onSaveNext: (() -> Unit)? = null,
    /** The amount was only just chosen: a digit starts it again, an operator adds to it. */
    fresh: Boolean = false,
) {
    val settings = prefs()
    val view = LocalView.current
    fun tick() {
        if (!settings.hapticsOn) return
        view.performHapticFeedback(
            when (settings.hapticStrength) {
                0 -> android.view.HapticFeedbackConstants.CLOCK_TICK
                2 -> android.view.HapticFeedbackConstants.LONG_PRESS
                else -> android.view.HapticFeedbackConstants.KEYBOARD_TAP
            },
        )
    }
    fun press(key: Char) {
        tick()
        onAmount(Calculator.press(if (fresh && (key in '0'..'9' || key == '.')) "0" else amount, key))
    }
    val pending = Calculator.hasPendingSum(amount)
    fun sum() {
        tick()
        Calculator.evaluate(amount)?.let { onAmount(Calculator.format(it)) }
    }
    // The reference's keys, measured on the phone: 117 px tall and 15 px apart at its 2.5 px per dp
    // (display size set to density 400), so 46.8 dp and 6 dp.
    val height: Dp = 46.8.dp
    Column(verticalArrangement = Arrangement.spacedBy(KEY_GAP)) {
        Row(horizontalArrangement = Arrangement.spacedBy(KEY_GAP)) {
            "123".forEach { Key(it.toString(), Modifier.weight(1f), height) { press(it) } }
            Key(
                "",
                Modifier.weight(1f),
                height,
                icon = { Icon(Icons.AutoMirrored.Filled.Backspace, "Backspace") },
                onLongClick = {
                    tick()
                    onAmount("0")
                },
            ) {
                tick()
                onAmount(Calculator.backspace(amount))
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(KEY_GAP)) {
            "456".forEach { Key(it.toString(), Modifier.weight(1f), height) { press(it) } }
            Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(KEY_GAP)) {
                Key("+", Modifier.weight(1f), height) { press('+') }
                Key("×", Modifier.weight(1f), height) { press('×') }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(KEY_GAP)) {
            "789".forEach { Key(it.toString(), Modifier.weight(1f), height) { press(it) } }
            Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(KEY_GAP)) {
                Key("-", Modifier.weight(1f), height) { press('-') }
                Key("÷", Modifier.weight(1f), height) { press('÷') }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(KEY_GAP)) {
            Key(decimal.toString(), Modifier.weight(1f), height) { press('.') }
            Key("0", Modifier.weight(1f), height) { press('0') }
            Key(dateLabel, Modifier.weight(1f), height, onClick = onDate)
            Box(
                Modifier
                    .weight(1f)
                    .height(height)
                    .clip(RoundedCornerShape(10.dp))
                    .background(MaterialTheme.colorScheme.primary)
                    .combinedClickable(
                        onLongClickLabel = if (onSaveNext != null && !pending) "Save and next" else null,
                        onLongClick = onSaveNext?.let { next -> { if (pending) sum() else { tick(); next() } } },
                    ) {
                        if (pending) sum() else { tick(); onSave() }
                    }
                    .semantics { contentDescription = if (pending) "Equals" else "Save" },
                contentAlignment = Alignment.Center,
            ) {
                if (pending) {
                    Text("=", color = Color.Black, fontSize = 26.sp, fontWeight = FontWeight.Bold)
                } else {
                    Icon(Icons.Filled.Check, null, tint = Color.Black)
                }
            }
        }
    }
}

@Composable
@OptIn(ExperimentalFoundationApi::class)
private fun Key(
    label: String,
    modifier: Modifier,
    height: Dp,
    icon: (@Composable () -> Unit)? = null,
    onLongClick: (() -> Unit)? = null,
    onClick: () -> Unit,
) {
    val source = remember { MutableInteractionSource() }
    val scale = pressedScale(source)
    Box(
        modifier
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .height(height)
            .clip(RoundedCornerShape(12.dp))
            .background(MaterialTheme.colorScheme.surfaceVariant)
            .combinedClickable(source, ripple(), onClick = onClick, onLongClick = onLongClick),
        contentAlignment = Alignment.Center,
    ) {
        if (icon != null) icon() else Text(label, fontSize = if (label.length > 1) 16.sp else 21.sp, maxLines = 1)
    }
}

/**
 * Choosing an account: a page of roomy cards, grouped as the Accounts tab groups them, each with its
 * balance on a line of its own and the current one outlined, as the reference lays it out. A dialog
 * squeezed names and balances into one line ("CommonWea…$1.488,03").
 */
@Composable
fun AccountDialog(
    accounts: List<Account>,
    allowNone: Boolean,
    onDismiss: () -> Unit,
    selected: Long? = null,
    onCreate: (() -> Unit)? = null,
    people: List<Account> = emptyList(),
    peopleTitle: String = "People",
    onPick: (Long?) -> Unit,
) {
    val s = snap()
    val f = fmt()
    // Edge to edge, padded here: a dialog window that fits itself to the system bars starts below the
    // status bar but lays its content out a whole screen tall, so the foot fell off the bottom.
    AppDialog(onDismiss, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
            Column(Modifier.fillMaxSize().statusBarsPadding()) {
                Row(Modifier.fillMaxWidth().height(60.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onDismiss) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back") }
                    Text("Select Account", Modifier.weight(1f), textAlign = TextAlign.Center, style = MaterialTheme.typography.titleLarge)
                    if (onCreate != null) {
                        IconButton(onCreate) { Icon(Icons.Outlined.AddBox, "New account") }
                    } else {
                        Spacer(Modifier.size(48.dp))
                    }
                }
                Column(
                    Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    // The people after your accounts, under [peopleTitle]: "Paid by" on an expense.
                    val groups = accounts.groupBy { it.kind == AccountKind.CREDIT }.toSortedMap()
                        .map { (credit, group) -> (if (credit) "Credit Account" else "Savings Account") to group } +
                        listOfNotNull(people.takeIf { it.isNotEmpty() }?.let { peopleTitle to it })
                    groups.forEach { (title, group) ->
                        Muted(title, Modifier.padding(top = 8.dp, start = 4.dp))
                        group.forEach { account ->
                            val chosen = account.id == selected
                            val source = remember { MutableInteractionSource() }
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .springPress(source, depth = 0.97f)
                                    .clip(CardShape)
                                    .background(MaterialTheme.colorScheme.surface)
                                    .border(if (chosen) 2.dp else 0.dp, if (chosen) MaterialTheme.colorScheme.primary else Color.Transparent, CardShape)
                                    .clickable(source, ripple()) { onPick(account.id) }
                                    .padding(horizontal = 14.dp, vertical = 12.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                AccountBubble(account.name, account.icon, account.color, 48.dp)
                                Text(
                                    account.name.trim(),
                                    Modifier.padding(start = 14.dp).weight(1f),
                                    style = MaterialTheme.typography.bodyLarge,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Column(horizontalAlignment = Alignment.End) {
                                    val balance = s.balance(account)
                                    // A person's figure says who owes whom, as on their own page.
                                    val label = if (account.kind == AccountKind.PERSON) owedLabel(balance) else "Balance"
                                    val shown = if (account.kind == AccountKind.PERSON) kotlin.math.abs(balance) else balance
                                    Text(label, fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                    Text(f.money(shown, account.currency), style = MaterialTheme.typography.bodyLarge, maxLines = 1)
                                }
                            }
                        }
                    }
                    // In the list, after the last account, not pinned to the foot: on HyperOS this
                    // window lays out taller than the screen, and a pinned foot fell off the bottom.
                    if (allowNone) {
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .clip(CardShape)
                                .clickable { onPick(null) }
                                .padding(vertical = 18.dp),
                            horizontalArrangement = Arrangement.Center,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(Icons.Outlined.CreditCardOff, null, Modifier.size(18.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                            Text(
                                "Do not bind personal accounts",
                                Modifier.padding(start = 6.dp),
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                textDecoration = TextDecoration.Underline,
                            )
                        }
                    }
                    Spacer(Modifier.navigationBarsPadding().height(120.dp))
                }
            }
        }
    }
}

@Composable
fun TagDialog(tags: List<Tag>, selected: List<Long>, onDismiss: () -> Unit, onCreate: (() -> Unit)? = null, onDone: (List<Long>) -> Unit) {
    var chosen by remember { mutableStateOf(selected.toSet()) }
    DialogCard(onDismiss) {
        Box(Modifier.fillMaxWidth()) {
            Text("Tags", Modifier.align(Alignment.Center), style = MaterialTheme.typography.titleMedium)
            if (onCreate != null) {
                IconButton(onCreate, Modifier.align(Alignment.CenterEnd)) { Icon(Icons.Filled.Add, "New tag") }
            }
        }
        if (tags.isEmpty()) Muted("No tags yet", Modifier.padding(vertical = 14.dp))
        Column(Modifier.heightIn(max = 380.dp).verticalScroll(rememberScrollState())) {
            tags.forEach { tag ->
                val on = tag.id in chosen
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .clickable { chosen = if (on) chosen - tag.id else chosen + tag.id }
                        .padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    TagChip(tag.name, Color(tag.color))
                    Spacer(Modifier.weight(1f))
                    if (on) Icon(Icons.Filled.Check, null, tint = MaterialTheme.colorScheme.primary)
                }
            }
        }
        CancelConfirmRow(onDismiss) { onDone(chosen.toList()) }
    }
}

/**
 * The base currency plus the billing currencies set up in Currencies, for bills and accounts alike.
 * Any other has no rate, so each unit would count as one of the base.
 */
fun Snapshot.currencyChoices(base: String): List<String> = listOf(base) + rates.map { it.code }.filter { it != base }

@Composable
fun CurrencyDialog(onDismiss: () -> Unit, selected: String? = null, onPick: (String) -> Unit) {
    val s = snap()
    val settings = prefs()
    val options = s.currencyChoices(settings.baseCurrency)
    OptionDialog("Currency", options, selected, { "${Currencies.info(it).flag}  $it  ${Currencies.info(it).name}" }, onDismiss, onPick)
}

private sealed interface PhotoRead {
    data object Reading : PhotoRead
    data object Unreadable : PhotoRead
    class Read(val image: ImageBitmap) : PhotoRead
}

/** The photo at [path], read off the main thread: whole, or no larger than a square of [side] needs. */
@Composable
private fun photoAt(path: String, side: Dp? = null): PhotoRead {
    val pixels = side?.let { with(LocalDensity.current) { it.roundToPx() } }
    return produceState<PhotoRead>(PhotoRead.Reading, path, pixels) {
        value = withContext(Dispatchers.IO) {
            val options = BitmapFactory.Options()
            if (pixels != null) {
                options.inJustDecodeBounds = true
                BitmapFactory.decodeFile(path, options)
                options.inSampleSize = PhotoFiles.smallSample(options.outWidth, options.outHeight, pixels)
                options.inJustDecodeBounds = false
            }
            BitmapFactory.decodeFile(path, options)?.let { PhotoRead.Read(it.asImageBitmap()) } ?: PhotoRead.Unreadable
        }
    }.value
}

/** The attached photo, as large as the screen allows, with a way to take it off the bill. */
@Composable
private fun PhotoDialog(path: String?, onDismiss: () -> Unit, onRemove: () -> Unit) {
    val photo = path?.let { photoAt(it) } ?: PhotoRead.Unreadable
    DialogCard(onDismiss) {
        if (photo is PhotoRead.Read) {
            Image(photo.image, "Attached photo", Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)), contentScale = ContentScale.FillWidth)
        } else if (photo == PhotoRead.Unreadable) {
            Muted("The photo can't be read.")
        }
        Row(Modifier.fillMaxWidth().padding(top = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onRemove) { Text("Remove photo", color = Color(0xFFFF3B30)) }
            Spacer(Modifier.weight(1f))
            TextButton(onDismiss) { Text("Close") }
        }
    }
}

@Composable
fun AmountField(label: String, value: String, modifier: Modifier = Modifier, onChange: (String) -> Unit) {
    Column(modifier) {
        Muted(label, Modifier.padding(bottom = 4.dp))
        WalletField(value, onChange, Modifier.fillMaxWidth(), numeric = true)
    }
}
