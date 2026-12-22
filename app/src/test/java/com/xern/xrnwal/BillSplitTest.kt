package com.xern.xrnwal

import com.xern.xrnwal.data.BillPart
import com.xern.xrnwal.data.BillSplit
import com.xern.xrnwal.data.PartEntry
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Test

/** A split as it is typed: the rules the phone and the laptop page share (docs/cases/split-rest.json), and the keypad's side of them. */
class BillSplitTest {
    private fun pairs(list: JsonElement) = list.jsonArray.map { it.jsonArray.let { (id, cents) -> id.jsonPrimitive.long to cents.jsonPrimitive.long } }

    @Test
    fun everySharedCaseComesOutTheSame() {
        val cases = Json.parseToJsonElement(File("../docs/cases/split-rest.json").readText()).jsonObject["cases"]!!.jsonArray
        assertEquals(true, cases.size >= 9)
        for (case in cases) {
            var split: BillSplit? = null
            case.jsonObject["steps"]!!.jsonArray.forEachIndexed { i, element ->
                val step = element.jsonObject
                val said = step["do"]!!.jsonArray
                val now = split
                split = when (said[0].jsonPrimitive.content) {
                    "start" -> BillSplit.start(said[1].jsonPrimitive.long, said[2].jsonPrimitive.content)
                    "stored" -> BillSplit.of(pairs(said[1]).map { (id, cents) -> BillPart(1, id, cents) })
                    "pick" -> now!!.pick(said[1].jsonPrimitive.long)
                    "choose" -> now!!.choose(said[1].jsonPrimitive.intOrNull)
                    "type" -> now!!.type(said[1].jsonPrimitive.content)
                    "remove" -> now!!.remove(said[1].jsonPrimitive.int)
                    else -> error("no such step")
                }
                val out = split!!
                val at = "${case.jsonObject["name"]}, step ${i + 1}"
                assertEquals(at, step["total"]!!.jsonPrimitive.long, out.totalCents)
                assertEquals(at, pairs(step["parts"]!!), out.parts.mapIndexed { p, part -> part.categoryId to out.cents[p] })
                assertEquals(at, step["rest"]!!.jsonPrimitive.intOrNull, out.rest)
                assertEquals(at, step["chosen"]!!.jsonPrimitive.intOrNull, out.chosen)
                assertEquals(at, step["ok"]!!.jsonPrimitive.boolean, out.fits)
            }
        }
    }

    @Test
    fun theKeypadShowsWhatIsChosen() {
        val split = BillSplit.start(1, "80+4.2").pick(2).type("20+2")
        assertEquals("20+2", split.typing)
        assertEquals("62.2", split.choose(0).typing)
        assertEquals("80+4.2", split.choose(null).typing)
        assertEquals(listOf(PartEntry(1, "62.2"), PartEntry(2, "20+2")), split.entries())
    }

    @Test
    fun aBillOfOneCategoryIsNoSplit() = assertEquals(null, BillSplit.of(emptyList()))
}
