package com.xern.xrnwal.ui

import android.widget.Toast
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AddBox
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xern.xrnwal.data.BillTemplate
import com.xern.xrnwal.data.named
import com.xern.xrnwal.data.templateIcon
import com.xern.xrnwal.data.templateLabel
import kotlinx.coroutines.launch

// Templates of everyday bills (data/Templates.kt): the row on the add page, the sheet that names one,
// and the page that puts them in order.

/** A template as it shows everywhere: its icon, its name, and its amount when it has one. */
@Composable
internal fun TemplateFace(template: BillTemplate) {
    val s = snap()
    val f = fmt()
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        Bubble(s.templateIcon(template), 48.dp)
        val name = s.templateLabel(template)
        Text(
            name,
            Modifier.padding(top = 4.dp),
            // Two lines are for two words, as under a category.
            maxLines = if (' ' in name) 2 else 1,
            overflow = TextOverflow.Ellipsis,
            textAlign = TextAlign.Center,
            fontSize = 13.sp,
            lineHeight = 16.sp,
        )
        if (template.amountCents > 0) {
            Text(
                f.money(template.amountCents, template.currency),
                Modifier.padding(top = 1.dp),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                fontSize = 12.sp,
                lineHeight = 15.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** The templates over the add page's categories. A tap fills the page; holding one offers what else can be done with it. */
@Composable
@OptIn(ExperimentalFoundationApi::class)
internal fun TemplateRow(
    templates: List<BillTemplate>,
    onUse: (BillTemplate) -> Unit,
    onEdit: (BillTemplate) -> Unit,
    onArrange: () -> Unit,
    onDelete: (BillTemplate) -> Unit,
) {
    val tick = rememberTick()
    LazyRow(
        Modifier.fillMaxWidth().padding(top = 8.dp),
        contentPadding = PaddingValues(horizontal = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        items(templates, key = { it.id }) { template ->
            val source = remember { MutableInteractionSource() }
            var menu by remember { mutableStateOf(false) }
            Box {
                Box(
                    Modifier
                        .width(80.dp)
                        .springPress(source)
                        .clip(RoundedCornerShape(12.dp))
                        .combinedClickable(source, null, onLongClick = { tick(); menu = true }) { onUse(template) }
                        .padding(horizontal = 3.dp, vertical = 4.dp),
                ) { TemplateFace(template) }
                DropdownMenu(menu, { menu = false }) {
                    DropdownMenuItem({ Text("Edit") }, { menu = false; onEdit(template) })
                    DropdownMenuItem({ Text("Arrange") }, { menu = false; onArrange() })
                    DropdownMenuItem({ Text("Delete", color = Color(0xFFFF3B30)) }, { menu = false; onDelete(template) })
                }
            }
        }
    }
}

/**
 * Names a template, new (id 0) or kept: its icon, which a tap changes, its name, which starts as what
 * it would be called anyway, and its amount, which can be left out for a price that changes.
 */
@Composable
internal fun TemplateSheet(template: BillTemplate, onDismiss: () -> Unit, onDelete: (() -> Unit)? = null) {
    val s = snap()
    val f = fmt()
    val repo = LocalRepo.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var icon by remember { mutableStateOf(s.templateIcon(template)) }
    var name by remember { mutableStateOf(s.templateLabel(template)) }
    var amount by remember { mutableStateOf(if (template.amountCents > 0) typedAmount(template.amountCents, f.format.decimalChar) else "") }
    var picking by remember { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }
    fun toast(text: String) = Toast.makeText(context, text, Toast.LENGTH_SHORT).show()

    fun save() {
        if (saving) return
        val cents = if (amount.isBlank()) 0L else f.parse(amount, template.currency)
        if (cents == null || cents < 0) {
            toast("Please enter the amount")
            return
        }
        saving = true
        scope.launch {
            if (repo.saveTemplate(s.named(template, name, icon, cents))) {
                toast("Template saved")
                onDismiss()
            } else {
                saving = false
                toast("Already a template")
            }
        }
    }

    DialogCard(onDismiss) {
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            Box(Modifier.clip(CircleShape).clickable { picking = true }.semantics { contentDescription = "Icon" }) { Bubble(icon, 72.dp) }
            Spacer(Modifier.height(16.dp))
            WalletField(name, { name = it }, Modifier.fillMaxWidth(), "Name")
            Spacer(Modifier.height(10.dp))
            WalletField(amount, { amount = it }, Modifier.fillMaxWidth(), "Amount (${template.currency})", numeric = true)
            PrimaryButton("Save", Modifier.fillMaxWidth().padding(top = 16.dp), onClick = ::save)
            if (onDelete != null) {
                Text(
                    "Delete",
                    Modifier.padding(top = 6.dp).clip(RoundedCornerShape(12.dp)).clickable(onClick = onDelete).padding(horizontal = 20.dp, vertical = 10.dp),
                    color = Color(0xFFFF3B30),
                    style = MaterialTheme.typography.bodyLarge,
                )
            }
        }
    }
    if (picking) {
        IconDialog(icon, onDismiss = { picking = false }) {
            icon = it
            picking = false
        }
    }
}

@Composable
internal fun DeleteTemplateDialog(template: BillTemplate, onDone: () -> Unit) {
    val repo = LocalRepo.current
    ConfirmDialog("Delete template", snap().templateLabel(template), onDismiss = onDone) {
        repo.deleteTemplate(template)
        onDone()
    }
}

/** Every template: drag to put them in order (the add page's row and the app icon's menu follow it), tap to change one. */
@Composable
fun TemplatesScreen() {
    val s = snap()
    val nav = LocalNav.current
    val repo = LocalRepo.current
    var sheet by remember { mutableStateOf<BillTemplate?>(null) }
    var deleting by remember { mutableStateOf<BillTemplate?>(null) }
    // Made from a bill: the add page's bookmark keeps what it holds.
    Page("Templates", actions = { IconButton({ nav.addBill() }) { Icon(Icons.Filled.AddBox, "New bill") } }) {
        if (s.templates.isEmpty()) {
            EmptyNote("No templates")
        } else {
            ScrollBody {
                ReorderGrid(s.templates, columns = 4, keyOf = { it.id }, onMove = repo::orderTemplates) { template ->
                    Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable { sheet = template }.padding(horizontal = 4.dp, vertical = 10.dp)) {
                        TemplateFace(template)
                    }
                }
            }
        }
    }
    sheet?.let { shown ->
        TemplateSheet(shown, onDismiss = { sheet = null }, onDelete = {
            sheet = null
            deleting = shown
        })
    }
    deleting?.let { gone -> DeleteTemplateDialog(gone) { deleting = null } }
}
