package com.tsstudio.ide

import android.app.Activity
import android.app.AlertDialog
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader
import android.widget.EditText
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

class MainActivity : Activity() {
    private lateinit var webView: WebView
    private lateinit var workspace: File
    private lateinit var assetLoader: WebViewAssetLoader

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        window.statusBarColor = Color.rgb(17, 19, 24)
        window.navigationBarColor = Color.rgb(17, 19, 24)

        workspace = File(filesDir, "workspace").apply { mkdirs() }
        assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()
        createStarterFile()

        webView = WebView(this).apply {
            setBackgroundColor(Color.rgb(17, 19, 24))
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.javaScriptCanOpenWindowsAutomatically = false
            settings.setSupportMultipleWindows(false)

            addJavascriptInterface(WorkspaceBridge(), "AndroidBridge")
            webChromeClient = object : WebChromeClient() {
                override fun onJsPrompt(
                    view: WebView?,
                    url: String?,
                    message: String?,
                    defaultValue: String?,
                    result: JsPromptResult?
                ): Boolean {
                    val input = EditText(this@MainActivity).apply {
                        setSingleLine(true)
                        setText(defaultValue.orEmpty())
                        selectAll()
                    }

                    AlertDialog.Builder(this@MainActivity)
                        .setTitle("TS Studio")
                        .setMessage(message ?: "Enter a value")
                        .setView(input)
                        .setPositiveButton("Continue") { _, _ ->
                            result?.confirm(input.text.toString())
                        }
                        .setNegativeButton("Cancel") { _, _ ->
                            result?.cancel()
                        }
                        .setOnCancelListener {
                            result?.cancel()
                        }
                        .show()
                    return true
                }

                override fun onJsConfirm(
                    view: WebView?,
                    url: String?,
                    message: String?,
                    result: JsResult?
                ): Boolean {
                    AlertDialog.Builder(this@MainActivity)
                        .setTitle("TS Studio")
                        .setMessage(message ?: "Are you sure?")
                        .setPositiveButton("Confirm") { _, _ -> result?.confirm() }
                        .setNegativeButton("Cancel") { _, _ -> result?.cancel() }
                        .setOnCancelListener { result?.cancel() }
                        .show()
                    return true
                }
            }

            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest
                ): WebResourceResponse? {
                    return assetLoader.shouldInterceptRequest(request.url)
                }

