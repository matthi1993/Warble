package app.warble.lark.media

import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL

data class HttpResult(val status: Int, val body: String)

/** Minimal HTTP client; throws only when the computer cannot be reached. */
object HttpTransport {
    private const val CONNECT_TIMEOUT_MS = 5_000
    private const val CHUNK_BYTES = 256 * 1024

    fun request(url: String, method: String, headers: Map<String, String>, body: String?, timeoutMs: Int): HttpResult {
        val connection = open(url, method, headers, timeoutMs)
        try {
            if (body != null) {
                val bytes = body.toByteArray()
                connection.doOutput = true
                connection.setFixedLengthStreamingMode(bytes.size)
                connection.outputStream.use { it.write(bytes) }
            }
            return read(connection)
        } finally {
            connection.disconnect()
        }
    }

    fun upload(url: String, headers: Map<String, String>, source: InputStream, timeoutMs: Int): HttpResult {
        val connection = open(url, "POST", headers, timeoutMs)
        try {
            connection.doOutput = true
            connection.setChunkedStreamingMode(CHUNK_BYTES)
            source.use { input -> connection.outputStream.use { output -> input.copyTo(output, CHUNK_BYTES) } }
            return read(connection)
        } finally {
            connection.disconnect()
        }
    }

    private fun open(url: String, method: String, headers: Map<String, String>, timeoutMs: Int): HttpURLConnection {
        val connection = URL(url).openConnection() as HttpURLConnection
        connection.requestMethod = method
        connection.connectTimeout = minOf(CONNECT_TIMEOUT_MS, timeoutMs)
        connection.readTimeout = timeoutMs
        connection.useCaches = false
        headers.forEach { (name, value) -> connection.setRequestProperty(name, value) }
        return connection
    }

    private fun read(connection: HttpURLConnection): HttpResult {
        val status = connection.responseCode
        val stream = if (status >= 400) connection.errorStream else connection.inputStream
        val body = stream?.bufferedReader()?.use { it.readText() } ?: ""
        return HttpResult(status, body)
    }
}
