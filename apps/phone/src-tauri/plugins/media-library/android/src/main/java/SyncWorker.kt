package app.warble.lark.media

import android.content.Context
import android.net.Uri
import android.util.Log
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

private const val TAG = "WarbleSync"
private const val WINDOW = 50
private const val CONCURRENCY = 3

/**
 * Background counterpart of the app's sync engine (packages/sync): newest
 * first, in windows of 50, it fingerprints media, asks the computer which
 * items are missing, and uploads those a few at a time. It only asks about
 * items it has not seen confirmed; the app re-checks everything when opened.
 */
class SyncWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    private val reader = MediaStoreReader(context)
    private val state = BackgroundState.load(context)

    override fun doWork(): Result {
        val config = BackgroundSync.load(applicationContext) ?: return Result.success()
        if (BackgroundSync.foreground || !hasMediaAccess(applicationContext)) return Result.success()
        try {
            sync(config)
        } catch (_: Unauthorized) {
            BackgroundSync.configure(applicationContext, null)
        } catch (error: Exception) {
            // Offline or interrupted: the next periodic run continues where this one stopped.
            Log.i(TAG, "Background sync stopped: ${error.message}")
        } finally {
            state.save()
        }
        return Result.success()
    }

    private fun cancelled() = isStopped || BackgroundSync.foreground

    private fun sync(config: BackgroundConfig) {
        val endpoint = (listOf(config.activeEndpoint) + config.endpoints).distinct()
            .firstOrNull { it.isNotEmpty() && healthy(it) } ?: return
        val status = JSONObject(call(endpoint, config.token, "GET", "/warble/status", null))
        if (status.optString("state") != "connected") return
        FavoritesStore.sync(applicationContext, endpoint, config.token, config.favorites, ::cancelled)
        if (cancelled()) return
        val entries = reader.list(config.albums).sortedByDescending { it.modifiedAt }
        state.prune(entries)
        for (window in entries.chunked(WINDOW)) {
            if (cancelled()) return
            upload(endpoint, config.token, missing(endpoint, config.token, window))
            state.save()
        }
    }

    /** Fingerprints the window and returns the unconfirmed items the computer lacks. */
    private fun missing(endpoint: String, token: String, window: List<MediaEntry>): Map<String, MediaEntry> {
        val candidates = LinkedHashMap<String, MediaEntry>()
        for (entry in window) {
            if (cancelled()) return emptyMap()
            val fingerprint = state.fingerprint(entry)
                ?: reader.fingerprint(entry.id)?.also { state.remember(entry, it) }
                ?: continue
            if (!state.isConfirmed(fingerprint) && fingerprint !in candidates) candidates[fingerprint] = entry
        }
        if (candidates.isEmpty()) return emptyMap()
        val manifest = JSONArray()
        candidates.forEach { (fingerprint, entry) ->
            manifest.put(JSONObject().put("sourceId", fingerprint).put("relativePath", relativePath(entry)).put("size", entry.size))
        }
        val response = JSONObject(call(endpoint, token, "POST", "/warble/manifest", manifest.toString()))
        if (response.optString("state") != "connected") return emptyMap()
        val missing = response.getJSONArray("missing").let { array -> (0 until array.length()).mapTo(HashSet()) { array.getString(it) } }
        candidates.keys.filter { it !in missing }.forEach(state::confirm)
        return candidates.filterKeys { it in missing }
    }

    private fun upload(endpoint: String, token: String, queue: Map<String, MediaEntry>) {
        if (queue.isEmpty()) return
        val unauthorized = AtomicBoolean(false)
        val offline = AtomicBoolean(false)
        val pool = Executors.newFixedThreadPool(CONCURRENCY)
        try {
            pool.invokeAll(queue.map { (fingerprint, entry) ->
                Callable {
                    if (cancelled() || unauthorized.get() || offline.get()) return@Callable
                    try {
                        val status = send(endpoint, token, fingerprint, entry)
                        if (status in 200..299) state.confirm(fingerprint)
                        else if (status == 401) unauthorized.set(true)
                        else Log.w(TAG, "Skipped ${entry.name}: HTTP $status")
                    } catch (error: IOException) {
                        offline.set(true)
                    }
                }
            })
        } finally {
            pool.shutdownNow()
        }
        if (unauthorized.get()) throw Unauthorized()
        if (offline.get()) throw IOException("The computer could not be reached")
    }

    private fun send(endpoint: String, token: String, fingerprint: String, entry: MediaEntry): Int {
        val source = try {
            reader.open(entry.id)
        } catch (_: Exception) {
            null
        } ?: return 0
        val headers = mapOf(
            "authorization" to "Bearer $token",
            "content-type" to entry.mimeType,
            "x-warble-source-id" to fingerprint,
            "x-warble-relative-path" to Uri.encode(relativePath(entry)),
            "x-warble-size" to entry.size.toString(),
        )
        // Same budget as the app: 30 s plus at least ~256 KB/s.
        val timeout = (30_000 + (entry.size + 255) / 256).coerceAtMost(Int.MAX_VALUE.toLong()).toInt()
        return HttpTransport.upload("$endpoint/warble/media", headers, source, timeout).status
    }

    private fun healthy(endpoint: String): Boolean = try {
        val result = HttpTransport.request("$endpoint/warble/health", "GET", emptyMap(), null, 2_500)
        result.status == 200 && result.body.trim() == "Warble"
    } catch (_: IOException) {
        false
    }

    private fun call(endpoint: String, token: String, method: String, path: String, body: String?): String {
        val headers = mutableMapOf("authorization" to "Bearer $token")
        if (body != null) headers["content-type"] = "application/json"
        val result = HttpTransport.request("$endpoint$path", method, headers, body, 8_000)
        if (result.status == 401) throw Unauthorized()
        if (result.status !in 200..299) throw IOException("HTTP ${result.status}: ${result.body}")
        return result.body
    }

    /** Mirrors relativePathFor in packages/sync/src/media.ts. */
    private fun relativePath(entry: MediaEntry): String {
        fun clean(value: String) = value.replace(Regex("[\\\\/:*?\"<>|]+"), "_").replace(Regex("^\\.+"), "").trim()
        return "${clean(entry.albumName).ifEmpty { "Camera Roll" }}/${clean(entry.name).ifEmpty { entry.id }}"
    }
}
