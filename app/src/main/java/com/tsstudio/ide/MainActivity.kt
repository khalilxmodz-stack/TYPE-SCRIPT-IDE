package com.tsstudio.ide

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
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
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.util.concurrent.atomic.AtomicLong
import java.util.zip.ZipInputStream

class MainActivity : Activity() {
    private lateinit var webView: WebView
    private lateinit var workspace: File
    private lateinit var assetLoader: WebViewAssetLoader
    private lateinit var nodeHome: File
    private lateinit var nodeIpc: File
    private lateinit var nodeCommands: File
    private lateinit var nodeEvents: File
    private lateinit var nodeStatusFile: File
    private lateinit var projectStorage: ProjectStorageManager
    private lateinit var debuggerSocket: NodeDebuggerSocket

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        window.statusBarColor = Color.rgb(17, 19, 24)
        window.navigationBarColor = Color.rgb(17, 19, 24)

        workspace = File(filesDir, "workspace").apply { mkdirs() }
        nodeHome = File(filesDir, "node-runtime").apply { mkdirs() }
        nodeIpc = File(filesDir, "node-ipc").apply { mkdirs() }
        nodeCommands = File(nodeIpc, "commands").apply { mkdirs() }
        nodeEvents = File(nodeIpc, "events.ndjson")
        nodeStatusFile = File(nodeIpc, "runtime-status.json")
        if (!nodeEvents.exists()) nodeEvents.createNewFile()
        if (!NodeRuntimeState.started) writeNodeStatus("stopped", "Node.js has not been started.")
        projectStorage = ProjectStorageManager(this, workspace, { !hasActiveProjectTask() }) { message, success ->
            notifyWorkspaceChanged(message, success)
        }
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
            addJavascriptInterface(NodeRuntimeBridge(), "NodeBridge")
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

