package com.noidabus.noida_bus_tracker

import android.app.*
import android.content.Context
import android.content.Intent
import android.os.Build
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

class ServiceAlerts : FirebaseMessagingService() {
    companion object {
        const val QUIET = "quiet_service_updates"
        const val CHANNEL = "service_updates"
        fun enabled(context: Context): Boolean {
            val manager = context.getSystemService(NotificationManager::class.java)
            if (Build.VERSION.SDK_INT >= 26) {
                manager.createNotificationChannel(NotificationChannel(CHANNEL, "Service and app updates", NotificationManager.IMPORTANCE_DEFAULT))
                manager.createNotificationChannel(NotificationChannel(QUIET, "Quiet updates", NotificationManager.IMPORTANCE_LOW).apply {
                    setSound(null, null)
                    enableVibration(false)
                })
                if (manager.getNotificationChannel(CHANNEL)?.importance == NotificationManager.IMPORTANCE_NONE) return false
            }
            return manager.areNotificationsEnabled()
        }
        fun subscribe(context: Context) {
            if (!enabled(context)) return
            val messaging = FirebaseMessaging.getInstance()
            messaging.isAutoInitEnabled = true
            messaging.subscribeToTopic("noida_service_updates")
        }
    }
    override fun onNewToken(token: String) = subscribe(this)
    override fun onMessageReceived(message: RemoteMessage) {
        if (!enabled(this)) return
        val title = message.notification?.title ?: message.data["title"] ?: return
        val body = message.notification?.body ?: message.data["body"] ?: return
        val data = message.data
        if (data["version"] != null && data["version"] != packageManager.getPackageInfo(packageName, 0).versionName) return
        val id = (data["id"] ?: message.messageId ?: title + body).hashCode()
        val quiet = data["silent"] == "true"
        val open = Intent(this, MainActivity::class.java).apply {
            if (data["destination"] == "fare_calculator") putExtra("openFare", true)
            flags = Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val tap = PendingIntent.getActivity(this, id, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        @Suppress("DEPRECATION")
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, if (quiet) QUIET else CHANNEL) else Notification.Builder(this)
        builder.setSmallIcon(R.drawable.ic_service_alert)
            .setContentTitle(title).setContentText(body).setStyle(Notification.BigTextStyle().bigText(body))
            .setAutoCancel(true).setContentIntent(tap)
        when (data["kind"]) {
            "countdown" -> {
                val seconds = data["deadline"]?.toLongOrNull() ?: return
                val now = System.currentTimeMillis()
                if (seconds !in (now / 1000 + 1)..(now / 1000 + 28L * 86400)) return
                val end = seconds * 1000
                builder.setWhen(end).setShowWhen(true)
                if (Build.VERSION.SDK_INT >= 26) {
                    builder.setUsesChronometer(true).setChronometerCountDown(true).setTimeoutAfter(end - now)
                }
            }
            "list" -> {
                val style = Notification.InboxStyle()
                body.lines().take(7).forEach { style.addLine(it) }
                builder.setStyle(style)
            }
            "progress" -> builder.setProgress(100, data["progress"]?.toIntOrNull()?.coerceIn(0,100) ?: return, false)
        }
        val alert = builder.build()
        try {
            getSystemService(NotificationManager::class.java).notify("service", id, alert)
        } catch (_: SecurityException) { /* Permission revoked during delivery. */ }
    }
}
