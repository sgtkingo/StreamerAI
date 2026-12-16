package ai.streamer.client

import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL

class CloudConnectionError(message: String) : IOException(message)

object CloudConnection {
    private const val origin = "https://cloud.streamer-ai.workers.dev"
    val codePattern = Regex("[0-9]{6}")
    val keyPattern = Regex("[0-9a-f]{64}")

    fun lookup(value: String): JSONObject? {
        if (codePattern.matches(value)) return JSONObject().put("code", value)
        val uri = runCatching { URI(value) }.getOrNull() ?: return null
        val key = uri.fragment.orEmpty()
        return if (uri.scheme == "https" && uri.rawAuthority == "cloud.streamer-ai.workers.dev" &&
            uri.path == "/connect" && keyPattern.matches(key)) JSONObject().put("key", key) else null
    }

    fun resolve(lookup: JSONObject): ConnectionInput {
        val connection = URL("$origin/v1/connection-invites/resolve").openConnection() as HttpURLConnection
        connection.requestMethod = "POST"
        connection.connectTimeout = 5000
        connection.readTimeout = 5000
        connection.instanceFollowRedirects = false
        connection.doOutput = true
        connection.setRequestProperty("Content-Type", "application/json")
        try {
            connection.outputStream.use { it.write(lookup.toString().toByteArray(Charsets.UTF_8)) }
            when (connection.responseCode) {
                200 -> Unit
                404 -> throw CloudConnectionError("This invitation has expired or is no longer available. Ask the server owner for a new code.")
                429 -> throw CloudConnectionError("Too many code attempts. Wait a few minutes and try again.")
                else -> throw CloudConnectionError("Cloud pairing is unavailable. Try again shortly.")
            }
            val bytes = connection.inputStream.use { stream ->
                val data = java.io.ByteArrayOutputStream()
                val buffer = ByteArray(1024)
                while (data.size() <= 4096) {
                    val count = stream.read(buffer, 0, minOf(buffer.size, 4097 - data.size()))
                    if (count < 0) break
                    data.write(buffer, 0, count)
                }
                data.toByteArray()
            }
            require(bytes.size <= 4096)
            val data = JSONObject(String(bytes, Charsets.UTF_8))
            return ServerPolicy.invitedConnection(
                data.getString("origin"),
                data.getString("serverId"),
                lookup.optString("key", "manual"),
            ).copy(requiresWarp = data.opt("requiresWarp") == true)
        } catch (error: CloudConnectionError) {
            throw error
        } catch (_: IOException) {
            throw CloudConnectionError("Cloud pairing is unavailable. Check your internet connection and try again.")
        } catch (_: Exception) {
            throw CloudConnectionError("Cloud pairing returned invalid server information.")
        } finally {
            connection.disconnect()
        }
    }
}
