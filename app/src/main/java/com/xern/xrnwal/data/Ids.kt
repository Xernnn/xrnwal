package com.xern.xrnwal.data

import java.util.concurrent.ThreadLocalRandom

/**
 * The ids of new rows from copy version 4 (docs/next.md, "New data"): the milliseconds since
 * 2026-01-01 00:00 UTC times 128, plus a random 0 to 127, or one past the last id given here when
 * that isn't above it. Two devices can make rows at once without asking the server, ids keep their
 * order in time, and none given here is given twice. A century of them stays below 2^49, which
 * JavaScript holds exactly. Ids from before stay as they are: Room counted them up from 1, far below
 * [FLOOR], under which no id is made even on a phone whose clock is set before 2026.
 */
class IdMaker(
    private val clock: () -> Long = System::currentTimeMillis,
    private val random: () -> Int = { ThreadLocalRandom.current().nextInt(SPREAD) },
) {
    private var last = 0L

    @Synchronized
    fun next(): Long {
        val made = maxOf((clock() - EPOCH_MILLIS) * SPREAD + random(), FLOOR)
        val id = if (made > last) made else last + 1
        last = id
        return id
    }

    companion object {
        /** 2026-01-01T00:00:00Z. */
        const val EPOCH_MILLIS = 1_767_225_600_000L

        /** Ids made in the same millisecond: a random one of these is added. */
        const val SPREAD = 128

        /** No id is made below this: past any id Room counted up to before, by far. */
        const val FLOOR = 1L shl 32
    }
}

/** The ids every new row of this app takes. See [IdMaker]. */
object Ids {
    private val maker = IdMaker()

    fun next(): Long = maker.next()

    /** [id], or a new one for a row not written yet (id 0, as the editors make them). */
    fun orNew(id: Long): Long = if (id == 0L) next() else id
}
