package com.noidabus.noida_bus_tracker

import android.app.Application
import android.content.Context
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions

class TrackerApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        runCatching { initialize(this, null) }
    }

    companion object {
        // Pin project identity so remote settings cannot redirect subscriptions.
        @Synchronized fun initialize(context: Context, candidate: String?): Boolean {
            val prefs = context.getSharedPreferences("messaging", Context.MODE_PRIVATE)
            if (candidate != null && Regex("AIza[A-Za-z0-9_-]{35}").matches(candidate)) {
                prefs.edit().putString("client_key", candidate).apply()
            }
            if (FirebaseApp.getApps(context).any { it.name == FirebaseApp.DEFAULT_APP_NAME }) return true
            val key = prefs.getString("client_key", null) ?: return false
            FirebaseApp.initializeApp(context.applicationContext, FirebaseOptions.Builder()
                .setApplicationId("1:411732686776:android:63e7187b9565a900fc414d")
                .setProjectId("noidabustracking28934210")
                .setGcmSenderId("411732686776")
                .setApiKey(key)
                .build())
            return true
        }
    }
}
