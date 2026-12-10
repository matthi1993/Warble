package app.warble.lark.media

import android.Manifest
import android.app.Activity
import android.os.Build
import android.provider.Settings
import android.webkit.WebView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONObject
import java.util.concurrent.Executors

@InvokeArg
class AccessArgs {
    /** Ask again even when limited access exists, so the user can allow all photos. */
    var full: Boolean = false
}

@InvokeArg
class ListArgs {
    var albumIds: List<String> = emptyList()
}

@InvokeArg
class FingerprintArgs {
    var ids: List<String> = emptyList()
}

@InvokeArg
class BackgroundArgs {
    var endpoints: List<String> = emptyList()
    var activeEndpoint: String = ""
    lateinit var token: String
    var albums: List<String> = emptyList()
    var minRating: Int = 2
    var labels: List<String> = emptyList()
}

@InvokeArg
class ConfigureArgs {
    /** null turns background sync off. */
    var config: BackgroundArgs? = null
}

@InvokeArg
class RequestArgs {
    lateinit var url: String
    var method: String = "GET"
    var headers: Map<String, String> = emptyMap()
    var body: String? = null
    var timeoutMs: Int = 8_000
}

@InvokeArg
class UploadArgs {
    lateinit var url: String
    lateinit var mediaId: String
    var headers: Map<String, String> = emptyMap()
    var timeoutMs: Int = 60_000
}

@InvokeArg
class FavoritesArgs {
    lateinit var endpoint: String
    lateinit var token: String
    /** Which photos to mirror: at least this many stars (0 = ignore stars) or one of the labels. */
    var minRating: Int = 2
    var labels: List<String> = emptyList()
    /** Receives `{ synced, total }` while favorites are downloaded. */
    var onProgress: Channel? = null
}

@InvokeArg
class StatusBarArgs {
    var hidden: Boolean = false
}

@TauriPlugin(
    permissions = [
        Permission(strings = [Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO], alias = "media"),
        Permission(strings = [Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED], alias = "selected"),
        Permission(strings = [Manifest.permission.READ_EXTERNAL_STORAGE], alias = "storage"),
        Permission(strings = [Manifest.permission.ACCESS_MEDIA_LOCATION], alias = "location"),
    ]
)
class MediaLibraryPlugin(private val activity: Activity) : Plugin(activity) {
    private val reader = MediaStoreReader(activity)
    // Room for parallel uploads plus manifest and status requests.
    private val io = Executors.newFixedThreadPool(6)

    override fun load(webView: WebView) {
        BackgroundSync.enterForeground(activity)
    }

    override fun onResume(activity: AppCompatActivity) {
        BackgroundSync.enterForeground(activity)
    }

    override fun onStop(activity: AppCompatActivity) {
        BackgroundSync.enterBackground(activity)
    }

    @Command
    fun configureBackground(invoke: Invoke) {
        val config = invoke.parseArgs(ConfigureArgs::class.java).config
        background(invoke) {
            BackgroundSync.configure(activity, config?.let {
                BackgroundConfig(
                it.endpoints, it.activeEndpoint, it.token, it.albums.toSet(), FavoritesFilter(it.minRating, it.labels),
            )
            })
            JSObject()
        }
    }

    @Command
    fun requestAccess(invoke: Invoke) {
        val args = invoke.parseArgs(AccessArgs::class.java)
        if (hasFullAccess() || (hasMediaAccess() && !args.full)) {
            invoke.resolve(accessResult())
            return
        }
        // Re-requesting while access is limited makes Android show the
        // "Allow all / Select photos" dialog again.
        val aliases = when {
            Build.VERSION.SDK_INT >= 34 -> mutableListOf("media", "selected")
            Build.VERSION.SDK_INT >= 33 -> mutableListOf("media")
            else -> mutableListOf("storage")
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
            !granted(Manifest.permission.ACCESS_MEDIA_LOCATION)) aliases.add("location")
        requestPermissionForAliases(aliases.toTypedArray(), invoke, "accessCallback")
    }

    @PermissionCallback
    fun accessCallback(invoke: Invoke) {
        invoke.resolve(accessResult())
    }

    @Command
    fun listAlbums(invoke: Invoke) = background(invoke) {
        if (!hasMediaAccess()) throw IllegalStateException("Photo access was not granted")
        val albums = JSArray()
        reader.albums().forEach { album ->
            albums.put(JSObject().apply {
                put("id", album.id)
                put("name", album.name)
                put("count", album.count)
                put("cameraRoll", album.cameraRoll)
            })
        }
        JSObject().apply { put("albums", albums) }
    }

    @Command
    fun listMedia(invoke: Invoke) {
        val args = invoke.parseArgs(ListArgs::class.java)
        background(invoke) { mediaResult(args.albumIds.toSet()) }
    }

