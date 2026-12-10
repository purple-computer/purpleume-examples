package com.purpleume.examples.voicechat

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class VoiceTest {
    @Test
    fun aMatchNeedsAToken() {
        assertTrue(parseMatch(JSONObject("""{"status":"matched","token":"jwt","nickname":"Calm Otter","colour":"#d9480f"}""")).matched)
        assertFalse(parseMatch(JSONObject("""{"status":"matched"}""")).matched)
        assertFalse(parseMatch(JSONObject("""{"status":"waiting"}""")).matched)
    }

    @Test
    fun coloursComeFromTheMetadata() {
        assertEquals("#d9480f", colourOfMetadata("""{"colour":"#d9480f"}"""))
        assertNull(colourOfMetadata(null))
        assertNull(colourOfMetadata("not json"))
        assertEquals(0xffd9480f, colourValue("#d9480f"))
        assertEquals(0xff868e96, colourValue("red"))
    }

    @Test
    fun aDroppedStrangerIsWaitedForAndAnyoneElseIsReplaced() {
        assertEquals(AfterLeft.WAIT_FOR_RETURN, afterLeft("timeout"))
        assertEquals(AfterLeft.SEARCH_AGAIN, afterLeft("left"))
        assertEquals(AfterLeft.SEARCH_AGAIN, afterLeft("kicked"))
        assertEquals(AfterLeft.SEARCH_AGAIN, afterLeft(null))
    }
}
