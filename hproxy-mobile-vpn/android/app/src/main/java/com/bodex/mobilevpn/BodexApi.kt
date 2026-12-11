package com.bodex.mobilevpn

import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL

class ApiException(val status: Int, val payload: JSONObject) :
    Exception(payload.optString("error", "HTTP $status")) {
    fun paymentUrl(): String? {
        val provider = payload.optJSONObject("provider")
        return provider?.optString("payUrl")?.takeIf { it.startsWith("https://") }
            ?: payload.optString("payUrl").takeIf { it.startsWith("https://") }
    }
}

object BodexApi {
    // Replace through -PbodexApiBaseUrl=https://YOUR-WORKER.workers.dev at build time.
    const val BASE_URL = BuildConfig.BODEX_API_BASE_URL

    fun call(path: String, method: String = "GET", token: String? = null, body: JSONObject? = null): JSONObject {
        require(BASE_URL.startsWith("https://")) { "BODEX API URL is not configured" }
        val connection = (URL(BASE_URL.trimEnd('/') + path).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 15000
            readTimeout = 20000
            setRequestProperty("Accept", "application/json")
            if (token != null) setRequestProperty("Authorization", "Bearer $token")
            if (body != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
            }
        }
        try {
            if (body != null) connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val text = stream?.use { input -> BufferedReader(InputStreamReader(input)).readText() }.orEmpty()
            val payload = try { JSONObject(text) } catch (_: Exception) { JSONObject().put("error", "Invalid API response") }
            if (status !in 200..299) throw ApiException(status, payload)
            return payload
        } finally {
            connection.disconnect()
        }
    }
}
