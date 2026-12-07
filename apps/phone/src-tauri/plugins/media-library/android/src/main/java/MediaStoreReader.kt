package app.warble.lark.media

import android.content.ContentResolver
import android.content.ContentUris
import android.content.Context
import android.content.pm.PackageManager
import android.database.Cursor
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import androidx.core.content.ContextCompat
import java.io.FileInputStream
import java.io.InputStream
import java.security.MessageDigest

data class MediaEntry(
    val id: String,
    val name: String,
    val size: Long,
    val mimeType: String,
    val modifiedAt: Long,
    val bucketId: String,
    val bucketName: String,
    /** Taken with the phone camera: DCIM/Camera or a DCF folder such as DCIM/100ANDRO. */
    val cameraRoll: Boolean,
) {
    /** Album the item is synced from; also its destination subfolder. */
    val albumId get() = if (cameraRoll) CAMERA_ROLL_ID else bucketId
    val albumName get() = if (cameraRoll) "Camera Roll" else bucketName
}

data class AlbumEntry(val id: String, val name: String, val count: Int, val cameraRoll: Boolean)

const val CAMERA_ROLL_ID = "camera-roll"

/**
 * Reads photos and videos from MediaStore. Ids are "i<rowId>" or "v<rowId>".
 * The camera roll is one synthetic album of the camera's own folders; every other
 * folder, including other DCIM folders such as DCIM/Screenshots on Samsung phones,
 * is a MediaStore bucket ("b<bucketId>").
 */
class MediaStoreReader(private val context: Context) {
    private val resolver: ContentResolver = context.contentResolver

    fun albums(): List<AlbumEntry> = scan()
        .groupBy { it.albumId }
        .map { (id, entries) -> AlbumEntry(id, entries.first().albumName, entries.size, id == CAMERA_ROLL_ID) }
        .sortedWith(compareByDescending<AlbumEntry> { it.cameraRoll }.thenByDescending { it.count })

    fun list(albumIds: Set<String>): List<MediaEntry> = scan().filter { it.albumId in albumIds }

    private fun scan(): List<MediaEntry> = query(images(), "i") + query(videos(), "v")

    /** SHA-256 over size, first and last 256 KiB; returns 32 hex chars. */
    fun fingerprint(id: String): String? {
        return try {
            sampleHash(uriFor(id))
        } catch (_: Exception) {
            null
        }
    }

    private fun sampleHash(uri: Uri): String? {
        val size = resolver.openFileDescriptor(uri, "r")?.use { it.statSize } ?: return null
        val digest = MessageDigest.getInstance("SHA-256")
        digest.update("$size:".toByteArray())
        resolver.openInputStream(uri)?.use { digest.update(readUpTo(it, SAMPLE_BYTES)) } ?: return null
        if (size > SAMPLE_BYTES) {
            resolver.openFileDescriptor(uri, "r")?.use { descriptor ->
                FileInputStream(descriptor.fileDescriptor).use { stream ->
                    val start = maxOf(SAMPLE_BYTES.toLong(), size - SAMPLE_BYTES)
                    stream.channel.position(start)
                    digest.update(readUpTo(stream, (size - start).toInt()))
                }
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }.take(32)
    }

    /** Opens the original bytes, keeping GPS metadata when the user allowed it. */
    fun open(id: String): InputStream? {
        var uri = uriFor(id)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && granted(android.Manifest.permission.ACCESS_MEDIA_LOCATION)) {
            uri = MediaStore.setRequireOriginal(uri)
        }
        return resolver.openInputStream(uri)
    }

    private fun granted(permission: String): Boolean = isGranted(context, permission)

    private fun uriFor(id: String): Uri {
        val rowId = id.substring(1).toLong()
        val collection = if (id.startsWith("v")) videos() else images()
        return ContentUris.withAppendedId(collection, rowId)
    }

    private fun images(): Uri = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL)
    } else {
        MediaStore.Images.Media.EXTERNAL_CONTENT_URI
    }

    private fun videos(): Uri = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL)
    } else {
        MediaStore.Video.Media.EXTERNAL_CONTENT_URI
    }

    private fun query(collection: Uri, prefix: String): List<MediaEntry> {
        val projection = arrayOf(
            MediaStore.MediaColumns._ID,
            MediaStore.MediaColumns.DISPLAY_NAME,
            MediaStore.MediaColumns.SIZE,
            MediaStore.MediaColumns.MIME_TYPE,
            MediaStore.MediaColumns.DATE_MODIFIED,
            MediaStore.Images.ImageColumns.BUCKET_DISPLAY_NAME,
            MediaStore.Images.ImageColumns.BUCKET_ID,
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) MediaStore.MediaColumns.RELATIVE_PATH else MediaStore.MediaColumns.DATA,
        )
        var selection = "${MediaStore.MediaColumns.SIZE} > 0"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) selection += " AND ${MediaStore.MediaColumns.IS_PENDING} = 0"
        val entries = ArrayList<MediaEntry>()
        resolver.query(collection, projection, selection, null, null)?.use { cursor ->
            while (cursor.moveToNext()) entries.add(entry(cursor, prefix))
        }
        return entries
    }

    private fun entry(cursor: Cursor, prefix: String): MediaEntry {
        // RELATIVE_PATH is "DCIM/Camera/"; legacy DATA is an absolute path.
        val cameraRoll = CAMERA_FOLDER.containsMatchIn(cursor.getString(7) ?: "")
        return MediaEntry(
            id = prefix + cursor.getLong(0),
            name = cursor.getString(1) ?: "media-${cursor.getLong(0)}",
            size = cursor.getLong(2),
            mimeType = cursor.getString(3) ?: "application/octet-stream",
            modifiedAt = cursor.getLong(4) * 1000,
            bucketName = cursor.getString(5) ?: "Phone",
            bucketId = "b" + cursor.getLong(6),
            cameraRoll = cameraRoll,
        )
    }

    private fun readUpTo(stream: InputStream, limit: Int): ByteArray {
        val buffer = ByteArray(limit)
        var read = 0
        while (read < limit) {
            val count = stream.read(buffer, read, limit - read)
            if (count < 0) break
            read += count
        }
        return if (read == limit) buffer else buffer.copyOf(read)
    }

    companion object {
        const val SAMPLE_BYTES = 256 * 1024

        /** Camera apps save to DCIM/Camera; older phones use DCF folders like DCIM/100ANDRO. */
        private val CAMERA_FOLDER = Regex("(^|/)DCIM/(Camera|\\d{3}[A-Za-z0-9_]{5})(/|$)", RegexOption.IGNORE_CASE)
    }
}

fun isGranted(context: Context, permission: String): Boolean =
    ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED

/** Full or user-selected photo access, enough to list and read media. */
fun hasMediaAccess(context: Context): Boolean = when {
    Build.VERSION.SDK_INT >= 34 -> isGranted(context, android.Manifest.permission.READ_MEDIA_IMAGES) ||
        isGranted(context, android.Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)
    Build.VERSION.SDK_INT >= 33 -> isGranted(context, android.Manifest.permission.READ_MEDIA_IMAGES)
    else -> isGranted(context, android.Manifest.permission.READ_EXTERNAL_STORAGE)
}
