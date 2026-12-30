package com.tsstudio.ide

import android.app.Activity
import android.app.AlertDialog
import android.graphics.Color
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.JsPromptResult
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

class MainActivity : Activity() {
    private lateinit var webView: WebView
    private lateinit var workspace: File

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        window.statusBarColor = Color.rgb(17, 19, 24)
        window.navigationBarColor = Color.rgb(17, 19, 24)

        workspace = File(filesDir, "workspace").apply { mkdirs() }
        createStarterFile()

        webView = WebView(this).apply {
            setBackgroundColor(Color.rgb(17, 19, 24))
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = true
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
                        .setTitle("Create File")
                        .setMessage(message ?: "Enter a file path")
                        .setView(input)
                        .setPositiveButton("Create") { _, _ ->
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
            }
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(
                    view: WebView,
                    request: WebResourceRequest
                ): Boolean {
                    val url = request.url
                    return url.scheme != "file" ||
                        !url.path.orEmpty().startsWith("/android_asset/")
                }
            }
        }

        setContentView(webView)
        webView.loadUrl("file:///android_asset/editor/index.html")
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
        if (relativePath.isBlank() || relativePath.startsWith("/") || relativePath.contains('\\')) {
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
                if (depth > 12 || result.length() >= 500) return
                val children = directory.listFiles()
                    ?.filter { !it.name.startsWith(".") }
                    ?.sortedWith(compareBy<File> { !it.isDirectory }.thenBy { it.name.lowercase() })
                    ?: return

                for (child in children) {
                    if (result.length() >= 500) break
                    val relative = if (parent.isEmpty()) child.name else parent + "/" + child.name
                    result.put(
                        JSONObject()
                            .put("path", relative)
                            .put("name", child.name)
                            .put("isDirectory", child.isDirectory)
                    )
                    if (child.isDirectory) visit(child, relative, depth + 1)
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
            if (file.exists()) return response(false, "A file with that name already exists.")

            return try {
                file.parentFile?.mkdirs()
                if (file.createNewFile()) response(true, "File created.")
                else response(false, "Unable to create the file.")
            } catch (_: Exception) {
                response(false, "Unable to create the file.")
            }
        }

        @JavascriptInterface
        fun deleteFile(relativePath: String): String {
            val file = resolveSafeFile(relativePath)
                ?: return response(false, "Invalid file path.")
            if (!file.isFile) return response(false, "File not found.")
            return if (file.delete()) response(true, "File deleted.")
            else response(false, "Unable to delete the file.")
        }
    }

    companion object {
        private const val MAX_FILE_BYTES = 2 * 1024 * 1024
    }
}
