package com.xern.xrnwal.ui

import android.content.Intent
import android.net.Uri
import android.widget.Toast
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AddBox
import androidx.compose.material.icons.outlined.Receipt
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import com.xern.xrnwal.data.BillType
import com.xern.xrnwal.data.TaxKind
import com.xern.xrnwal.data.TaxPack
import com.xern.xrnwal.domain.Dates
import java.io.File
import java.time.LocalDate
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Tax labels (docs/next.md part 4): add, rename, reorder by holding and dragging, delete. */
@Composable
fun TaxLabelsScreen() {
    val s = snap()
    val repo = LocalRepo.current
    val scope = rememberCoroutineScope()
    var edit by remember { mutableStateOf<TaxKind?>(null) }
    var create by remember { mutableStateOf(false) }
    val kinds = s.taxKindsInOrder()
    Page(
        "Tax labels",
        actions = { IconButton({ create = true }) { Icon(Icons.Filled.AddBox, "New label") } },
    ) {
        ScrollBody {
            if (kinds.isEmpty()) EmptyNote("No tax labels yet")
            ReorderGrid(
                items = kinds,
                columns = 1,
                keyOf = { it.id },
                onMove = { order -> scope.launch { repo.tax.putTaxKinds(order.mapIndexed { i, kind -> kind.copy(sort = i) }) } },
            ) { kind ->
                Panel(Modifier.padding(vertical = 5.dp).clickable { edit = kind }) {
                    Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Outlined.Receipt, null, Modifier.size(22.dp), tint = MaterialTheme.colorScheme.primary)
                        Text(kind.name, Modifier.padding(start = 12.dp).weight(1f), style = MaterialTheme.typography.bodyLarge)
                        Muted(billCount(s.bills.count { it.taxId == kind.id }))
                    }
                }
            }
        }
    }
    if (create) TaxLabelEditor(null) { create = false }
    edit?.let { TaxLabelEditor(it) { edit = null } }
}

@Composable
private fun TaxLabelEditor(kind: TaxKind?, onDismiss: () -> Unit) {
    val s = snap()
    val repo = LocalRepo.current
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf(kind?.name.orEmpty()) }
    var confirm by remember { mutableStateOf(false) }
    DialogCard(onDismiss) {
        WalletField(name, { name = it }, Modifier.fillMaxWidth(), "Label name")
        Row(Modifier.fillMaxWidth().padding(top = 12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            if (kind != null) GhostButton("Delete", Modifier.weight(1f)) { confirm = true }
            PrimaryButton("Save", Modifier.weight(1f), enabled = name.isNotBlank()) {
                val base = kind ?: TaxKind(name = name, sort = (s.taxKinds.maxOfOrNull { it.sort } ?: -1) + 1)
                scope.launch { repo.saveTaxKind(base.copy(name = name.trim())) }
                onDismiss()
            }
        }
    }
    if (confirm && kind != null) {
        val bills = s.bills.count { it.taxId == kind.id }
        ConfirmDialog(
            "Delete ${kind.name}?",
            "It comes off ${billCount(bills)}. This cannot be undone.",
            onDismiss = { confirm = false },
        ) {
            confirm = false
            repo.deleteTaxKind(kind)
            onDismiss()
        }
    }
}

/**
 * A financial year's tax pack: each label's bills and total, the receipts missing, income by category,
 * and Save pack, which shares the CSV and the receipts' zip (data/TaxPack.kt).
 */