        debuggerSocket = NodeDebuggerSocket(webView)
        setContentView(webView)
        webView.loadUrl("https://appassets.androidplatform.net/assets/editor/index.html")
    }

    override fun onDestroy() {
        if (::debuggerSocket.isInitialized) debuggerSocket.disconnect()
        super.onDestroy()
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (::projectStorage.isInitialized) {
            projectStorage.handleActivityResult(requestCode, resultCode, data)
        }
    }

    private fun hasActiveProjectTask(): Boolean {
        if (!nodeEvents.isFile) return false
        var runActive = false
        var npmActive = false
        var gitActive = false
        return try {
            nodeEvents.forEachLine(Charsets.UTF_8) { line ->
                try {
                    when (JSONObject(line).optString("type")) {
                        "run_started" -> runActive = true
                        "run_finished" -> runActive = false
                        "npm_started" -> npmActive = true
                        "npm_finished" -> npmActive = false
                        "git_started" -> gitActive = true
                        "git_finished" -> gitActive = false
                    }
                } catch (_: Exception) {
                }
            }
            runActive || npmActive || gitActive
        } catch (_: Exception) {
            false
        }
    }

    private fun notifyWorkspaceChanged(message: String, success: Boolean) {
        if (!::webView.isInitialized) return
        val script = "window.tsStudioWorkspaceChanged && window.tsStudioWorkspaceChanged(" +
            JSONObject.quote(message) + "," + success + ");"
        webView.post { webView.evaluateJavascript(script, null) }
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
        createStarterNodeFiles()
    }

    private fun createStarterNodeFiles() {
        val packageFile = File(workspace, "package.json")
        if (!packageFile.exists()) {
            packageFile.writeText(
                """{
  "name": "ts-studio-project",
  "version": "1.0.0",
  "private": true,
  "type": "commonjs",
  "scripts": {
    "start": "node server.js"
  }
}
""".trimIndent() + "\n",
                Charsets.UTF_8
            )
        }

        val serverFile = File(workspace, "server.js")
        if (!serverFile.exists()) {
            serverFile.writeText(
                """const http = require("node:http");

const port = Number(process.env.PORT || 3000);

const server = http.createServer((request, response) => {
  response.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
  response.end("Hello from TS Studio Node.js Runtime!\\n");
});

server.listen(port, "0.0.0.0", () => {
  console.log("Server listening on http://0.0.0.0:" + port);
});
""".trimIndent() + "\n",
                Charsets.UTF_8
            )
        }
    }

    private fun writeNodeStatus(status: String, message: String = "") {
        try {
            nodeStatusFile.parentFile?.mkdirs()
            nodeStatusFile.writeText(
                JSONObject()
                    .put("status", status)
                    .put("message", message)
                    .put("updatedAt", System.currentTimeMillis())
                    .toString(),
                Charsets.UTF_8
            )
        } catch (_: Exception) {
        }
    }

    private fun copyRuntimeAsset(assets: android.content.res.AssetManager, name: String, destination: File) {
        destination.parentFile?.mkdirs()
        assets.open("node-runtime/" + name).use { input ->
            FileOutputStream(destination).use { output -> input.copyTo(output) }
        }
    }

    private fun installNpmBundle(assets: android.content.res.AssetManager) {
        val npmCli = File(nodeHome, "npm/node_modules/npm/bin/npm-cli.js")
        if (npmCli.isFile) return

        val zipFile = File(nodeHome, "npm-bundle.zip")
        assets.open("node-runtime/npm-bundle.zip").use { input ->
            FileOutputStream(zipFile).use { output -> input.copyTo(output) }
        }

        val destinationRoot = File(nodeHome, "npm").canonicalFile
        destinationRoot.mkdirs()
        ZipInputStream(FileInputStream(zipFile)).use { zip ->
            while (true) {
                val entry = zip.nextEntry ?: break
                val destination = File(destinationRoot, entry.name).canonicalFile
                if (!destination.path.startsWith(destinationRoot.path + File.separator)) {
                    throw SecurityException("Invalid npm bundle entry path.")
                }
                if (entry.isDirectory) {
                    destination.mkdirs()
                } else {
                    destination.parentFile?.mkdirs()
                    FileOutputStream(destination).use { output -> zip.copyTo(output) }
                }
                zip.closeEntry()
            }
        }
        zipFile.delete()
        if (!npmCli.isFile) throw IllegalStateException("The bundled npm CLI is incomplete.")
    }

    private fun installGitBundle(assets: android.content.res.AssetManager) {
        val gitPackage = File(nodeHome, "git/node_modules/isomorphic-git/package.json")
        if (gitPackage.isFile) return

        val zipFile = File(nodeHome, "git-bundle.zip")
        assets.open("node-runtime/git-bundle.zip").use { input ->
            FileOutputStream(zipFile).use { output -> input.copyTo(output) }
        }

        val destinationRoot = File(nodeHome, "git").canonicalFile
        destinationRoot.mkdirs()
        ZipInputStream(FileInputStream(zipFile)).use { zip ->
            while (true) {
                val entry = zip.nextEntry ?: break
                val destination = File(destinationRoot, entry.name).canonicalFile
                if (destination.path != destinationRoot.path &&
                    !destination.path.startsWith(destinationRoot.path + File.separator)
                ) {
                    throw SecurityException("Invalid Git bundle entry path.")
                }
                if (entry.isDirectory) {
                    destination.mkdirs()
                } else {
                    destination.parentFile?.mkdirs()
                    FileOutputStream(destination).use { output -> zip.copyTo(output) }
                }
                zip.closeEntry()
            }
        }
        zipFile.delete()
        if (!gitPackage.isFile) throw IllegalStateException("The bundled isomorphic-git runtime is incomplete.")
    }

    private fun ensureNodeRuntimeStarted() {
        synchronized(NodeRuntimeState.lock) {
            if (NodeRuntimeState.started) return
            NodeRuntimeState.started = true
            NodeRuntimeState.status = "preparing"

            val appContext = applicationContext
            val workspacePath = workspace.absolutePath
            val runtimeHome = nodeHome
            val ipcDirectory = nodeIpc
            val cachePath = File(cacheDir, "node-runtime").apply { mkdirs() }
            val statusPath = nodeStatusFile.absolutePath

            val thread = Thread({
                try {
                    copyRuntimeAsset(appContext.assets, "bootstrap.cjs", File(runtimeHome, "bootstrap.cjs"))
                    copyRuntimeAsset(appContext.assets, "run-worker.cjs", File(runtimeHome, "run-worker.cjs"))
                    copyRuntimeAsset(appContext.assets, "npm-worker.cjs", File(runtimeHome, "npm-worker.cjs"))
                    copyRuntimeAsset(appContext.assets, "git-worker.cjs", File(runtimeHome, "git-worker.cjs"))
                    installNpmBundle(appContext.assets)
                    installGitBundle(appContext.assets)

                    val temporaryPath = File(cachePath, "tmp").apply { mkdirs() }.absolutePath
                    val homePath = File(runtimeHome, "home").apply { mkdirs() }.absolutePath
                    val compileCachePath = File(cachePath, "compile-cache").apply { mkdirs() }.absolutePath
                    val bootstrap = File(runtimeHome, "bootstrap.cjs")
                    val npmCli = File(runtimeHome, "npm/node_modules/npm/bin/npm-cli.js")

                    NodeNative.loadLibraries()
                    NodeRuntimeState.status = "starting"
                    writeNodeStatus("starting", "Starting embedded Node.js 24 runtime.")

                    val arguments = arrayOf(
                        "node",
                        bootstrap.absolutePath,
                        workspacePath,
                        ipcDirectory.absolutePath,
                        npmCli.absolutePath,
                        statusPath
                    )
                    val exitCode = NodeNative.startNodeWithArguments(
                        arguments,
                        workspacePath,
                        temporaryPath,
                        homePath,
                        compileCachePath
                    )
                    NodeRuntimeState.status = "stopped"
                    writeNodeStatus("stopped", "Node.js exited with code " + exitCode + ".")
                    synchronized(NodeRuntimeState.lock) {
                        NodeRuntimeState.started = false
                        NodeRuntimeState.thread = null
                    }
                } catch (error: Throwable) {
                    NodeRuntimeState.status = "failed"
                    writeNodeStatus("failed", error.message ?: "Unable to start embedded Node.js.")
                    synchronized(NodeRuntimeState.lock) {
                        NodeRuntimeState.started = false
                    }
                }
            }, "TSStudio-NodeRuntime")
            thread.isDaemon = true
            NodeRuntimeState.thread = thread
            thread.start()
        }
    }

    private fun enqueueNodeCommand(command: JSONObject): String {
        ensureNodeRuntimeStarted()
        val id = System.currentTimeMillis().toString() + "-" +
            NodeRuntimeState.commandCounter.incrementAndGet()
        val temporary = File(nodeCommands, id + ".tmp")
        val ready = File(nodeCommands, id + ".cmd")
        temporary.writeText(command.toString() + "\n", Charsets.UTF_8)
        if (!temporary.renameTo(ready)) {
            temporary.delete()
            throw IllegalStateException("Unable to queue Node.js command.")
        }
        return id
    }

    private inner class NodeRuntimeBridge {
        @JavascriptInterface
        fun sendCommand(commandJson: String): String {
            return try {
                if (commandJson.length > 16 * 1024) {
                    return JSONObject().put("ok", false).put("message", "Command is too large.").toString()
                }
                val request = JSONObject(commandJson)
                val action = request.optString("action")

                val queued = when (action) {
                    "run" -> {
                        val entryPath = request.optString("entry")
                        val entry = resolveSafeFile(entryPath)
                            ?: return JSONObject().put("ok", false).put("message", "Invalid entry file path.").toString()
                        if (!entry.isFile) {
                            return JSONObject().put("ok", false).put("message", "Entry file does not exist.").toString()
                        }
                        val extension = entry.extension.lowercase()
                        if (extension !in setOf("js", "cjs", "mjs", "ts", "cts", "mts")) {
                            return JSONObject().put("ok", false).put("message", "Supported files: .js, .cjs, .mjs, .ts, .cts and .mts.").toString()
                        }
                        enqueueNodeCommand(
                            JSONObject()
                                .put("action", "run")
                                .put("entry", entryPath)
                                .put("args", request.optJSONArray("args") ?: JSONArray())
                                .put("debug", request.optBoolean("debug", false))
                        )
                    }
                    "debug_start" -> enqueueNodeCommand(JSONObject().put("action", "debug_start"))
                    "stop" -> enqueueNodeCommand(JSONObject().put("action", "stop"))
                    "stdin" -> {
                        val input = request.optString("text")
                        if (input.length > 8000) {
                            return JSONObject().put("ok", false).put("message", "Input is too large.").toString()
                        }
                        enqueueNodeCommand(JSONObject().put("action", "stdin").put("text", input))
                    }
                    "stdin_eof" -> enqueueNodeCommand(JSONObject().put("action", "stdin_eof"))
                    "npm" -> {
                        val operation = request.optString("operation")
                        if (operation !in setOf("install", "ci", "uninstall", "list", "run", "start", "update", "outdated")) {
                            return JSONObject().put("ok", false).put("message", "Supported npm operations: install, ci, uninstall, list, run, start, update, outdated.").toString()
                        }
                        val packages = request.optJSONArray("packages") ?: JSONArray()
                        if (packages.length() > 100) {
                            return JSONObject().put("ok", false).put("message", "Too many npm arguments.").toString()
                        }
                        if (operation == "ci" && packages.length() > 0) {
                            return JSONObject().put("ok", false).put("message", "npm ci does not accept package names here.").toString()
                        }
                        val validatedPackages = JSONArray()
                        for (index in 0 until packages.length()) {
                            val value = packages.optString(index).trim()
                            val validScript = operation == "run" || operation == "start"
                            val valid = if (validScript && index == 0) {
                                value.matches(Regex("[A-Za-z0-9_.:-]{1,100}"))
                            } else if (validScript) {
                                value.isNotBlank() &&
                                    value.length <= 500 &&
                                    !value.contains("\n") &&
                                    !value.contains("\r")
                            } else {
                                value.isNotBlank() &&
                                    !value.startsWith("-") &&
                                    !value.contains("..") &&
                                    value.matches(Regex("[A-Za-z0-9@][A-Za-z0-9@._/~:+-]{0,180}"))
                            }
                            if (!valid) {
                                return JSONObject().put("ok", false).put("message", "Invalid npm argument: " + value).toString()
                            }
                            validatedPackages.put(value)
                        }
                        if (operation == "uninstall" && validatedPackages.length() == 0) {
                            return JSONObject().put("ok", false).put("message", "Enter at least one package to uninstall.").toString()
                        }
                        enqueueNodeCommand(
                            JSONObject()
                                .put("action", "npm")
                                .put("operation", operation)
                                .put("packages", validatedPackages)
                        )
                    }
                    "git" -> {
                        val operation = request.optString("operation")
                        val allowed = setOf(
                            "init", "status", "stage", "unstage", "commit", "log", "branches",
                            "checkout", "remote_add", "remote_list", "remote_remove", "clone",
                            "fetch", "pull", "push"
                        )
                        if (operation !in allowed) {
                            return JSONObject().put("ok", false).put("message", "Unsupported Git operation.").toString()
                        }

                        val directory = request.optString("directory", ".").ifBlank { "." }
                        val folder = request.optString("folder", "repository").ifBlank { "repository" }
                        fun safeRelative(value: String, allowDot: Boolean): Boolean {
                            if (value == "." && allowDot) return true
                            if (value.isBlank() || value.length > 512 || value.startsWith("/") ||
                                value.contains('\\') || value.split("/").any {
                                    it.isBlank() || it == "." || it == ".." ||
                                        it.any { ch -> ch.code < 32 || ch.code == 127 }
                                }
                            ) return false
                            return true
                        }
                        if (operation != "clone" && !safeRelative(directory, true)) {
                            return JSONObject().put("ok", false).put("message", "Invalid repository folder path.").toString()
                        }
                        if (operation == "clone" && !safeRelative(folder, false)) {
                            return JSONObject().put("ok", false).put("message", "Invalid clone destination folder.").toString()
                        }

                        val branch = request.optString("branch")
                        if (branch.isNotBlank() &&
                            (branch.length > 120 ||
                                !branch.matches(Regex("[A-Za-z0-9][A-Za-z0-9._/-]*")) ||
                                branch.contains("..") || branch.endsWith("/") || branch.endsWith(".") ||
                                branch.contains("//") ||
                                branch.split("/").any { it.startsWith(".") || it.endsWith(".lock") }
                            )
                        ) {
                            return JSONObject().put("ok", false).put("message", "Invalid Git branch name.").toString()
                        }

                        val remote = request.optString("remote", "origin").ifBlank { "origin" }
                        if (!remote.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,63}"))) {
                            return JSONObject().put("ok", false).put("message", "Invalid Git remote name.").toString()
                        }

                        val url = request.optString("url")
                        if (operation == "clone" || operation == "remote_add") {
                            val uri = try { java.net.URI(url) } catch (_: Exception) { null }
                            if (uri == null || uri.scheme != "https" || uri.host.isNullOrBlank() ||
                                uri.userInfo != null || uri.rawQuery != null ||
                                uri.rawFragment != null || (uri.port != -1 && uri.port != 443)
                            ) {
                                return JSONObject().put("ok", false)
                                    .put("message", "Git remotes must be HTTPS URLs without embedded credentials.").toString()
                            }
                        }

                        val token = request.optString("token")
                        val username = request.optString("username", "x-access-token")
                        if (token.length > 8192 || token.any { it == '\r' || it == '\n' || it.code == 0 } ||
                            username.length > 256 || username.any { it == '\r' || it == '\n' || it.code == 0 }
                        ) {
                            return JSONObject().put("ok", false).put("message", "Invalid temporary Git credentials.").toString()
                        }

                        val message = request.optString("message")
                        val authorName = request.optString("authorName")
                        val authorEmail = request.optString("authorEmail")
                        if (message.length > 2000 || message.contains('\u0000') ||
                            authorName.length > 120 || authorName.any { it == '\r' || it == '\n' || it.code == 0 } ||
                            authorEmail.length > 254 || authorEmail.any { it.isWhitespace() || it.code == 0 }
                        ) {
                            return JSONObject().put("ok", false).put("message", "Git commit details exceed safe limits.").toString()
                        }

                        enqueueNodeCommand(
                            JSONObject()
                                .put("action", "git")
                                .put("operation", operation)
                                .put("directory", directory)
                                .put("folder", folder)
                                .put("url", url)
                                .put("remote", remote)
                                .put("branch", branch)
                                .put("createBranch", request.optBoolean("createBranch", false))
                                .put("message", message)
                                .put("authorName", authorName)
                                .put("authorEmail", authorEmail)
                                .put("username", username)
                                .put("token", token)
                        )
                    }
                    else -> return JSONObject().put("ok", false).put("message", "Unknown Node.js command.").toString()
                }

                JSONObject().put("ok", true).put("commandId", queued).put("message", "Command queued.").toString()
            } catch (error: Exception) {
                JSONObject().put("ok", false).put("message", error.message ?: "Unable to queue Node.js command.").toString()
            }
        }

        @JavascriptInterface
        fun setBackgroundMode(enabled: Boolean): String {
            return try {
                if (enabled) {
                    if (!NodeRuntimeState.started) {
                        return JSONObject().put("ok", false)
                            .put("message", "Start a Node.js project before enabling background mode.").toString()
                    }
                    if (Build.VERSION.SDK_INT >= 33 &&
                        checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                    ) {
                        runOnUiThread {
                            requestPermissions(
                                arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                                REQUEST_NOTIFICATION_PERMISSION
                            )
                        }
                        return JSONObject().put("ok", false)
                            .put("message", "Allow notifications, then tap Background again to keep the server visible.").toString()
                    }
                    val intent = Intent(this@MainActivity, NodeRuntimeService::class.java)
                        .setAction(NodeRuntimeService.ACTION_START)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(intent)
                    else startService(intent)
                    JSONObject().put("ok", true).put("message", "Foreground service started.").toString()
                } else {
                    stopService(Intent(this@MainActivity, NodeRuntimeService::class.java))
                    JSONObject().put("ok", true).put("message", "Foreground service stopped.").toString()
                }
            } catch (error: Exception) {
                JSONObject().put("ok", false)
                    .put("message", error.message ?: "Unable to change foreground-service mode.").toString()
            }
        }
        @JavascriptInterface
        fun pollEvents(cursor: Long): String {
            return try {
                val events = JSONArray()
                var nextCursor = cursor
                if (nodeEvents.isFile) {
                    RandomAccessFile(nodeEvents, "r").use { file ->
                        val length = file.length()
                        val start = if (cursor < 0L || cursor > length) 0L else cursor
                        file.seek(start)
                        val maxBytes = minOf(256 * 1024L, length - start).toInt()
                        if (maxBytes > 0) {
                            val bytes = ByteArray(maxBytes)
                            val count = file.read(bytes)
                            if (count > 0) {
                                val chunk = String(bytes, 0, count, Charsets.UTF_8)
                                val lastNewline = chunk.lastIndexOf('\n')
                                if (lastNewline >= 0) {
                                    val complete = chunk.substring(0, lastNewline + 1)
                                    nextCursor = start + complete.toByteArray(Charsets.UTF_8).size
                                    complete.lineSequence().filter { it.isNotBlank() }.forEach { line ->
                                        try { events.put(JSONObject(line)) } catch (_: Exception) {}
                                    }
                                } else {
                                    nextCursor = start
                                }
                            }
                        } else {
                            nextCursor = start
                        }
                    }
                }

                val runtime = if (nodeStatusFile.isFile) {
                    try {
                        JSONObject(nodeStatusFile.readText(Charsets.UTF_8))
                    } catch (_: Exception) {
                        JSONObject().put("status", NodeRuntimeState.status)
                    }
                } else {
                    JSONObject().put("status", NodeRuntimeState.status)
                }

                JSONObject()
                    .put("cursor", nextCursor)
                    .put("events", events)
                    .put("runtime", runtime)
                    .toString()
            } catch (error: Exception) {
                JSONObject()
                    .put("cursor", 0)
                    .put("events", JSONArray())
                    .put("error", error.message ?: "Unable to read Node.js events.")
                    .toString()
            }
        }

        @JavascriptInterface
        fun connectDebugger(url: String): String = debuggerSocket.connect(url)

        @JavascriptInterface
        fun sendDebuggerMessage(messageJson: String): String = debuggerSocket.send(messageJson)

        @JavascriptInterface
        fun disconnectDebugger(): String = debuggerSocket.disconnect()

        @JavascriptInterface
        fun importProjectFolder(): String = projectStorage.importProjectFolder()

        @JavascriptInterface
        fun importProjectZip(): String = projectStorage.importProjectZip()

        @JavascriptInterface
        fun exportProjectZip(): String = projectStorage.exportProjectZip()

        @JavascriptInterface
        fun backupProject(): String = projectStorage.backupProject()

        @JavascriptInterface
        fun restoreBackup(): String = projectStorage.restoreBackup()

        @JavascriptInterface
        fun linkSharedFolder(): String = projectStorage.linkSharedFolder()

        @JavascriptInterface
        fun importFromSharedFolder(): String = projectStorage.importFromSharedFolder()

        @JavascriptInterface
        fun exportToSharedFolder(): String = projectStorage.exportToSharedFolder()

        @JavascriptInterface
        fun sharedFolderStatus(): String = projectStorage.sharedFolderStatus()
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
        if (segments.any {
                it.isBlank() || it == "." || it == ".." || it.length > 255 ||
                    it.any { character -> character.code < 32 || character.code == 127 }
            }) {
            return null
        }

        return try {
            val root = workspace.canonicalFile
            val candidate = File(root, relativePath).canonicalFile
            if (candidate.path != root.path &&
                candidate.path.startsWith(root.path + File.separator)
            ) candidate else null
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

            val workspaceRoot = workspace.canonicalFile
            fun visit(directory: File, parent: String, depth: Int) {
                if (depth > MAX_TREE_DEPTH || result.length() >= MAX_TREE_ITEMS) return

                val children = directory.listFiles()
                    ?.filter {
                        it.name != ".git" &&
                            it.name != "node_modules" &&
                            it.name != ".tsstudio"
                    }
                    ?.sortedWith(
                        compareBy<File> { !it.isDirectory }
                            .thenBy { it.name.lowercase() }
                    )
                    ?: return

                for (child in children) {
                    if (result.length() >= MAX_TREE_ITEMS) break
                    val canonical = try { child.canonicalFile } catch (_: Exception) { continue }
                    if (!canonical.path.startsWith(workspaceRoot.path + File.separator)) continue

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
        fun listTypeFiles(): String {
            return try {
                val result = JSONArray()
                val root = "editor/types"
                fun visit(directory: String, depth: Int) {
                    if (depth > 16 || result.length() >= 12000) return
                    val children = assets.list(directory) ?: return
                    for (child in children) {
                        if (result.length() >= 12000) break
                        val path = "$directory/$child"
                        val nested = assets.list(path)
                        if (!nested.isNullOrEmpty()) visit(path, depth + 1)
                        else if (child.endsWith(".d.ts") || child == "package.json") {
                            result.put(path.removePrefix(root + "/"))
                        }
                    }
                }
                visit(root, 0)
                JSONObject().put("ok", true).put("files", result).toString()
            } catch (error: Exception) {
                JSONObject().put("ok", false)
                    .put("message", error.message ?: "Unable to list bundled type declarations.").toString()
            }
        }

        @JavascriptInterface
        fun readTypeFile(relativePath: String): String {
            val segments = relativePath.split("/")
            if (
                relativePath.length > MAX_PATH_LENGTH ||
                relativePath.startsWith("/") ||
                relativePath.contains('\\') ||
                segments.any { it.isBlank() || it == "." || it == ".." } ||
                !(relativePath.startsWith("node/") || relativePath.startsWith("undici-types/") || relativePath.startsWith("lib/"))
            ) return response(false, "Invalid bundled type path.")
            return try {
                val bytes = assets.open("editor/types/$relativePath").use { it.readBytes() }
                if (bytes.size > MAX_FILE_BYTES) response(false, "This type declaration exceeds the 2 MB limit.")
                else response(true, content = String(bytes, Charsets.UTF_8))
            } catch (_: Exception) {
                response(false, "Bundled type declaration not found: $relativePath")
            }
        }

        @JavascriptInterface
        fun listProjectTypeFiles(): String {
            return try {
                val result = JSONArray()
                val modules = File(workspace, "node_modules")
                val root = modules.canonicalFile
                var visited = 0
                fun visit(directory: File, relative: String, depth: Int) {
                    if (depth > 24 || result.length() >= 8000 || visited >= 50000) return
                    val children = directory.listFiles()?.sortedBy { it.name } ?: return
                    for (child in children) {
                        if (result.length() >= 8000 || visited >= 50000) break
                        visited += 1
                        val canonical = try { child.canonicalFile } catch (_: Exception) { continue }
                        if (!canonical.path.startsWith(root.path + File.separator)) continue
                        val childRelative = if (relative.isEmpty()) child.name else relative + "/" + child.name
                        if (child.isDirectory) {
                            if (!child.name.startsWith(".") && child.name != ".bin") visit(child, childRelative, depth + 1)
                        } else if (child.name == "package.json" || child.name.endsWith(".d.ts")) {
                            result.put(childRelative)
                        }
                    }
                }
                if (modules.isDirectory) visit(modules, "node_modules", 0)
                JSONObject().put("ok", true).put("files", result).toString()
            } catch (error: Exception) {
                JSONObject().put("ok", false)
                    .put("message", error.message ?: "Unable to index installed TypeScript declarations.").toString()
            }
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
                val parent = file.parentFile ?: return response(false, "Invalid file location.")
                if (!parent.exists() && !parent.mkdirs()) {
                    return response(false, "Unable to create the parent folder.")
                }
                val bytes = content.toByteArray(Charsets.UTF_8)
                val temporary = File(parent, "." + file.name + ".tmp-" + System.nanoTime())
                FileOutputStream(temporary).use { output ->
                    output.write(bytes)
                    output.fd.sync()
                }

                if (file.exists()) {
                    val backup = File(parent, "." + file.name + ".bak-" + System.nanoTime())
                    if (!file.renameTo(backup)) {
                        temporary.delete()
                        return response(false, "Unable to safely replace the existing file.")
                    }
                    if (!temporary.renameTo(file)) {
                        backup.renameTo(file)
                        temporary.delete()
                        return response(false, "Unable to save the file.")
                    }
                    backup.delete()
                } else if (!temporary.renameTo(file)) {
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
        private const val REQUEST_NOTIFICATION_PERMISSION = 4103
        private const val MAX_FILE_BYTES = 2 * 1024 * 1024
        private const val MAX_PATH_LENGTH = 512
        private const val MAX_TREE_DEPTH = 16
        private const val MAX_TREE_ITEMS = 2000
    }
}

private object NodeRuntimeState {
    val lock = Any()
    val commandCounter = AtomicLong(0L)
    @Volatile var started = false
    @Volatile var status = "stopped"
    @Volatile var thread: Thread? = null
}

private object NodeNative {
    @Volatile private var loaded = false

    fun loadLibraries() {
        if (loaded) return
        System.loadLibrary("node")
        System.loadLibrary("tsstudio_node")
        loaded = true
    }

    @JvmStatic
    external fun startNodeWithArguments(
        arguments: Array<String>,
        workspacePath: String,
        cachePath: String,
        homePath: String,
        compileCachePath: String
    ): Int
}
