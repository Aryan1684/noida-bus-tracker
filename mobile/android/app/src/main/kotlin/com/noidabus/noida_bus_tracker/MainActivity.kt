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
                } else if (call.method == "closeFleet") {
                    finishActivity(7301)
                    result.success(null)
                } else {
                    result.notImplemented()
                }
            }
    }
}
