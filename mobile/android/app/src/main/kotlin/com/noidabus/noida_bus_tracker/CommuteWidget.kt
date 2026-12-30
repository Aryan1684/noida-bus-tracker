package com.noidabus.noida_bus_tracker

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews

/** Timestamped snapshot. No background location access or countdown on stale data. */
class CommuteWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        render(context)
    }

    companion object {
        fun render(context: Context, fields: Map<*, *>? = null) {
            val manager = AppWidgetManager.getInstance(context)
            val component = ComponentName(context, CommuteWidget::class.java)
            if (manager.getAppWidgetIds(component).isEmpty()) return
            val prefs = context.getSharedPreferences("widget", Context.MODE_PRIVATE)
            if (fields != null) {
                val editor = prefs.edit().putLong("time", System.currentTimeMillis())
                for (name in listOf("trip", "status", "stamp")) {
                    editor.putString(name, fields[name]?.toString()?.take(140))
                }
                editor.apply()
            }
            val panel = RemoteViews(context.packageName, R.layout.commute)
            val fresh = System.currentTimeMillis() - prefs.getLong("time", 0L) in 0L..119999L
            panel.setTextViewText(R.id.route, prefs.getString("trip", "Noida Bus Tracker"))
            panel.setTextViewText(R.id.arrival, if (fresh) prefs.getString("status", "") else "Open trips · सफ़र देखें")
            panel.setTextViewText(R.id.stamp, prefs.getString("stamp", ""))
            val open = PendingIntent.getActivity(context, 0, Intent(context, MainActivity::class.java)
                .putExtra("trip", true), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            panel.setOnClickPendingIntent(R.id.panel, open)
            manager.updateAppWidget(component, panel)
        }
    }

    override fun onDisabled(context: Context) {
        context.getSharedPreferences("widget", Context.MODE_PRIVATE).edit().clear().apply()
    }
}
