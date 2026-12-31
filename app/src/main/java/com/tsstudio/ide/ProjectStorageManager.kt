package com.tsstudio.ide

import android.app.Activity
import android.content.Intent
import android.net.Uri
import androidx.documentfile.provider.DocumentFile
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream

/**
 * SAF-backed project transfer.
 *
 * Node.js runs from the app-private workspace, so shared folders are synchronized
 * by streaming files in and out instead of exposing provider URIs as filesystem paths.
 */
class ProjectStorageManager(
    private val activity: Activity,
    private val workspace: File,
    private val canTransfer: () -> Boolean,
    private val onCompleted: (String, Boolean) -> Unit
) {
    private val preferences by lazy {
        activity.getSharedPreferences("ts-studio-project-storage", 0)
    }

    fun importProjectFolder(): String = launchTreePicker(REQUEST_IMPORT_FOLDER)

    fun importProjectZip(): String = launchZipPicker(REQUEST_IMPORT_ZIP)

    fun exportProjectZip(): String = launchZipCreator(REQUEST_EXPORT_ZIP, "ts-studio-project.zip")

    fun backupProject(): String = launchZipCreator(
        REQUEST_BACKUP,
        "ts-studio-backup-" + System.currentTimeMillis() + ".zip"
    )

    fun restoreBackup(): String = launchZipPicker(REQUEST_RESTORE_BACKUP)

    fun linkSharedFolder(): String = launchTreePicker(REQUEST_LINK_SHARED)

    fun importFromSharedFolder(): String {
        val saved = preferences.getString(KEY_SHARED_URI, null)
            ?: return result(false, "No shared folder is linked. Choose Link Shared Folder first.")
        val uri = Uri.parse(saved)
        runTransfer("Import from shared folder") {
            val tree = requireTree(uri)
            importTree(tree)
        }
        return result(true, "Import from shared folder started.")
    }

    fun exportToSharedFolder(): String {
        val saved = preferences.getString(KEY_SHARED_URI, null)
            ?: return result(false, "No shared folder is linked. Choose Link Shared Folder first.")
        val uri = Uri.parse(saved)
        runTransfer("Export to shared folder") {
            val tree = requireTree(uri)
            exportTreeToDocument(tree)
        }
        return result(true, "Export to shared folder started.")
    }

    fun sharedFolderStatus(): String {
        val saved = preferences.getString(KEY_SHARED_URI, null)
            ?: return JSONObject().put("ok", true).put("linked", false).toString()
        return try {
            val tree = requireTree(Uri.parse(saved))
            JSONObject()
                .put("ok", true)
                .put("linked", true)
                .put("name", tree.name ?: "Shared folder")
                .toString()
        } catch (error: Exception) {
            JSONObject()
                .put("ok", false)
                .put("linked", false)
                .put("message", error.message ?: "The saved shared-folder permission is unavailable.")
                .toString()
        }
    }

    fun handleActivityResult(requestCode: Int, resultCode: Int, data: Intent?): Boolean {
        if (requestCode !in REQUEST_CODES) return false
        if (resultCode != Activity.RESULT_OK || data?.data == null) {
            onCompleted("Project operation cancelled.", false)
            return true
        }

        val uri = data.data!!
        when (requestCode) {
            REQUEST_IMPORT_FOLDER -> runTransfer("Import project folder") {
                importTree(requireTree(uri))
            }
            REQUEST_LINK_SHARED -> {
                try {
                    persistSharedTreePermission(uri, data)
                } catch (error: Exception) {
                    onCompleted(error.message ?: "Unable to keep access to the shared folder.", false)
                    return true
                }
                runTransfer("Link shared folder") {
                    importTree(requireTree(uri))
                }
            }
            REQUEST_IMPORT_ZIP, REQUEST_RESTORE_BACKUP -> runTransfer("Import project archive") {
                importZip(uri)
            }
            REQUEST_EXPORT_ZIP, REQUEST_BACKUP -> runTransfer("Export project archive") {
                exportZip(uri, requestCode == REQUEST_BACKUP)
            }
        }
        return true
    }

    private fun launchTreePicker(requestCode: Int): String {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
            addFlags(
                Intent.FLAG_GRANT_READ_URI_PERMISSION or
                    Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                    Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
            )
        }
        return launchPicker(intent, requestCode)
    }

    private fun launchZipPicker(requestCode: Int): String {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "application/zip"
            putExtra(
                Intent.EXTRA_MIME_TYPES,
                arrayOf("application/zip", "application/x-zip-compressed", "application/octet-stream")
            )
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        return launchPicker(intent, requestCode)
    }

    private fun launchZipCreator(requestCode: Int, fileName: String): String {
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "application/zip"
            putExtra(Intent.EXTRA_TITLE, fileName)
            addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        }
        return launchPicker(intent, requestCode)
    }

    private fun launchPicker(intent: Intent, requestCode: Int): String {
        activity.runOnUiThread {
            try {
                activity.startActivityForResult(intent, requestCode)
            } catch (error: Exception) {
                onCompleted(error.message ?: "No compatible file picker is available.", false)
            }
        }
        return result(true, "Choose a location in the Android file picker.")
    }

    private fun persistSharedTreePermission(uri: Uri, data: Intent) {
        val flags = data.flags and (
            Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        )
        if (flags and Intent.FLAG_GRANT_READ_URI_PERMISSION == 0 ||
            flags and Intent.FLAG_GRANT_WRITE_URI_PERMISSION == 0
        ) {
            throw IOException("The selected folder must grant both read and write access.")
        }
        activity.contentResolver.takePersistableUriPermission(uri, flags)
        preferences.edit().putString(KEY_SHARED_URI, uri.toString()).apply()
    }

    private fun runTransfer(label: String, action: () -> Unit) {
        if (!canTransfer()) {
            onCompleted("Stop the running Node.js or npm task before changing project files.", false)
            return
        }
        Thread({
            try {
                action()
                onCompleted(label + " completed.", true)
            } catch (error: Throwable) {
                onCompleted(label + " failed: " + (error.message ?: error.javaClass.simpleName), false)
            }
        }, "TSStudio-ProjectStorage").start()
    }

    private fun requireTree(uri: Uri): DocumentFile {
        val tree = DocumentFile.fromTreeUri(activity, uri)
            ?: throw IOException("Android could not open the selected folder.")
        if (!tree.isDirectory || !tree.canRead()) {
            throw IOException("The selected location is not a readable folder.")
        }
        return tree
    }

    private fun importTree(tree: DocumentFile) {
        val staging = createStagingDirectory()
        try {
            val budget = TransferBudget()
            for (child in tree.listFiles()) {
                copyDocumentIntoWorkspace(child, staging, budget, 0)
            }
            replaceWorkspace(staging)
        } finally {
            if (staging.exists()) staging.deleteRecursively()
        }
    }

    private fun copyDocumentIntoWorkspace(
        document: DocumentFile,
        destinationRoot: File,
        budget: TransferBudget,
        depth: Int
    ) {
        if (depth > MAX_DEPTH) throw IOException("The selected project is nested too deeply.")
        budget.addEntry()
        val name = safeDocumentName(document.name)
        if (name == ".git" || name == "node_modules" || name == ".tsstudio") return

        val destination = safeDestination(destinationRoot, name)
        if (document.isDirectory) {
            if (!destination.mkdirs() && !destination.isDirectory) {
                throw IOException("Unable to create folder: " + name)
            }
            for (child in document.listFiles()) {
                copyDocumentIntoWorkspace(child, destination, budget, depth + 1)
            }
            return
        }

        if (!document.isFile) return
        val reportedSize = document.length()
        if (reportedSize > MAX_FILE_BYTES) {
            throw IOException("A file exceeds the 128 MB import limit: " + name)
        }
        val input = activity.contentResolver.openInputStream(document.uri)
            ?: throw IOException("Unable to read file: " + name)
        destination.parentFile?.mkdirs()
        input.use { source ->
            FileOutputStream(destination).use { target ->
                copyLimited(source, target, budget, MAX_FILE_BYTES)
                target.fd.sync()
            }
        }
    }

    private fun importZip(uri: Uri) {
        val staging = createStagingDirectory()
        try {
            val input = activity.contentResolver.openInputStream(uri)
                ?: throw IOException("Unable to read the selected ZIP archive.")
            val budget = TransferBudget()
            ZipInputStream(BufferedInputStream(input)).use { zip ->
                while (true) {
                    val entry = zip.nextEntry ?: break
                    budget.addEntry()
                    val segments = safeArchivePath(entry.name)
                    if (segments.isEmpty()) {
                        zip.closeEntry()
                        continue
                    }
                    if (segments.any { it == ".git" || it == "node_modules" || it == ".tsstudio" }) {
                        zip.closeEntry()
                        continue
                    }
                    val relative = segments.joinToString(File.separator)
                    if (relative == "__tsstudio_backup__.txt") {
                        zip.closeEntry()
                        continue
                    }
                    val destination = safeDestination(staging, relative)
                    if (entry.isDirectory) {
                        if (!destination.mkdirs() && !destination.isDirectory) {
                            throw IOException("Unable to create archive folder.")
                        }
                    } else {
                        if (destination.exists()) throw IOException("The archive contains a duplicate file path.")
                        destination.parentFile?.mkdirs()
                        FileOutputStream(destination).use { target ->
                            copyLimited(zip, target, budget, MAX_FILE_BYTES)
                            target.fd.sync()
                        }
                    }
                    zip.closeEntry()
                }
            }
            replaceWorkspace(staging)
        } finally {
            if (staging.exists()) staging.deleteRecursively()
        }
    }

    private fun exportZip(uri: Uri, isBackup: Boolean) {
        val output = activity.contentResolver.openOutputStream(uri, "wt")
            ?: throw IOException("Unable to create the ZIP archive.")
        ZipOutputStream(BufferedOutputStream(output)).use { zip ->
            val budget = TransferBudget()
            addWorkspaceToZip(workspace, workspace, "", zip, budget, 0)
            if (isBackup) {
                zip.putNextEntry(ZipEntry("__tsstudio_backup__.txt"))
                zip.write(
                    ("TS Studio project backup\nCreated: " + System.currentTimeMillis() + "\n")
                        .toByteArray(Charsets.UTF_8)
                )
                zip.closeEntry()
            }
        }
    }

    private fun addWorkspaceToZip(
        root: File,
        current: File,
        relative: String,
        zip: ZipOutputStream,
        budget: TransferBudget,
        depth: Int
    ) {
        if (depth > MAX_DEPTH) throw IOException("The project folder is nested too deeply.")
        val children = current.listFiles()
            ?.filter {
                it.name != ".git" && it.name != "node_modules" && it.name != ".tsstudio" &&
                    !it.name.endsWith(".tmp") && !it.name.endsWith(".bak")
            }
            ?.sortedBy { it.name }
            ?: throw IOException("Unable to read project folder: " + current.name)
        if (relative.isNotEmpty() && children.isEmpty()) {
            zip.putNextEntry(ZipEntry(relative + "/"))
            zip.closeEntry()
            return
        }
        for (child in children) {
            val name = child.name
            budget.addEntry()
            val childRelative = if (relative.isEmpty()) name else relative + "/" + name
            val canonical = child.canonicalFile
            if (!canonical.path.startsWith(root.canonicalPath + File.separator)) {
                throw IOException("A project item points outside the workspace: " + childRelative)
            }
            if (child.isDirectory) {
                addWorkspaceToZip(root, child, childRelative, zip, budget, depth + 1)
            } else if (child.isFile) {
                if (child.length() > MAX_FILE_BYTES) {
                    throw IOException("A file exceeds the 128 MB export limit: " + childRelative)
                }
                zip.putNextEntry(ZipEntry(childRelative))
                FileInputStream(child).use { input ->
                    copyLimited(input, zip, budget, MAX_FILE_BYTES)
                }
                zip.closeEntry()
            }
        }
    }

    private fun exportTreeToDocument(tree: DocumentFile) {
        if (!tree.canWrite()) throw IOException("The linked shared folder does not grant write access.")
        val budget = TransferBudget()
        copyWorkspaceToDocument(workspace, tree, budget, 0)
    }

    private fun copyWorkspaceToDocument(
        source: File,
        destination: DocumentFile,
        budget: TransferBudget,
        depth: Int
    ) {
        if (depth > MAX_DEPTH) throw IOException("The project folder is nested too deeply.")
        val children = source.listFiles()?.sortedBy { it.name }
            ?: throw IOException("Unable to read project folder: " + source.name)
        for (child in children) {
            if (child.name == ".git" || child.name == "node_modules" || child.name == ".tsstudio") continue
            if (child.name.endsWith(".tmp") || child.name.endsWith(".bak")) continue
            val canonical = child.canonicalFile
            if (!canonical.path.startsWith(workspace.canonicalPath + File.separator)) {
                throw IOException("A project item points outside the workspace: " + child.name)
            }
            budget.addEntry()
            if (child.isDirectory) {
                var target = destination.findFile(child.name)
                if (target != null && !target.isDirectory) {
                    if (!target.delete()) throw IOException("Unable to replace shared-folder item: " + child.name)
                    target = null
                }
                if (target == null) target = destination.createDirectory(child.name)
                if (target == null) throw IOException("Unable to create shared folder: " + child.name)
                copyWorkspaceToDocument(child, target, budget, depth + 1)
            } else if (child.isFile) {
                if (child.length() > MAX_FILE_BYTES) {
                    throw IOException("A file exceeds the 128 MB export limit: " + child.name)
                }
                var target = destination.findFile(child.name)
                if (target != null && target.isDirectory) {
                    if (!target.delete()) throw IOException("Unable to replace shared-folder item: " + child.name)
                    target = null
                }
                if (target == null) target = destination.createFile("application/octet-stream", child.name)
                if (target == null) throw IOException("Unable to create shared file: " + child.name)
                val output = activity.contentResolver.openOutputStream(target.uri, "wt")
                    ?: throw IOException("Unable to write shared file: " + child.name)
                FileInputStream(child).use { input ->
                    output.use { copyLimited(input, it, budget, MAX_FILE_BYTES) }
                }
            }
        }
    }

    private fun safeArchivePath(raw: String): List<String> {
        if (raw.isEmpty() || raw.length > MAX_PATH_LENGTH || raw.startsWith("/") ||
            raw.startsWith("\\") || raw.contains("\\") || raw.contains('\u0000')) {
            throw IOException("The ZIP archive contains an unsafe file path.")
        }
        val normalized = raw.removeSuffix("/")
        if (normalized.isEmpty()) return emptyList()
        val parts = normalized.split("/")
        if (parts.any { !isSafeSegment(it) }) {
            throw IOException("The ZIP archive contains an unsafe file path.")
        }
        return parts
    }

    private fun safeDocumentName(raw: String?): String {
        val name = raw ?: throw IOException("A shared-folder item has no name.")
        if (!isSafeSegment(name)) throw IOException("A shared-folder item has an unsafe name.")
        return name
    }

    private fun isSafeSegment(name: String): Boolean {
        return name.isNotEmpty() && name != "." && name != ".." &&
            name.length <= MAX_SEGMENT_LENGTH &&
            !name.contains("/") && !name.contains("\\") &&
            name.none { it.code < 32 || it.code == 127 }
    }

    private fun safeDestination(root: File, relative: String): File {
        val canonicalRoot = root.canonicalFile
        val destination = File(canonicalRoot, relative).canonicalFile
        if (destination.path == canonicalRoot.path ||
            !destination.path.startsWith(canonicalRoot.path + File.separator)) {
            throw IOException("A project path would escape its destination folder.")
        }
        return destination
    }

    private fun createStagingDirectory(): File {
        val parent = workspace.parentFile ?: throw IOException("The workspace has no parent folder.")
        val staging = File(parent, "workspace-import-" + System.nanoTime())
        if (!staging.mkdirs()) throw IOException("Unable to create a temporary import workspace.")
        return staging
    }

    private fun replaceWorkspace(staging: File) {
        val parent = workspace.parentFile ?: throw IOException("The workspace has no parent folder.")
        if (!workspace.exists() && !workspace.mkdirs()) {
            throw IOException("Unable to create the project workspace.")
        }
        val backup = File(parent, "workspace-previous-" + System.nanoTime())
        if (!backup.mkdirs()) throw IOException("Unable to create a temporary workspace backup.")

        val movedOld = mutableListOf<File>()
        var oldWorkspaceStaged = false
        var committed = false
        try {
            for (old in workspace.listFiles() ?: emptyArray()) {
                val saved = File(backup, old.name)
                if (!old.renameTo(saved)) {
                    throw IOException("Unable to safely stage the current workspace.")
                }
                movedOld.add(saved)
            }
            oldWorkspaceStaged = true

            for (incoming in staging.listFiles() ?: emptyArray()) {
                val destination = File(workspace, incoming.name)
                if (!incoming.renameTo(destination)) {
                    throw IOException("Unable to activate imported item: " + incoming.name)
                }
            }
            committed = true
        } catch (error: Exception) {
            if (oldWorkspaceStaged) {
                for (current in workspace.listFiles() ?: emptyArray()) {
                    current.deleteRecursively()
                }
            }
            var restored = true
            for (saved in movedOld) {
                if (!saved.renameTo(File(workspace, saved.name))) restored = false
            }
            if (!restored) {
                throw IOException("Import failed and the previous workspace backup was kept at " + backup.name, error)
            }
            throw error
        } finally {
            if (committed || (backup.listFiles()?.isEmpty() != false)) {
                backup.deleteRecursively()
            }
            staging.deleteRecursively()
        }
    }

    private fun copyLimited(
        input: java.io.InputStream,
        output: java.io.OutputStream,
        budget: TransferBudget,
        perFileLimit: Long
    ) {
        val buffer = ByteArray(64 * 1024)
        var fileBytes = 0L
        while (true) {
            val count = input.read(buffer)
            if (count < 0) break
            if (count == 0) continue
            fileBytes += count.toLong()
            if (fileBytes > perFileLimit) throw IOException("A project file exceeds the 128 MB limit.")
            budget.addBytes(count.toLong())
            output.write(buffer, 0, count)
        }
    }

    private class TransferBudget {
        private var entries = 0
        private var totalBytes = 0L

        fun addEntry() {
            entries += 1
            if (entries > MAX_ENTRIES) throw IOException("The project contains too many files and folders.")
        }

        fun addBytes(count: Long) {
            totalBytes += count
            if (totalBytes > MAX_TOTAL_BYTES) {
                throw IOException("The project exceeds the 512 MB transfer limit.")
            }
        }
    }

    private fun result(ok: Boolean, message: String): String {
        return JSONObject().put("ok", ok).put("message", message).toString()
    }

    companion object {
        private const val KEY_SHARED_URI = "shared-folder-uri"
        private const val REQUEST_IMPORT_FOLDER = 5101
        private const val REQUEST_IMPORT_ZIP = 5102
        private const val REQUEST_EXPORT_ZIP = 5103
        private const val REQUEST_BACKUP = 5104
        private const val REQUEST_RESTORE_BACKUP = 5105
        private const val REQUEST_LINK_SHARED = 5106
        private const val MAX_PATH_LENGTH = 1024
        private const val MAX_SEGMENT_LENGTH = 255
        private const val MAX_DEPTH = 32
        private const val MAX_ENTRIES = 30000
        private const val MAX_FILE_BYTES = 128L * 1024L * 1024L
        private const val MAX_TOTAL_BYTES = 512L * 1024L * 1024L
        private val REQUEST_CODES = setOf(
            REQUEST_IMPORT_FOLDER,
            REQUEST_IMPORT_ZIP,
            REQUEST_EXPORT_ZIP,
            REQUEST_BACKUP,
            REQUEST_RESTORE_BACKUP,
            REQUEST_LINK_SHARED
        )
    }
}
