package com.purpleume.examples.views

import android.view.LayoutInflater
import android.view.ViewGroup
import androidx.recyclerview.widget.DiffUtil
import androidx.recyclerview.widget.ListAdapter
import androidx.recyclerview.widget.RecyclerView
import com.purpleume.examples.views.databinding.ItemTileBinding
import com.purpleume.rtc.Track

/**
 * The video tiles. A recycled view may show another person next time, so a
 * holder detaches its track before it shows a new one, and when it is
 * recycled; the Activity calls [releaseAll] before it goes away, so no track
 * keeps a renderer of a destroyed Activity.
 */
class TileAdapter : ListAdapter<Tile, TileAdapter.Holder>(Diff) {
    var tileHeight: Int = ViewGroup.LayoutParams.WRAP_CONTENT
    private val holders = mutableSetOf<Holder>()

    class Holder(val binding: ItemTileBinding) : RecyclerView.ViewHolder(binding.root) {
        var shown: Track? = null

        fun show(track: Track?) {
            if (shown === track) return
            shown?.detach(binding.video)
            shown = track
            track?.attach(binding.video)
            if (track == null) binding.video.clearImage()
        }
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): Holder =
        Holder(ItemTileBinding.inflate(LayoutInflater.from(parent.context), parent, false)).also { holders += it }

    override fun onBindViewHolder(holder: Holder, position: Int) {
        val tile = getItem(position)
        holder.binding.root.layoutParams = holder.binding.root.layoutParams.apply { height = tileHeight }
        holder.binding.label.text = tileLabel(tile.name, tile.micMuted)
        holder.binding.initial.text = if (tile.track == null) tile.name.take(1) else ""
        // Your own camera like a mirror.
        holder.binding.video.setMirror(tile.isLocal)
        holder.show(tile.track)
    }

    override fun onViewRecycled(holder: Holder) = holder.show(null)

    fun releaseAll() {
        holders.forEach {
            it.show(null)
            it.binding.video.release()
        }
        holders.clear()
    }

    private object Diff : DiffUtil.ItemCallback<Tile>() {
        override fun areItemsTheSame(a: Tile, b: Tile) = a.identity == b.identity
        override fun areContentsTheSame(a: Tile, b: Tile) = a == b
    }
}
