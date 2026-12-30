package com.noidabus.noida_bus_tracker

import android.content.Intent
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    private fun secure(value: String) = android.net.Uri.parse(value).let {
        it.scheme == "https" && !it.host.isNullOrEmpty() && it.userInfo == null
    }
    private var speech: MethodChannel.Result? = null
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode == 7302) {
            speech?.success(data?.getStringArrayListExtra(android.speech.RecognizerIntent.EXTRA_RESULTS)?.firstOrNull())
            speech = null
        } else super.onActivityResult(requestCode, resultCode, data)
    }
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "noidabus/fleet")
            .setMethodCallHandler { call, result ->
                if (call.method == "widget") {
                    CommuteWidget.render(this, call.arguments as? Map<*, *>)
                    result.success(null)
                } else if (call.method == "voice") {
                    if (speech != null) {
                        result.error("BUSY", "Already listening", null)
                        return@setMethodCallHandler
                    }
                    speech = result
                    try {
                        val voice = Intent(android.speech.RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                            .putExtra(android.speech.RecognizerIntent.EXTRA_LANGUAGE_MODEL, android.speech.RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                            .putExtra(android.speech.RecognizerIntent.EXTRA_LANGUAGE, call.arguments as? String)
                        startActivityForResult(voice, 7302)
                    } catch (_: Exception) {
                        speech = null
                        result.error("VOICE", "No voice input", null)
                    }
                } else if (call.method == "open") {
                    val fleet = call.argument<String>("url")
                    if (fleet == null || !secure(fleet)) {
                        result.error("INVALID_URL", "Fleet unavailable", null)
                        return@setMethodCallHandler
                    }
                    val intent = Intent(this, FleetActivity::class.java).putExtra("url", fleet)
                    val settings = org.json.JSONObject()
                    for (key in listOf("origin", "backup", "tiles", "fleetBuses", "fleetStatus",
                                       "fleet.html", "support.html", "data-sources.html", "contact.html", "privacy.html",
                                       "catalogue", "event", "area", "demand")) {
                        val value = call.argument<String>(key)
                        if (value == null || !secure(value)) {
                            result.error("INVALID_URL", "Invalid map configuration", null)
                            return@setMethodCallHandler
                        }
                        settings.put(key, value)
                    }
                    for (key in listOf("poll", "statusPoll")) {
                        settings.put(key, requireNotNull(call.argument<Int>(key)) * 1000)
                    }
                    intent.putExtra("settings", settings.toString())
                    for (key in listOf("id", "title", "effect", "color", "accent")) {
                        call.argument<String>(key)?.let { intent.putExtra("season_$key", it.take(100)) }
                    }
                    intent.putExtra("season_frost", call.argument<Boolean>("frost") ?: true)
                    intent.putExtra("analytics_consent", call.argument<Boolean>("analytics") ?: false)
                    intent.putExtra("area_consent", call.argument<Boolean>("areaConsent") ?: false)
                    startActivityForResult(intent, 7301)
                    result.success(null)
                } else if (call.method == "share" || call.method == "family") {
                    val family = call.method == "family"
                    val url = if (family) call.argument<String>("url") else call.arguments as? String
                    val text = if (family) call.argument<String>("trip").orEmpty().take(160) + "\n" + url else url
                    if (url == null || !secure(url)) {
                        result.error("INVALID_URL", "Invalid tracking URL", null)
                    } else {
                        try {
                            val intent = Intent(Intent.ACTION_SEND).apply {
                                type = "text/plain"
                                putExtra(Intent.EXTRA_TEXT, text)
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
