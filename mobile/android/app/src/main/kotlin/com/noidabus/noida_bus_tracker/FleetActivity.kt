package com.noidabus.noida_bus_tracker

import android.Manifest
import android.app.Activity
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.ViewGroup
import android.webkit.*
import android.widget.FrameLayout

class FleetActivity : Activity() {
    private val origin = "https://noidabus.netlify.app"
    private lateinit var browser: WebView
    private var locationReply: GeolocationPermissions.Callback? = null
    private var locationOrigin = ""

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val root = FrameLayout(this)
        root.setBackgroundColor(Color.rgb(17, 42, 42))
        root.setOnApplyWindowInsetsListener { view, insets ->
            view.setPadding(insets.systemWindowInsetLeft, insets.systemWindowInsetTop,
                insets.systemWindowInsetRight, insets.systemWindowInsetBottom)
            insets
        }
        browser = WebView(this)
        root.addView(browser)
        setContentView(root)
        browser.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            setGeolocationEnabled(true)
        }
        browser.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                val uri = request.url
                if (uri.scheme != "https" || request.method != "GET") return null
                val path = uri.path ?: return null
                // Use the current web route catalogue, with an explicit packaged fallback.
                if (uri.host == "noidabus.netlify.app" && path == "/assets/noida-network.json" && uri.getQueryParameter("bundled") != "1") return null
                val asset = when {
                    uri.host == "noidabus.netlify.app" -> path.removePrefix("/")
                    uri.host == "cdn.jsdelivr.net" -> when (path) {
                        "/npm/maplibre-gl@4.7.1/dist/maplibre-gl.js", "/npm/maplibre-gl@4.7.1/dist/maplibre-gl.css",
                        "/npm/leaflet@1.9.4/dist/leaflet.js", "/npm/leaflet@1.9.4/dist/leaflet.css" ->
                            "vendor/" + path.substringAfterLast("/")
                        else -> return null
                    }
                    else -> return null
                }
                if (asset.split('/').any { it == ".." || it.isEmpty() }) return null
                val type = when (asset.substringAfterLast('.')) {
                    "mjs", "js" -> "application/javascript"
                    "css" -> "text/css"
                    "html" -> "text/html"
                    "json" -> "application/json"
                    "svg" -> "image/svg+xml"
                    else -> return null
                }
                return try {
                    WebResourceResponse(type, "UTF-8", assets.open("fleet/$asset"))
                } catch (_: java.io.IOException) { null }
            }
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (!request.isForMainFrame) return false
                val uri = request.url
                if (uri.scheme != "https") return true
                if (uri.host == "noidabus.netlify.app" && uri.path in listOf("/", "/index.html", "/nearby.html")) {
                    finish()
                    return true
                }
                return false
            }
        }
        browser.webChromeClient = object : WebChromeClient() {
            override fun onGeolocationPermissionsShowPrompt(site: String, reply: GeolocationPermissions.Callback) {
                if (site.trimEnd('/') != origin) { reply.invoke(site, false, false); return }
                if (hasLocation()) { reply.invoke(site, true, false); return }
                locationReply = reply
                locationOrigin = site
                requestPermissions(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION), 10)
            }
        }
        if (state == null || browser.restoreState(state) == null) {
            val url = Uri.parse("$origin/fleet.html").buildUpon().appendQueryParameter("appSeason", "1")
            for (key in listOf("id", "title", "effect", "color", "accent")) {
                intent.getStringExtra("season_$key")?.let { url.appendQueryParameter("season_$key", it) }
            }
            url.appendQueryParameter("season_frost", if (intent.getBooleanExtra("season_frost", true)) "on" else "off")
            url.appendQueryParameter("appAnalytics", if (intent.getBooleanExtra("analytics_consent", false)) "yes" else "no")
            url.appendQueryParameter("appArea", if (intent.getBooleanExtra("area_consent", false)) "yes" else "no")
            browser.loadUrl(url.build().toString())
        }
    }
    private fun hasLocation() = listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
        .any { checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }
    override fun onRequestPermissionsResult(code: Int, permissions: Array<String>, grants: IntArray) {
        super.onRequestPermissionsResult(code, permissions, grants)
        if (code == 10) {
            locationReply?.invoke(locationOrigin, hasLocation(), false)
            locationReply = null
        }
    }
    override fun onSaveInstanceState(out: Bundle) { super.onSaveInstanceState(out); browser.saveState(out) }
    override fun onBackPressed() { if (browser.canGoBack()) browser.goBack() else super.onBackPressed() }
    override fun onPause() { browser.onPause(); super.onPause() }
    override fun onResume() { super.onResume(); browser.onResume() }
    override fun onDestroy() {
        (browser.parent as? ViewGroup)?.removeView(browser)
        browser.destroy()
        super.onDestroy()
    }
}
