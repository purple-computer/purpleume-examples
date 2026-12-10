package com.example.screenshare

import com.purpleume.rtc.PurpleumeErrorCode
import org.junit.Assert.assertEquals
import org.junit.Test

class ShareStateTest {
    private fun run(vararg events: ShareEvent): Share = events.fold(Share.IDLE, ::next)

    @Test
    fun `ask, consent and published means sharing`() {
        assertEquals(Share.SHARING, run(ShareEvent.Ask, ShareEvent.Consent(true), ShareEvent.Published))
        assertEquals("Stop sharing", buttonLabel(Share.SHARING))
    }

    @Test
    fun `cancelled in the dialog goes back to the button`() {
        assertEquals(Share.IDLE, run(ShareEvent.Ask, ShareEvent.Consent(false)))
    }

    @Test
    fun `stopped from the system cast chip or by a failure goes back to idle`() {
        assertEquals(Share.IDLE, run(ShareEvent.Ask, ShareEvent.Consent(true), ShareEvent.Published, ShareEvent.Ended))
        assertEquals(Share.IDLE, run(ShareEvent.Ask, ShareEvent.Consent(true), ShareEvent.Ended))
    }

    @Test
    fun `events out of order change nothing`() {
        assertEquals(Share.IDLE, run(ShareEvent.Consent(true)))
        assertEquals(Share.IDLE, run(ShareEvent.Published))
        assertEquals(Share.ASKING, run(ShareEvent.Ask, ShareEvent.Ask))
    }

    @Test
    fun `failures are told in words`() {
        assertEquals("This token does not allow sharing the screen.", shareProblem(PurpleumeErrorCode.FORBIDDEN))
        assertEquals("The screen could not be shared (timeout).", shareProblem(PurpleumeErrorCode.TIMEOUT))
    }
}
