package com.thesmall.driver.service

import com.thesmall.driver.core.DriverTransport
import com.thesmall.driver.core.HttpResult
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

internal class DispatchHttpTransport(private val baseUrl: () -> String) : DriverTransport {
    override fun request(method: String, path: String, token: String?, body: JSONObject?): HttpResult {
        val connection = try {
            URL("${baseUrl().trimEnd('/')}/api/driver$path").openConnection() as HttpURLConnection
        } catch (_: IOException) {
            return HttpResult(0)
        }
        return try {
            connection.requestMethod = method
            connection.connectTimeout = 7_000
            connection.readTimeout = 7_000
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.setRequestProperty("Accept", "application/json")
            if (token != null) connection.setRequestProperty("Authorization", "Bearer $token")
            if (body != null) {
                val bytes = body.toString().toByteArray(Charsets.UTF_8)
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                connection.setFixedLengthStreamingMode(bytes.size)
                connection.outputStream.use { it.write(bytes) }
            }
            val status = connection.responseCode
            val stream = if (status < 400) connection.inputStream else connection.errorStream
            val message = stream?.bufferedReader(Charsets.UTF_8)?.use { reader ->
                val buffer = CharArray(4_096)
                val content = StringBuilder()
                while (content.length <= 256_000) {
                    val length = reader.read(buffer)
                    if (length < 0) break
                    content.append(buffer, 0, length)
                }
                content.takeIf { it.length <= 256_000 }?.toString()
            }
            val json = message?.let { runCatching { JSONObject(it) }.getOrNull() } ?: JSONObject()
            HttpResult(status, json)
        } catch (_: IOException) {
            // The phone had a network but no answer came (timeout, refused): not "no signal".
            HttpResult(HttpResult.NO_RESPONSE)
        } finally {
            connection.disconnect()
        }
    }
}
