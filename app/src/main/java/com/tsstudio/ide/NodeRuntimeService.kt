package com.tsstudio.ide

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import org.json.JSONObject
import java.io.File
import java.io.RandomAccessFile
import java.util.concurrent.atomic.AtomicLong

class NodeRuntimeService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private var eventCursor = 0L
    private var stopRequested = false
    private val stopSequence = AtomicLong(0L)

    private val runtimeObserver = object : Runnable {
        override fun run() {
            if (hasCurrentRunFinished() || runtimeHasStopped()) {
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return
            }
            handler.postDelayed(this, OBSERVER_INTERVAL_MS)
        }
    }

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            if (!stopRequested) enqueueStopCommand()
            stopRequested = true
            handler.removeCallbacks(runtimeObserver)
            handler.post(runtimeObserver)
            return START_NOT_STICKY
        }

        startAsForegroundService()
        val events = File(filesDir, "node-ipc/events.ndjson")
        eventCursor = if (events.isFile) events.length() else 0L
        handler.removeCallbacks(runtimeObserver)
        if (!hasActiveRunInHistory()) {
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }
        handler.postDelayed(runtimeObserver, OBSERVER_INTERVAL_MS)
        return START_NOT_STICKY
    }

    private fun startAsForegroundService() {
        val stopIntent = Intent(this, NodeRuntimeService::class.java).setAction(ACTION_STOP)
        val stopPendingIntent = PendingIntent.getService(
            this, REQUEST_STOP, stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val openPendingIntent = PendingIntent.getActivity(
            this, REQUEST_OPEN, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }
        val notification = builder
            .setSmallIcon(android.R.drawable.stat_sys_upload_done)
            .setContentTitle("TS Studio · Backend running")
            .setContentText("Your Node.js project is active in the background.")
            .setCategory(Notification.CATEGORY_SERVICE)
            .setOngoing(true)
            .setContentIntent(openPendingIntent)
            .addAction(Notification.Action.Builder(android.R.drawable.ic_media_pause, "Stop server", stopPendingIntent).build())
            .build()

        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val channel = NotificationChannel(CHANNEL_ID, "Node.js backend runtime", NotificationManager.IMPORTANCE_LOW).apply {
            description = "Shows when a Node.js backend is kept running in the background."
            setShowBadge(false)
        }
        getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    }

    private fun hasActiveRunInHistory(): Boolean {
        val events = File(filesDir, "node-ipc/events.ndjson")
        if (!events.isFile) return false
        var active = false
        try {
            events.forEachLine(Charsets.UTF_8) { line ->
                when {
                    line.contains("\"type\":\"run_started\"") ||
                        line.contains("\"type\":\"git_started\"") -> active = true
                    line.contains("\"type\":\"run_finished\"") ||
                        line.contains("\"type\":\"git_finished\"") -> active = false
                }
            }
        } catch (_: Exception) {
            return false
        }
        return active
    }

    private fun hasCurrentRunFinished(): Boolean {
        val events = File(filesDir, "node-ipc/events.ndjson")
        if (!events.isFile) return false
        return try {
            RandomAccessFile(events, "r").use { file ->
                val length = file.length()
                if (eventCursor > length) eventCursor = 0L
                file.seek(eventCursor)
                while (file.filePointer < length) {
                    val line = file.readLine() ?: break
                    if (line.contains("\"type\":\"run_finished\"") ||
                        line.contains("\"type\":\"npm_finished\"") ||
                        line.contains("\"type\":\"git_finished\"")) {
                        eventCursor = file.filePointer
                        return true
                    }
                }
                eventCursor = file.filePointer
            }
            false
        } catch (_: Exception) {
            false
        }
    }

    private fun runtimeHasStopped(): Boolean {
        val statusFile = File(filesDir, "node-ipc/runtime-status.json")
        if (!statusFile.isFile) return false
        return try {
            val state = JSONObject(statusFile.readText(Charsets.UTF_8)).optString("status")
            state == "stopped" || state == "failed"
        } catch (_: Exception) {
            false
        }
    }

    private fun enqueueStopCommand() {
        val commandDirectory = File(filesDir, "node-ipc/commands").apply { mkdirs() }
        val id = System.currentTimeMillis().toString() + "-" + stopSequence.incrementAndGet()
        val temporary = File(commandDirectory, id + ".tmp")
        val ready = File(commandDirectory, id + ".cmd")
        try {
            temporary.writeText(JSONObject().put("action", "stop").toString() + "\n", Charsets.UTF_8)
            if (!temporary.renameTo(ready)) temporary.delete()
        } catch (_: Exception) {
            temporary.delete()
        }
    }

    override fun onDestroy() {
        handler.removeCallbacks(runtimeObserver)
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        const val ACTION_START = "com.tsstudio.ide.action.START_BACKEND"
        const val ACTION_STOP = "com.tsstudio.ide.action.STOP_BACKEND"
        private const val CHANNEL_ID = "ts_studio_node_runtime"
        private const val NOTIFICATION_ID = 2406
        private const val REQUEST_STOP = 2407
        private const val REQUEST_OPEN = 2408
        private const val OBSERVER_INTERVAL_MS = 1200L
    }
}