    private fun mediaResult(albumIds: Set<String>): JSObject {
        if (!hasMediaAccess()) throw IllegalStateException("Photo access was not granted")
        val items = JSArray()
        reader.list(albumIds).forEach { entry ->
            items.put(JSObject().apply {
                put("id", entry.id)
                put("name", entry.name)
                put("albumId", entry.albumId)
                put("album", entry.albumName)
                put("size", entry.size)
                put("mimeType", entry.mimeType)
                put("modifiedAt", entry.modifiedAt)
            })
        }
        return JSObject().apply { put("items", items) }
    }

    @Command
    fun fingerprint(invoke: Invoke) {
        val args = invoke.parseArgs(FingerprintArgs::class.java)
        background(invoke) {
            val result = JSObject()
            args.ids.forEach { id -> reader.fingerprint(id)?.let { result.put(id, it) } }
            JSObject().apply { put("fingerprints", result) }
        }
    }

    @Command
    fun request(invoke: Invoke) {
        val args = invoke.parseArgs(RequestArgs::class.java)
        background(invoke) {
            response(HttpTransport.request(args.url, args.method, args.headers, args.body, args.timeoutMs))
        }
    }

    @Command
    fun upload(invoke: Invoke) {
        val args = invoke.parseArgs(UploadArgs::class.java)
        background(invoke) {
            val source = try {
                reader.open(args.mediaId)
            } catch (error: Exception) {
                null
            }
            if (source == null) {
                response(HttpResult(0, "This item could not be read from the photo library"))
            } else {
                response(HttpTransport.upload(args.url, args.headers, source, args.timeoutMs))
            }
        }
    }

    @Command
    fun syncFavorites(invoke: Invoke) {
        val args = invoke.parseArgs(FavoritesArgs::class.java)
        background(invoke) {
            try {
                var synced = 0
                // Stays -1 when the computer did not hand out its favorites.
                var total = -1
                val changed = FavoritesStore.sync(
                    activity, args.endpoint, args.token, FavoritesFilter(args.minRating, args.labels), { false },
                ) { done, all ->
                    synced = done
                    total = all
                    args.onProgress?.send(JSObject().apply {
                        put("synced", done)
                        put("total", all)
                    })
                }
                JSObject().apply {
                    put("changed", changed)
                    if (total >= 0) {
                        put("synced", synced)
                        put("total", total)
                    }
                }
            } catch (_: Unauthorized) {
                // The app's sync engine handles re-pairing.
                JSObject().apply {
                    put("changed", false)
                    put("unauthorized", true)
                }
            }
        }
    }

    @Command
    fun listFavorites(invoke: Invoke) = background(invoke) {
        JSObject().apply {
            put("items", FavoritesStore.list(activity))
            put("bytes", FavoritesStore.bytes(activity))
            put("presets", FavoritesStore.presets(activity) ?: JSONObject.NULL)
        }
    }

    /** Hides the status bar (clock, notifications, battery); a swipe from the top shows it briefly. */
    @Command
    fun setStatusBarHidden(invoke: Invoke) {
        val args = invoke.parseArgs(StatusBarArgs::class.java)
        activity.runOnUiThread {
            val window = activity.window
            val controller = WindowCompat.getInsetsController(window, window.decorView)
            if (args.hidden) {
                controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                controller.hide(WindowInsetsCompat.Type.statusBars())
            } else {
                controller.show(WindowInsetsCompat.Type.statusBars())
            }
            invoke.resolve()
        }
    }

    @Command
    fun deviceName(invoke: Invoke) {
        val name = Settings.Global.getString(activity.contentResolver, Settings.Global.DEVICE_NAME)
            ?: "${Build.MANUFACTURER} ${Build.MODEL}".trim()
        invoke.resolve(JSObject().apply { put("name", name) })
    }

    private fun background(invoke: Invoke, work: () -> JSObject) {
        io.execute {
            try {
                invoke.resolve(work())
            } catch (error: Exception) {
                invoke.reject(error.message ?: error.javaClass.simpleName)
            }
        }
    }

    private fun response(result: HttpResult) = JSObject().apply {
        put("status", result.status)
        put("body", result.body)
    }

    private fun granted(permission: String) = isGranted(activity, permission)

    private fun hasMediaAccess(): Boolean = hasMediaAccess(activity)

    private fun hasFullAccess(): Boolean = when {
        Build.VERSION.SDK_INT >= 33 -> granted(Manifest.permission.READ_MEDIA_IMAGES) &&
            granted(Manifest.permission.READ_MEDIA_VIDEO)
        else -> granted(Manifest.permission.READ_EXTERNAL_STORAGE)
    }

    private fun accessResult() = JSObject().apply {
        put("granted", hasMediaAccess())
        put("limited", hasMediaAccess() && !hasFullAccess())
    }
}