@Composable
fun TaxPackScreen() {
    val s = snap()
    val f = fmt()
    val nav = LocalNav.current
    val repo = LocalRepo.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val rules = prefs().periodRules
    var year by remember { mutableIntStateOf(rules.fyOf(LocalDate.now())) }
    val pack = remember(s, year, rules) { TaxPack.build(s, year, rules) { repo.photoFile(it).isFile } }
    var saving by remember { mutableStateOf(false) }

    fun save() {
        if (saving) return
        saving = true
        scope.launch {
            val files = runCatching {
                withContext(Dispatchers.IO) {
                    val folder = File(context.cacheDir, "exports").apply { mkdirs() }
                    val csv = folder.resolve("${pack.name}.csv").apply { writeText(TaxPack.csv(s, pack)) }
                    val zip = folder.resolve("${pack.name}.zip")
                    zip.delete()
                    if (pack.labels.any { label -> label.lines.any { it.receipt != null } }) {
                        zip.outputStream().use { TaxPack.zip(pack, it, repo::photoFile) }
                    }
                    listOf(csv, zip).filter { it.isFile }
                }
            }.getOrNull()
            saving = false
            if (files == null) {
                Toast.makeText(context, "Could not save the pack", Toast.LENGTH_SHORT).show()
                return@launch
            }
            val uris = ArrayList<Uri>(files.map { FileProvider.getUriForFile(context, "${context.packageName}.files", it) })
            val share = Intent(Intent.ACTION_SEND_MULTIPLE)
                .setType("*/*")
                .putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            context.startActivity(Intent.createChooser(share, pack.label))
        }
    }

    Page("Tax pack") {
        ScrollBody {
            ArrowHeader(pack.label, { year -= 1 }, { year += 1 })
            Panel {
                Row(Modifier.fillMaxWidth().padding(vertical = 14.dp)) {
                    PackFigure(pack.count.toString(), if (pack.count == 1) "Bill" else "Bills", Color.Unspecified, Modifier.weight(1f))
                    PackFigure(f.money(pack.income.sumOf { it.cents }), "Income", Color.Unspecified, Modifier.weight(1f))
                    if (pack.missing > 0) PackFigure(pack.missing.toString(), "No receipt", WARNING, Modifier.weight(1f))
                }
            }
            if (pack.labels.isEmpty()) EmptyNote("No labelled bills")
            pack.labels.forEach { label ->
                Panel {
                    Row(Modifier.fillMaxWidth().padding(start = 18.dp, end = 18.dp, top = 16.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(label.kind.name, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                        Text(f.money(label.total), style = MaterialTheme.typography.titleMedium)
                    }
                    label.lines.forEach { line ->
                        val bill = line.bill
                        Row(
                            Modifier.fillMaxWidth().clickable { nav.openBill(bill.id) }.padding(horizontal = 18.dp, vertical = 11.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Muted(Dates.short(bill.date), Modifier.width(68.dp), maxLines = 1)
                            Text(
                                bill.note.ifEmpty { s.categoryById[bill.categoryId]?.name.orEmpty() },
                                Modifier.weight(1f),
                                style = MaterialTheme.typography.bodyLarge,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            // An income isn't in the label's total; it reads as income does everywhere, +$.
                            if (bill.type == BillType.INCOME) {
                                Text(f.signed(bill.amountCents, bill.currency), Modifier.padding(start = 8.dp), color = f.incomeColor, style = MaterialTheme.typography.bodyLarge)
                            } else {
                                Text(f.money(bill.amountCents, bill.currency), Modifier.padding(start = 8.dp), style = MaterialTheme.typography.bodyLarge)
                            }
                            Box20 {
                                if (!bill.photo.isNullOrEmpty()) {
                                    Icon(Icons.Outlined.Receipt, "Receipt", Modifier.size(18.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                            }
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                }
            }
            if (pack.income.isNotEmpty()) {
                Panel {
                    Text("Income", Modifier.padding(start = 18.dp, end = 18.dp, top = 16.dp, bottom = 6.dp), style = MaterialTheme.typography.titleMedium)
                    pack.income.forEach { income ->
                        Row(Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 11.dp)) {
                            Text(income.name, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
                            Text(f.money(income.cents), color = f.incomeColor, style = MaterialTheme.typography.bodyLarge)
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                }
            }
            PrimaryButton("Save pack", Modifier.fillMaxWidth(), enabled = !saving && (pack.labels.isNotEmpty() || pack.income.isNotEmpty())) { save() }
        }
    }
}

@Composable
private fun Box20(content: @Composable () -> Unit) {
    androidx.compose.foundation.layout.Box(Modifier.padding(start = 8.dp).size(20.dp), contentAlignment = Alignment.Center) { content() }
}

@Composable
private fun PackFigure(value: String, label: String, color: Color, modifier: Modifier) {
    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
        Muted(label)
        Text(value, Modifier.padding(top = 2.dp), color = color, style = MaterialTheme.typography.bodyLarge)
    }
}

private val WARNING = Color(0xFFFF9500)
