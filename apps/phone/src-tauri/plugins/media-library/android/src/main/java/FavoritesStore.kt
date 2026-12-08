package app.warble.lark.media

import android.content.Context
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException

/**
 * Mirrors the computer's favorites into app-private storage: `<id>.jpg` per
 * photo plus `index.json` with name, date, versions and edits. The app and
 * the background worker share one lock, so only one mirror runs at a time.
 */
object FavoritesStore {
    private const val TAG = "WarbleFavorites"
    private const val DIR = "favorites"
    private const val INDEX = "index.json"
    private const val SAVE_EVERY = 5
    private const val DOWNLOAD_TIMEOUT_MS = 60_000
    private val ID = Regex("^[0-9a-fA-F]{16}$")
    private val lock = Any()

    private class Remote(val id: String, val name: String, val takenAt: Any, val version: String, val editsVersion: String)

    /**
     * Brings the mirror up to date; returns whether anything changed. Throws
     * [Unauthorized] on 401 and IOException when the computer is unreachable.
     * [progress] receives how many favorites are current on the phone out of
     * all of them, once at the start and after each favorite.
     */
    fun sync(
        context: Context,
        endpoint: String,
        token: String,
        cancelled: () -> Boolean,
        progress: (synced: Int, total: Int) -> Unit = { _, _ -> },
    ): Boolean = synchronized(lock) {
        val headers = mapOf("authorization" to "Bearer $token")
        val response = JSONObject(fetch("$endpoint/warble/favorites", headers))
        if (response.optString("state") != "connected") return false
        val remote = parse(response.optJSONArray("items") ?: JSONArray())
        val order = remote.map { it.id }

        val dir = directory(context).apply { mkdirs() }
        val entries = load(dir)
        var changed = entries.keys.retainAll(order.toSet())
        val keep = order.mapTo(HashSet()) { "$it.jpg" } + INDEX
        dir.listFiles()?.forEach { file ->
            if (file.name !in keep) {
                if (file.name.endsWith(".jpg")) changed = true
                file.delete()
            }
        }

        var pending = 0
        var synced = 0
        progress(synced, remote.size)
        try {
            for (item in remote) {
                if (cancelled()) break
                val updated = update(dir, entries[item.id], item, endpoint, headers)
                if (updated != null) synced++
                if (updated != null && updated !== entries[item.id]) {
                    entries[item.id] = updated
                    changed = true
                    if (++pending >= SAVE_EVERY) {
                        save(dir, entries, order)
                        pending = 0
                    }
                }
                progress(synced, remote.size)
            }
        } finally {
            if (changed) save(dir, entries, order)
        }
        changed
    }

    /** Mirrored favorites whose photo is on disk, newest first. */
    fun list(context: Context): JSONArray {
        val dir = directory(context)
        val result = JSONArray()
        load(dir).forEach { (id, entry) ->
            val file = File(dir, "$id.jpg")
            if (!file.isFile) return@forEach
            result.put(JSONObject().apply {
                put("id", id)
                put("name", entry.optString("name"))
                put("takenAt", entry.opt("takenAt") ?: JSONObject.NULL)
                put("version", entry.optString("version"))
                put("editsVersion", entry.optString("editsVersion"))
                put("edits", entry.opt("edits") ?: JSONObject.NULL)
                put("effects", entry.opt("effects") ?: JSONObject.NULL)
                put("file", file.absolutePath)
            })
        }
        return result
    }

    fun clear(context: Context) = synchronized(lock) {
        directory(context).deleteRecursively()
        Unit
    }

    /**
     * Returns [current] when it is up to date, a new entry once the photo and
     * edits are both fetched, or null when the item is skipped.
     */
    private fun update(dir: File, current: JSONObject?, item: Remote, endpoint: String, headers: Map<String, String>): JSONObject? {
        val photo = File(dir, "${item.id}.jpg")
        val base = "$endpoint/warble/favorites/${item.id}"
        val needsPhoto = current?.optString("version") != item.version || !photo.isFile
        val needsEdits = current == null || !current.has("edits") || current.optString("editsVersion") != item.editsVersion
        val sameMeta = current != null && current.optString("name") == item.name && same(current.opt("takenAt"), item.takenAt)
        if (!needsPhoto && !needsEdits && sameMeta) return current

        var edits: Any = current?.opt("edits") ?: JSONObject.NULL
        var effects: Any = current?.opt("effects") ?: JSONObject.NULL
        if (needsEdits) {
            val result = HttpTransport.request("$base/edits", "GET", headers, null, 8_000)
            if (!accept(result.status, item, "edits")) return null
            val json = JSONObject(result.body)
            edits = json.opt("edits") ?: JSONObject.NULL
            effects = json.opt("effects") ?: JSONObject.NULL
        }
        if (needsPhoto) {
            val temp = File(dir, "${item.id}.jpg.tmp")
            val status = HttpTransport.download("$base/hd", headers, temp, DOWNLOAD_TIMEOUT_MS)
            if (!accept(status, item, "photo")) return null
            if (!temp.renameTo(photo)) {
                temp.delete()
                throw IOException("Could not store ${item.name}")
            }
        }
        return JSONObject().apply {
            put("name", item.name)
            put("takenAt", item.takenAt)
            put("version", item.version)
            put("editsVersion", item.editsVersion)
            put("edits", edits)
            put("effects", effects)
        }
    }

    /** True for 2xx; throws on 401; logs and skips anything else (404: no longer a favorite). */
    private fun accept(status: Int, item: Remote, what: String): Boolean {
        if (status == 401) throw Unauthorized()
        if (status in 200..299) return true
        Log.w(TAG, "Skipped $what of ${item.name}: HTTP $status")
        return false
    }

    private fun fetch(url: String, headers: Map<String, String>): String {
        val result = HttpTransport.request(url, "GET", headers, null, 8_000)
        if (result.status == 401) throw Unauthorized()
        if (result.status !in 200..299) throw IOException("HTTP ${result.status}: ${result.body}")
        return result.body
    }

    private fun parse(items: JSONArray): List<Remote> {
        val seen = HashSet<String>()
        return (0 until items.length()).mapNotNull { index ->
            val item = items.optJSONObject(index) ?: return@mapNotNull null
            val id = item.optString("id")
            // Ids become file names: accept only the expected hex form.
            if (!ID.matches(id) || !seen.add(id)) return@mapNotNull null
            val takenAt = item.opt("takenAt").takeIf { it is String } ?: JSONObject.NULL
            Remote(id, item.optString("name"), takenAt, item.optString("version"), item.optString("editsVersion"))
        }
    }

    private fun same(a: Any?, b: Any?) = (a ?: JSONObject.NULL) == (b ?: JSONObject.NULL)

    private fun directory(context: Context) = File(context.filesDir, DIR)

    private fun load(dir: File): LinkedHashMap<String, JSONObject> {
        val entries = LinkedHashMap<String, JSONObject>()
        try {
            val items = JSONObject(File(dir, INDEX).readText()).getJSONObject("items")
            items.keys().forEach { id -> items.optJSONObject(id)?.let { entries[id] = it } }
        } catch (_: Exception) {
            // Missing or unreadable: everything is fetched again.
        }
        return entries
    }

    /** Writes the index in the computer's order (newest first), atomically. */
    private fun save(dir: File, entries: Map<String, JSONObject>, order: List<String>) {
        val items = JSONObject()
        order.forEach { id -> entries[id]?.let { items.put(id, it) } }
        val temp = File(dir, "$INDEX.tmp")
        temp.writeText(JSONObject().put("items", items).toString())
        if (!temp.renameTo(File(dir, INDEX))) temp.delete()
    }
}
