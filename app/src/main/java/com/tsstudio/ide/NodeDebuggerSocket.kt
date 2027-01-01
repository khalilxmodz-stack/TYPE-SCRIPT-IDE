package com.tsstudio.ide

import android.net.Uri
import android.webkit.WebView
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * A loopback-only Chrome DevTools Protocol transport for the embedded Node.js worker.
 * Node's Inspector URL contains a random token; it is kept in memory and never shared externally.
 */
class NodeDebuggerSocket(private val webView: WebView) {
    private val client = OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .writeTimeout(8, TimeUnit.SECONDS)
        .build()

    @Volatile
    private var socket: WebSocket? = null

    @Synchronized
    fun connect(url: String): String {
        val uri = try { Uri.parse(url) } catch (_: Exception) {
            return result(false, "Invalid Node.js Inspector address.")
        }
        val host = uri.host.orEmpty()
        val path = uri.encodedPath.orEmpty()
        if (uri.scheme != "ws" ||
            (host != "127.0.0.1" && host != "localhost") ||
            uri.port !in 1..65535 ||
            !path.matches(Regex("/[A-Fa-f0-9-]{24,64}")) ||
            uri.query != null || uri.fragment != null || uri.userInfo != null
        ) {
            return result(false, "Debugger connections are restricted to the local Node.js Inspector.")
        }

        socket?.cancel()
        socket = null
        return try {
            val next = client.newWebSocket(
                Request.Builder().url(url).build(),
                object : WebSocketListener() {
                    override fun onOpen(webSocket: WebSocket, response: Response) {
                        if (socket === webSocket) {
                            deliver("window.tsStudioDebuggerConnected && window.tsStudioDebuggerConnected(true, '');")
                        } else {
                            webSocket.close(1000, "Superseded debugger connection")
                        }
                    }

                    override fun onMessage(webSocket: WebSocket, text: String) {
                        if (socket === webSocket) {
                            deliver("window.tsStudioDebuggerMessage && window.tsStudioDebuggerMessage(" +
                                JSONObject.quote(text) + ");")
                        }
                    }

                    override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                        if (socket === webSocket) {
                            socket = null
                            deliver("window.tsStudioDebuggerConnected && window.tsStudioDebuggerConnected(false, " +
                                JSONObject.quote(reason.ifBlank { "Debugger connection closed." }) + ");")
                        }
                    }

                    override fun onFailure(webSocket: WebSocket, error: Throwable, response: Response?) {
                        if (socket === webSocket) socket = null
                        deliver("window.tsStudioDebuggerConnected && window.tsStudioDebuggerConnected(false, " +
                            JSONObject.quote(error.message ?: "Unable to connect to Node.js Inspector.") + ");")
                    }
                }
            )
            socket = next
            result(true, "Connecting to the local Node.js Inspector.")
        } catch (error: Exception) {
            result(false, error.message ?: "Unable to connect to Node.js Inspector.")
        }
    }

    fun send(messageJson: String): String {
        if (messageJson.length > 512 * 1024) {
            return result(false, "Debugger message exceeds the 512 KB limit.")
        }
        try {
            val message = JSONObject(messageJson)
            if (!message.has("id") || message.optString("method").isBlank()) {
                return result(false, "Invalid Chrome DevTools Protocol message.")
            }
        } catch (_: Exception) {
            return result(false, "Invalid debugger message JSON.")
        }
        val current = socket ?: return result(false, "Debugger is not connected.")
        return if (current.send(messageJson)) result(true, "Debugger command sent.")
        else result(false, "Debugger connection is not writable.")
    }

    @Synchronized
    fun disconnect(): String {
        val current = socket
        socket = null
        current?.close(1000, "TS Studio debugger closed")
        return result(true, "Debugger disconnected.")
    }

    private fun deliver(script: String) {
        webView.post {
            try { webView.evaluateJavascript(script, null) } catch (_: Exception) {}
        }
    }

    private fun result(ok: Boolean, message: String): String =
        JSONObject().put("ok", ok).put("message", message).toString()
}
