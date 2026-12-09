package app.warble.lark.media

import android.content.Context
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequest
import androidx.work.PeriodicWorkRequest
import androidx.work.WorkManager
import org.json.JSONArray
import java.util.concurrent.TimeUnit

/** What the app hands over so [SyncWorker] can sync while the app is closed. */
data class BackgroundConfig(
    val endpoints: List<String>,
    val activeEndpoint: String,
    val token: String,
    val albums: Set<String>,
    val favorites: FavoritesFilter,
)

/**
 * Schedules background sync. The app's own sync engine runs while it is on
 * screen; once it leaves the screen a one-off run starts, and a periodic run
 * (every 15 minutes, network required) picks up new photos afterwards.
 */
object BackgroundSync {
    private const val PREFS = "warble-background-sync"
    private const val PERIODIC = "warble-sync-periodic"
    private const val NOW = "warble-sync-now"

    /** True while the app is on screen; background runs stop when it becomes true. */
    @Volatile
    var foreground = false
        private set

    fun configure(context: Context, config: BackgroundConfig?) {
        val manager = WorkManager.getInstance(context)
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (config == null) {
            prefs.edit().clear().apply()
            BackgroundState.clear(context)
            manager.cancelUniqueWork(PERIODIC)
            manager.cancelUniqueWork(NOW)
            return
        }
        // Confirmations belong to one pairing; a new token starts afresh.
        if (prefs.getString("token", null) != config.token) BackgroundState.clear(context)
        prefs.edit()
            .putString("endpoints", JSONArray(config.endpoints).toString())
            .putString("activeEndpoint", config.activeEndpoint)
            .putString("token", config.token)
            .putString("albums", JSONArray(config.albums.toList()).toString())
            .putInt("minRating", config.favorites.minRating)
            .putString("labels", JSONArray(config.favorites.labels).toString())
            .apply()
        val periodic = PeriodicWorkRequest.Builder(SyncWorker::class.java, 15, TimeUnit.MINUTES)
            .setConstraints(constraints())
            .build()
        manager.enqueueUniquePeriodicWork(PERIODIC, ExistingPeriodicWorkPolicy.KEEP, periodic)
    }

    fun load(context: Context): BackgroundConfig? {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val token = prefs.getString("token", null) ?: return null
        return BackgroundConfig(
            endpoints = strings(prefs.getString("endpoints", null)),
            activeEndpoint = prefs.getString("activeEndpoint", null) ?: "",
            token = token,
            albums = strings(prefs.getString("albums", null)).toSet(),
            favorites = FavoritesFilter(prefs.getInt("minRating", 2), strings(prefs.getString("labels", null))),
        )
    }

    /** The app came on screen: it syncs itself, so stop any background run. */
    fun enterForeground(context: Context) {
        foreground = true
        WorkManager.getInstance(context).cancelUniqueWork(NOW)
    }

    /** The app left the screen: continue syncing in the background right away. */
    fun enterBackground(context: Context) {
        foreground = false
        if (load(context) == null) return
        val request = OneTimeWorkRequest.Builder(SyncWorker::class.java).setConstraints(constraints()).build()
        WorkManager.getInstance(context).enqueueUniqueWork(NOW, ExistingWorkPolicy.REPLACE, request)
    }

    private fun constraints() = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

    private fun strings(json: String?): List<String> {
        val array = JSONArray(json ?: "[]")
        return (0 until array.length()).map { array.getString(it) }
    }
}
