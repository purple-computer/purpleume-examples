package com.purpleume.examples.moderationtiles

import com.purpleume.rtc.ModerationAction
import com.purpleume.rtc.ModerationCategory
import com.purpleume.rtc.ModerationFailMode
import com.purpleume.rtc.ModerationState
import com.purpleume.rtc.TrackModerationState

/** The verdict of a `Moderation` event while a track is flagged. Null fields: flagged before you joined. */
data class Flag(val category: ModerationCategory?, val action: ModerationAction?)

/** What a tile draws over (or under) its video. */
sealed interface Overlay {
    data object None : Overlay

    /** The SDK already blurs the video (or blacks it out below Android 12); the tile adds words. */
    data class Caption(val text: String) : Overlay

    /** The server withholds the video and the SDK shows black: a card says why. */
    data class Card(val title: String, val detail: String) : Overlay

    /** The video plays; a small badge under it says what moderation knows. */
    data class Badge(val text: String) : Overlay
}

fun categoryWord(category: ModerationCategory?): String = when (category) {
    ModerationCategory.SEXUAL -> "sexual content"
    ModerationCategory.VIOLENCE -> "violence"
    ModerationCategory.DANGEROUS -> "dangerous content"
    else -> "content"
}

/**
 * The overlay of one tile, from the publication's moderation state, the last flag seen for it,
 * and the room's fail mode (`closed`: video that is not analysed is withheld).
 */
fun overlayFor(state: TrackModerationState, flag: Flag?, failMode: ModerationFailMode, name: String): Overlay = when (state) {
    TrackModerationState.FLAGGED -> when (flag?.action) {
        ModerationAction.BLUR -> Overlay.Caption("Blurred: ${categoryWord(flag.category)}")
        ModerationAction.NOTIFY -> Overlay.Badge("Flagged: ${categoryWord(flag.category)}")
        ModerationAction.BLOCK, ModerationAction.DISCONNECT -> Overlay.Card("Hidden by moderation", "$name: ${categoryWord(flag.category)}")
        else -> Overlay.Card("Hidden by moderation", name)
    }
    TrackModerationState.UNAVAILABLE ->
        if (failMode == ModerationFailMode.CLOSED) Overlay.Card("Held back", "$name's video is not checked right now")
        else Overlay.Badge("Not checked by moderation right now")
    TrackModerationState.PAUSED -> Overlay.Badge("Not checked by moderation (paused)")
    TrackModerationState.CLEAR -> Overlay.Badge("Checked")
    else -> Overlay.None
}

/** The flags after one `Moderation` event: flagged sets the publication's flag, the rest clear it. */
fun applyModeration(flags: Map<String, Flag>, publicationSid: String, state: ModerationState, flag: Flag): Map<String, Flag> =
    if (state == ModerationState.FLAGGED) flags + (publicationSid to flag) else flags - publicationSid

/** One line of the event log. */
fun moderationLine(name: String, state: ModerationState, flag: Flag, reason: String?): String = when (state) {
    ModerationState.FLAGGED -> "$name flagged: ${categoryWord(flag.category)}, action ${flag.action?.value ?: "unknown"}"
    ModerationState.CLEAR -> "$name cleared"
    ModerationState.PAUSED -> "Moderation paused for $name's video" + (reason?.let { " ($it)" } ?: "")
    ModerationState.RESUMED -> "Moderation resumed for $name's video"
    else -> "$name: ${state.value}" // states a newer SDK may add
}

/** The status line under the tiles. */
fun statusLine(available: Boolean, videoModerated: Boolean, unmoderatedReason: String?): String = when {
    !available -> "Moderation is down for this room"
    videoModerated -> "Your video is checked by moderation"
    unmoderatedReason != null -> "Your video is not checked ($unmoderatedReason)"
    else -> "Your video is not checked by moderation"
}
