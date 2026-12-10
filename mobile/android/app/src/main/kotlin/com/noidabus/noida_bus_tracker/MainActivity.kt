package com.noidabus.noida_bus_tracker

import android.content.Intent
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "noidabus/fleet")
            .setMethodCallHandler { call, result ->
                if (call.method == "open") {
                    startActivityForResult(Intent(this, FleetActivity::class.java), 7301)
                    result.success(null)
                } else if (call.method == "share") {
                    val url = call.arguments as? String
                    if (url == null || !url.startsWith("https://noidabus.netlify.app/fleet.html?")) {
                        result.error("INVALID_URL", "Invalid tracking URL", null)
                    } else {
                        try {
                            val intent = Intent(Intent.ACTION_SEND).apply {
                                type = "text/plain"
                                putExtra(Intent.EXTRA_TEXT, url)
                            }
                            startActivity(Intent.createChooser(intent, "Share bus tracking link"))
                            result.success(null)
                        } catch (e: Exception) {
                            result.error("SHARE_FAILED", "Unable to open share sheet", null)
                        }
                    }
                } else if (call.method == "closeFleet") {
                    finishActivity(7301)
                    result.success(null)
                } else {
                    result.notImplemented()
                }
            }
    }
}