                override fun shouldOverrideUrlLoading(
                    view: WebView,
                    request: WebResourceRequest
                ): Boolean {
                    val uri: Uri = request.url
                    return uri.scheme != "https" ||
                        uri.host != WebViewAssetLoader.DEFAULT_DOMAIN
                }
            }
        }

        setContentView(webView)
        webView.loadUrl("https://appassets.androidplatform.net/assets/editor/index.html")
    }

    private fun createStarterFile() {
        val starter = File(workspace, "main.ts")
        if (!starter.exists()) {
            starter.writeText(
                """// Welcome to TS Studio
const message: string = "Hello, TypeScript!";
console.log(message);
""".trimIndent() + "\n",
                Charsets.UTF_8
            )
        }
    }

    private fun resolveSafeFile(relativePath: String): File? {
        if (
            relativePath.isBlank() ||
            relativePath.startsWith("/") ||
            relativePath.contains('\\') ||
            relativePath.length > MAX_PATH_LENGTH
        ) {
            return null
        }

        val segments = relativePath.split("/")
        if (segments.any { it.isBlank() || it == "." || it == ".." }) {
            return null
        }

        return try {
            val root = workspace.canonicalFile
            val candidate = File(root, relativePath).canonicalFile
            if (candidate.path.startsWith(root.path + File.separator)) candidate else null
        } catch (_: Exception) {
            null
        }
    }

    private fun response(
        ok: Boolean,
        message: String = "",
        content: String? = null
    ): String {
        val json = JSONObject().put("ok", ok).put("message", message)
        if (content != null) json.put("content", content)
        return json.toString()
    }

    private inner class WorkspaceBridge {
        @JavascriptInterface
        fun listFiles(): String {
            val result = JSONArray()

            fun visit(directory: File, parent: String, depth: Int) {
                if (depth > MAX_TREE_DEPTH || result.length() >= MAX_TREE_ITEMS) return

                val children = directory.listFiles()
                    ?.filter { !it.name.startsWith(".") }
                    ?.sortedWith(
                        compareBy<File> { !it.isDirectory }
                            .thenBy { it.name.lowercase() }
                    )
                    ?: return

                for (child in children) {
                    if (result.length() >= MAX_TREE_ITEMS) break

                    val relative = if (parent.isEmpty()) {
                        child.name
                    } else {
                        parent + "/" + child.name
                    }

                    result.put(
                        JSONObject()
                            .put("path", relative)
                            .put("name", child.name)
                            .put("isDirectory", child.isDirectory)
                    )

                    if (child.isDirectory) {
                        visit(child, relative, depth + 1)
                    }
                }
            }

            visit(workspace, "", 0)
            return JSONObject().put("ok", true).put("files", result).toString()
        }

        @JavascriptInterface
        fun readFile(relativePath: String): String {
            val file = resolveSafeFile(relativePath)
                ?: return response(false, "Invalid file path.")
            if (!file.isFile) return response(false, "File not found.")
            if (file.length() > MAX_FILE_BYTES) {
                return response(false, "This file is larger than the 2 MB editor limit.")
            }

            return try {
                response(true, content = file.readText(Charsets.UTF_8))
            } catch (_: Exception) {
                response(false, "Unable to read this file.")
            }
        }

        @JavascriptInterface
        fun saveFile(relativePath: String, content: String): String {
            val file = resolveSafeFile(relativePath)
                ?: return response(false, "Invalid file path.")
            if (content.toByteArray(Charsets.UTF_8).size > MAX_FILE_BYTES) {
                return response(false, "Files are limited to 2 MB in this version.")
            }
            if (file.exists() && !file.isFile) {
                return response(false, "The selected path is a folder.")
            }

            return try {
                file.parentFile?.mkdirs()
                val temporary = File(file.parentFile, file.name + ".tmp")
                temporary.writeText(content, Charsets.UTF_8)

                if (file.exists() && !file.delete()) {
                    temporary.delete()
                    return response(false, "Unable to replace the existing file.")
                }

                if (!temporary.renameTo(file)) {
                    temporary.delete()
                    return response(false, "Unable to save the file.")
                }

                response(true, "Saved.")
            } catch (_: Exception) {
                response(false, "Unable to save the file.")
            }
        }

        @JavascriptInterface
        fun createFile(relativePath: String): String {
            val file = resolveSafeFile(relativePath)
                ?: return response(false, "Invalid file path.")
            if (file.exists()) return response(false, "An item with that name already exists.")

            return try {
                file.parentFile?.mkdirs()
                if (file.createNewFile()) response(true, "File created.")
                else response(false, "Unable to create the file.")
            } catch (_: Exception) {
                response(false, "Unable to create the file.")
            }
        }

        @JavascriptInterface
        fun createDirectory(relativePath: String): String {
            val directory = resolveSafeFile(relativePath)
                ?: return response(false, "Invalid folder path.")
            if (directory.exists()) {
                return response(false, "An item with that name already exists.")
            }

            return try {
                if (directory.mkdirs()) response(true, "Folder created.")
                else response(false, "Unable to create the folder.")
            } catch (_: Exception) {
                response(false, "Unable to create the folder.")
            }
        }

        @JavascriptInterface
        fun renameEntry(oldRelativePath: String, newRelativePath: String): String {
            val source = resolveSafeFile(oldRelativePath)
                ?: return response(false, "Invalid source path.")
            val destination = resolveSafeFile(newRelativePath)
                ?: return response(false, "Invalid destination path.")

            if (!source.exists()) return response(false, "The selected item no longer exists.")
            if (destination.exists()) return response(false, "An item with that name already exists.")

            if (
                source.isDirectory &&
                destination.path.startsWith(source.path + File.separator)
            ) {
                return response(false, "A folder cannot be moved inside itself.")
            }

            return try {
                destination.parentFile?.mkdirs()
                if (source.renameTo(destination)) response(true, "Item renamed.")
                else response(false, "Unable to rename this item.")
            } catch (_: Exception) {
                response(false, "Unable to rename this item.")
            }
        }

        @JavascriptInterface
        fun deleteEntry(relativePath: String): String {
            val entry = resolveSafeFile(relativePath)
                ?: return response(false, "Invalid item path.")
            if (!entry.exists()) return response(false, "The selected item no longer exists.")

            return try {
                val deleted = if (entry.isDirectory) {
                    entry.deleteRecursively()
                } else {
                    entry.delete()
                }

                if (deleted) response(true, "Item deleted.")
                else response(false, "Unable to delete this item.")
            } catch (_: Exception) {
                response(false, "Unable to delete this item.")
            }
        }
    }

    companion object {
        private const val MAX_FILE_BYTES = 2 * 1024 * 1024
        private const val MAX_PATH_LENGTH = 512
        private const val MAX_TREE_DEPTH = 16
        private const val MAX_TREE_ITEMS = 2000
    }
}
