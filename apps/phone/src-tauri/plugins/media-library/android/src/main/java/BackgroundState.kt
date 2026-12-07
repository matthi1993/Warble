package app.warble.lark.media

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.ConcurrentHashMap

/**
 * What background runs remember between runs: fingerprints by
 * "id:size:modified" so unchanged media is never re-read, and fingerprints
 * the computer has confirmed so they are not asked about again.
 */
class BackgroundState private constructor(private val file: File) {
    private val fingerprints = ConcurrentHashMap<String, String>()
    private val confirmed: MutableSet<String> = ConcurrentHashMap.newKeySet()

    fun fingerprint(entry: MediaEntry): String? = fingerprints[key(entry)]
    fun remember(entry: MediaEntry, fingerprint: String) { fingerprints[key(entry)] = fingerprint }
    fun isConfirmed(fingerprint: String) = fingerprint in confirmed
    fun confirm(fingerprint: String) { confirmed.add(fingerprint) }

    /** Drops media that is no longer in the selected folders. */
    fun prune(entries: List<MediaEntry>) {
        val live = entries.mapTo(HashSet()) { key(it) }
        fingerprints.keys.retainAll(live)
        confirmed.retainAll(fingerprints.values.toSet())
    }

    @Synchronized
    fun save() {
        val json = JSONObject()
            .put("fingerprints", JSONObject(fingerprints as Map<*, *>))
            .put("confirmed", JSONArray(confirmed.toList()))
        val temp = File(file.parentFile, "${file.name}.tmp")
        temp.writeText(json.toString())
        temp.renameTo(file)
    }

    private fun key(entry: MediaEntry) = "${entry.id}:${entry.size}:${entry.modifiedAt}"

    companion object {
        private const val FILE = "warble-background-sync.json"

        fun load(context: Context): BackgroundState {
            val state = BackgroundState(File(context.filesDir, FILE))
            try {
                val json = JSONObject(state.file.readText())
                val stored = json.getJSONObject("fingerprints")
                stored.keys().forEach { state.fingerprints[it] = stored.getString(it) }
                val confirmed = json.getJSONArray("confirmed")
                for (index in 0 until confirmed.length()) state.confirmed.add(confirmed.getString(index))
            } catch (_: Exception) {
                // Missing or unreadable: start empty; the computer is asked again.
            }
            return state
        }

        fun clear(context: Context) {
            File(context.filesDir, FILE).delete()
        }
    }
}
