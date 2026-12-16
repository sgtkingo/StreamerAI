package ai.streamer.client

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.view.Gravity
import android.view.inputmethod.EditorInfo
import android.net.Uri
import android.net.http.SslError
import android.os.Bundle
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.graphics.drawable.GradientDrawable
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import java.util.UUID
import java.util.concurrent.Executors

@Suppress("DEPRECATION", "OVERRIDE_DEPRECATION")
class MainActivity : Activity() {
    private val worker = Executors.newSingleThreadExecutor()
    private val preferences by lazy { getSharedPreferences("streamerai-client", MODE_PRIVATE) }
    private val updates by lazy { Updates(this, worker) }
    private lateinit var clientId: String
    private var selected: HomeServer? = null
    private var web: WebView? = null
    private var remoteVisible = false
    private val handler = Handler(Looper.getMainLooper())
    private var connectionVersion = 0
    private var retryAttempt = 0
    private var retryTask: Runnable? = null
    private var retryAction: (() -> Unit)? = null
    private var loadTimeout: Runnable? = null
    private var foreground = false
    private var microphoneRequest: android.webkit.PermissionRequest? = null

    private fun cancelMicrophoneRequest() {
        microphoneRequest?.deny(); microphoneRequest = null
    }
    private fun cancelVoiceSearch() {
        web?.evaluateJavascript("window.dispatchEvent(new Event('streamer:voice-cancel'))", null)
    }
    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != 61) return
        val request = microphoneRequest ?: return
        microphoneRequest = null
        val server = selected
        if (grantResults.firstOrNull() == android.content.pm.PackageManager.PERMISSION_GRANTED && remoteVisible && server != null && ServerPolicy.sameOrigin(request.origin.toString(), server.url) && ServerPolicy.sameOrigin(web?.url ?: "", server.url))
            request.grant(arrayOf(android.webkit.PermissionRequest.RESOURCE_AUDIO_CAPTURE))
        else request.deny()
    }
    private var fullscreen: View? = null
    private var fullscreenCallback: WebChromeClient.CustomViewCallback? = null
    private lateinit var root: FrameLayout
    private lateinit var chooser: ScrollView
    private lateinit var serverList: LinearLayout
    private lateinit var status: TextView
    private lateinit var manualPanel: LinearLayout
    private lateinit var manualToggle: Button
    private lateinit var address: EditText
    private lateinit var search: Button
    private lateinit var connectionCard: LinearLayout
    private lateinit var pairingCode: EditText

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        clientId = preferences.getString("clientId", null) ?: UUID.randomUUID().toString().also { preferences.edit().putString("clientId", it).apply() }
        selected = preferences.getString("selected", null)?.let { try { HomeServer.saved(it) } catch (_: Exception) { null } }
        root = FrameLayout(this).apply { setBackgroundColor(Color.rgb(16, 16, 17)) }
        root.setOnApplyWindowInsetsListener { view, insets -> view.setPadding(insets.systemWindowInsetLeft, insets.systemWindowInsetTop, insets.systemWindowInsetRight, insets.systemWindowInsetBottom); insets }
        setContentView(root)
        if (Build.VERSION.SDK_INT >= 33) onBackInvokedDispatcher.registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT) { navigateBack() }
        buildChooser()
        val link = intent?.dataString
        if (link?.startsWith("streamerai://") == true) connect(link)
        else selected?.let { connect(it.url, it.serverId, automatic = true) } ?: discover()
        intent?.let { updates.handleInstallResult(it) }
        updates.checkDaily()
    }
    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); setIntent(intent); if (updates.handleInstallResult(intent)) return; intent.dataString?.takeIf { it.startsWith("streamerai://") }?.let { connect(it) } }
    private fun px(value: Int) = (value * resources.displayMetrics.density).toInt()
    private fun surface(fill: String, edge: String) = GradientDrawable().apply {
        cornerRadius = px(12).toFloat()
        setColor(Color.parseColor(fill))
        setStroke(px(1), Color.parseColor(edge))
    }
    private fun text(value: String, size: Float = 15f) = TextView(this).apply {
        text = value
        textSize = size
        setTextColor(Color.parseColor(if (size >= 17f) "#FAFAFA" else "#B9B9C4"))
        if (size >= 17f) setTypeface(typeface, Typeface.BOLD)
        setPadding(0, px(6), 0, px(10))
    }
    private fun button(value: String, action: () -> Unit) = Button(this).apply {
        text = value
        isAllCaps = false
        isFocusable = true
        minHeight = px(48)
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = px(8) }
        val highlighted = intArrayOf(android.R.attr.state_focused)
        val pressed = intArrayOf(android.R.attr.state_pressed)
        background = android.graphics.drawable.StateListDrawable().apply {
            addState(highlighted, surface("#FFFFFF", "#FFFFFF"))
            addState(pressed, surface("#EEEEEE", "#EEEEEE"))
            addState(intArrayOf(), surface("#28282E", "#45454C"))
        }
        setTextColor(android.content.res.ColorStateList(
            arrayOf(highlighted, pressed, intArrayOf()),
            intArrayOf(Color.BLACK, Color.BLACK, Color.WHITE)
        ))
        setPadding(px(12), px(10), px(12), px(10))
        setOnClickListener { action() }
    }
    private fun buildChooser() {
        chooser = ScrollView(this).apply {
            isFillViewport = true
            setBackgroundColor(Color.parseColor("#0C0C0E"))
        }
        val body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            val side = px(maxOf(18, (resources.configuration.screenWidthDp - 600) / 2))
            setPadding(side, px(28), side, px(28))
        }
        fun panel(title: String): LinearLayout {
            val card = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(px(18), px(12), px(18), px(18))
                background = surface("#17171A", "#323238")
                if (title.isNotEmpty()) addView(text(title, 18f))
            }
            body.addView(card, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = px(14) })
            return card
        }
        body.addView(text("STREAMER AI", 17f).apply { letterSpacing = 0.12f; setTextColor(Color.rgb(255, 70, 85)) })
        body.addView(text("Connect to your home server", 26f))
        connectionCard = panel("").apply { visibility = View.GONE }
        selected?.let { saved ->
            val savedPanel = panel("Saved server")
            savedPanel.addView(text("${saved.name}\n${saved.url}"))
            savedPanel.addView(button("Open saved server") { connect(saved.url, saved.serverId) })
            savedPanel.addView(button("Forget server and pairing") { forget() })
        }
        val codePanel = panel("Use a server code")
        codePanel.addView(text("Get the six-digit code from Administration → Connection on your server. You can also scan its QR code with your phone camera."))
        fun findServer() {
            val code = pairingCode.text.toString()
            if (CloudConnection.codePattern.matches(code)) connect(code)
            else {
                pairingCode.requestFocus()
                pairingCode.error = "Enter all six digits."
            }
        }
        pairingCode = EditText(this).apply {
            setSingleLine(true)
            hint = "000000"
            inputType = android.text.InputType.TYPE_CLASS_NUMBER
            filters = arrayOf(android.text.InputFilter.LengthFilter(6))
            gravity = Gravity.CENTER
            textSize = 28f
            typeface = Typeface.MONOSPACE
            letterSpacing = 0.21f
            setTextColor(Color.WHITE)
            setHintTextColor(Color.GRAY)
            contentDescription = "Six-digit code from the server"
            imeOptions = EditorInfo.IME_ACTION_GO
            setOnEditorActionListener { _, action, _ ->
                if (action == EditorInfo.IME_ACTION_GO) { findServer(); true } else false
            }
        }
        codePanel.addView(pairingCode)
        codePanel.addView(button("Find server") { findServer() })
        val nearby = panel("Nearby servers")
        status = text("Find servers on this network.")
        nearby.addView(status)
        serverList = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        nearby.addView(serverList)
        search = button("Search again") { discover() }
        nearby.addView(search)
        address = EditText(this).apply {
            setSingleLine(true)
            hint = "https://streamerai.local:8443"
            inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_URI
            setTextColor(Color.WHITE)
            setHintTextColor(Color.GRAY)
            contentDescription = "Server URL or QR connection link"
            imeOptions = EditorInfo.IME_ACTION_GO
            setOnEditorActionListener { _, action, _ ->
                if (action == EditorInfo.IME_ACTION_GO) { connect(text.toString().trim()); true } else false
            }
        }
        manualPanel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            addView(text("Server address or QR connection link"))
            addView(address)
            addView(button("Connect") { connect(address.text.toString().trim()) })
        }
        manualToggle = button("Enter a server address") {
            showAddress(manualPanel.visibility != View.VISIBLE)
        }
        body.addView(manualToggle)
        body.addView(manualPanel)
        body.addView(button("Check for app updates") { updates.checkDaily(force = true) })
        body.addView(text("App version ${BuildConfig.VERSION_NAME} · Client ID: $clientId", 12f))
        chooser.addView(body)
        root.addView(chooser, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        if (chooser.isInTouchMode) {
            body.isFocusableInTouchMode = true
            body.requestFocus()
        } else body.requestFocus(View.FOCUS_DOWN)
    }
    private fun showAddress(visible: Boolean) {
        manualPanel.visibility = if (visible) View.VISIBLE else View.GONE
        manualToggle.text = if (visible) "Hide server address" else "Enter a server address"
        if (visible) address.requestFocus()
    }
    private var alternatives = emptyMap<String, List<String>>()
    private fun discover() {
        search.isEnabled = false; status.text = "Looking for your server…"; serverList.removeAllViews()
        worker.execute {
            try {
                val found = Discovery.find(this).groupBy { it.serverId }
                runOnUiThread {
                    if (isDestroyed) return@runOnUiThread
                    status.text = if (found.isEmpty()) "No servers found. Check your network or use a server code." else "Choose your home server."
                    alternatives = found.mapValues { (id, items) ->
                        val first = selected?.takeIf { it.serverId == id }?.url ?: items.first().url
                        ServerPolicy.choices(first, items.map { it.url })
                    }
                    for ((id, items) in found) {
                        val url = alternatives.getValue(id).first()
                        serverList.addView(button("${items.first().name}\n$url") { connect(url, id) })
                    }
                }
            }
            catch (_: Exception) { runOnUiThread { status.text = "Discovery is unavailable. Enter the server address below." } }
            finally { runOnUiThread { if (!isDestroyed) search.isEnabled = true } }
        }
    }
    private fun connectionNotice(title: String, detail: String, checking: Boolean = false, retry: (() -> Unit)? = null) {
        connectionCard.removeAllViews()
        chooser.post { chooser.smoothScrollTo(0, 0) }
        connectionCard.visibility = View.VISIBLE
        connectionCard.addView(text(title, 20f).apply { accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE })
        connectionCard.addView(text(detail))
        if (checking) connectionCard.addView(ProgressBar(this), LinearLayout.LayoutParams(px(28), px(28)))
        retry?.let {
            val retryButton = button("Retry now", it)
            connectionCard.addView(retryButton)
            retryButton.requestFocus()
        }
    }
    private fun clearRetry() {
        retryTask?.let(handler::removeCallbacks)
        retryTask = null
        retryAction = null
    }
    private fun scheduleRetry(delay: Long) {
        retryTask?.let(handler::removeCallbacks)
        val action = retryAction ?: return
        if (!foreground) return
        retryTask = Runnable { action() }.also { handler.postDelayed(it, delay) }
    }
    private fun connectionFailed(value: String, expected: String?, automatic: Boolean, error: Exception) {
        clearLoadTimeout()
        showChooser(cancelConnection = false)
        web?.let { root.removeView(it); it.destroy() }
        web = null
        val trustError = error is InvalidServerIdentity || error is javax.net.ssl.SSLPeerUnverifiedException || error is javax.net.ssl.SSLHandshakeException
        val retry = { connect(value, expected, automatic, continuing = true) }
        val access = error is RemoteAccessRequired
        val willRetry = automatic && !trustError
        val detail = when {
            access -> error.message.orEmpty()
            error is CloudConnectionError -> error.message.orEmpty()
            error is InvalidServerIdentity -> error.message.orEmpty()
            trustError -> "The server certificate is not trusted. Check the server's certificate and your device's trusted CA settings."
            else -> ServerPolicy.networkHint(error)
        }
        connectionNotice(
            when {
                access -> "Remote access needs attention"
                trustError -> "Could not verify the server"
                willRetry -> "Reconnecting to your home server"
                else -> "Could not connect"
            },
            if (willRetry) "$detail StreamerAI will try again automatically." else detail,
            retry = retry,
        )
        if (!automatic) {
            val isCode = CloudConnection.codePattern.matches(value)
            val field = if (isCode) pairingCode else address
            field.setText(value)
            connectionCard.addView(button(if (isCode) "Edit code" else "Edit address") {
                if (isCode) pairingCode.requestFocus() else showAddress(true)
                field.selectAll()
            })
            if (!isCode) connectionCard.addView(text("Use the address you paired with. A different IP or hostname may need approval again.", 14f))
        }
        if (willRetry) {
            retryAction = retry
            scheduleRetry(minOf(2_000L shl retryAttempt.coerceIn(0, 4), 30_000L))
            retryAttempt++
        }
    }
    private fun connect(value: String, expected: String? = null, automatic: Boolean = false, continuing: Boolean = false) {
        clearRetry()
        clearLoadTimeout()
        if (!continuing) retryAttempt = 0
        val version = ++connectionVersion
        if (remoteVisible) showChooser(cancelConnection = false)
        web?.let { root.removeView(it); it.destroy() }
        web = null
        val saved = selected
        val choices = if (expected != null && !automatic) alternatives[expected].orEmpty() else emptyList()
        val lookup = CloudConnection.lookup(value)
        val input = try { if (lookup == null) ServerPolicy.connection(value) else null }
            catch (error: Exception) {
                connectionNotice("Check the server address", error.message ?: "Enter the server address or connection link.")
                return
            }
        connectionNotice(if (automatic) "Reconnecting to your home server" else "Connecting to your home server", "Checking the server address and identity…", checking = true)
        fun failed(error: Exception) {
            runOnUiThread { if (!isDestroyed && version == connectionVersion) connectionFailed(value, expected, automatic, error) }
        }
        fun verify(target: ConnectionInput) {
            try {
                val server = Discovery.resolve(
                    target.copy(serverId = expected ?: target.serverId), saved,
                    if (target.invitation == null && !target.requiresWarp) choices else emptyList(),
                )
                runOnUiThread { if (!isDestroyed && version == connectionVersion) openServer(server, automatic, target.invitation, value) }
            } catch (error: Exception) { failed(error) }
        }
        worker.execute {
            val target = try { input ?: CloudConnection.resolve(checkNotNull(lookup)) }
                catch (error: Exception) { failed(error); return@execute }
            if (!target.requiresWarp) verify(target)
            else runOnUiThread {
                if (isDestroyed || version != connectionVersion) return@runOnUiThread
                connectionNotice("Cloudflare One (WARP) required",
                    "Before opening ${target.url}, sign in to your organization in the Cloudflare One Client app and connect WARP.")
                val proceed = button("Continue") {
                    if (version == connectionVersion) {
                        connectionNotice("Connecting to your home server", "Checking the server address and identity…", checking = true)
                        worker.execute { verify(target) }
                    }
                }
                connectionCard.addView(proceed)
                proceed.requestFocus()
            }
        }
    }
    private fun clearLoadTimeout() {
        loadTimeout?.let(handler::removeCallbacks)
        loadTimeout = null
    }
    @SuppressLint("SetJavaScriptEnabled")
    private fun openServer(server: HomeServer, automatic: Boolean, invitation: String? = null, original: String = server.url) {
        cancelMicrophoneRequest()
        web?.let { root.removeView(it); it.destroy() }
        val browser = WebView(this); web = browser
        var opened = false
        fun fail(error: Exception) {
            if (web === browser && remoteVisible) connectionFailed(if (opened) server.url else original, server.serverId, automatic || opened, error)
        }
        browser.settings.apply {
            userAgentString = "$userAgentString StreamerAI-AndroidChooser/1"
            javaScriptEnabled = true; domStorageEnabled = true; allowFileAccess = false; allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW; mediaPlaybackRequiresUserGesture = true
            safeBrowsingEnabled = true; setSupportMultipleWindows(true); javaScriptCanOpenWindowsAutomatically = false
            setGeolocationEnabled(false)
        }
        CookieManager.getInstance().setAcceptCookie(true); CookieManager.getInstance().setAcceptThirdPartyCookies(browser, false)
        browser.webViewClient = object : WebViewClient() {
            override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                if (web !== browser || !remoteVisible) return
                cancelMicrophoneRequest()
                clearLoadTimeout()
                loadTimeout = Runnable { fail(java.net.SocketTimeoutException()) }.also { handler.postDelayed(it, 20_000L) }
                super.onPageStarted(view, url, favicon)
            }
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (request.url.toString() == "streamerai://choose-server") {
                    if (web === view && remoteVisible && request.isForMainFrame && request.hasGesture() && ServerPolicy.sameOrigin(view.url ?: "", server.url)) {
                        showChooser()
                        discover()
                    }
                    return true
                }
                if (ServerPolicy.sameOrigin(request.url.toString(), server.url)) return false
                if (request.isForMainFrame && request.hasGesture()) openExternal(request.url.toString())
                else if (request.isForMainFrame && request.isRedirect) {
                    view.post { fail(InvalidServerIdentity("The server redirected to a different address. Verify its URL before reconnecting.")) }
                }
                return request.isForMainFrame
            }
            override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
                handler.cancel()
                if (error.url == view.url || error.url == server.url || error.url == "${server.url}/")
                    fail(javax.net.ssl.SSLPeerUnverifiedException("The server certificate is not trusted."))
            }
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (!request.isForMainFrame) return
                fail(when (error.errorCode) {
                    ERROR_HOST_LOOKUP -> java.net.UnknownHostException()
                    ERROR_CONNECT -> java.net.ConnectException()
                    ERROR_TIMEOUT -> java.net.SocketTimeoutException()
                    else -> java.io.IOException("The home server is unavailable.")
                })
            }
            override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
                if (!request.isForMainFrame) return
                val code = response.statusCode
                if (code == 401 || code == 403) fail(RemoteAccessRequired())
                else if (code >= 500) fail(java.io.IOException("HTTP $code"))
                else if (!opened && code >= 400) fail(InvalidServerIdentity("The server could not open StreamerAI (HTTP $code)."))
            }
            override fun onPageCommitVisible(view: WebView, url: String) {
                if (web !== browser || !remoteVisible || !ServerPolicy.sameOrigin(url, server.url)) return
                clearLoadTimeout()
                if (!opened) {
                    preferences.edit().putString("selected", server.json()).apply()
                    selected = server
                    opened = true
                    retryAttempt = 0
                }
            }
            override fun onPageFinished(view: WebView, url: String) { CookieManager.getInstance().flush() }
        }
        browser.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: android.webkit.PermissionRequest) {
                runOnUiThread {
                    if (!remoteVisible || web !== browser || !ServerPolicy.sameOrigin(request.origin.toString(), server.url) || !ServerPolicy.sameOrigin(browser.url ?: "", server.url) || request.resources.size != 1 || request.resources[0] != android.webkit.PermissionRequest.RESOURCE_AUDIO_CAPTURE) { request.deny(); return@runOnUiThread }
                    if (checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == android.content.pm.PackageManager.PERMISSION_GRANTED) request.grant(arrayOf(android.webkit.PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                    else { cancelMicrophoneRequest(); microphoneRequest = request; requestPermissions(arrayOf(android.Manifest.permission.RECORD_AUDIO), 61) }
                }
            }
            override fun onPermissionRequestCanceled(request: android.webkit.PermissionRequest) { if (microphoneRequest === request) microphoneRequest = null }
            override fun onShowCustomView(view: View, callback: CustomViewCallback) {
                if (fullscreen != null) { callback.onCustomViewHidden(); return }
                fullscreen = view; fullscreenCallback = callback; browser.visibility = View.GONE
                root.addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
                window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            }
            override fun onHideCustomView() { hideFullscreen() }
            override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: android.os.Message): Boolean {
                if (!isUserGesture) return false
                val temporary = WebView(this@MainActivity)
                temporary.webViewClient = object : WebViewClient() { override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean { openExternal(request.url.toString()); temporary.destroy(); return true } }
                (resultMsg.obj as WebView.WebViewTransport).webView = temporary; resultMsg.sendToTarget(); return true
            }
        }
        browser.isFocusable = true; browser.isFocusableInTouchMode = true
        root.addView(browser, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        chooser.visibility = View.GONE; remoteVisible = true; browser.requestFocus()
        val destination = if (invitation == null) server.url
            else "${server.url}/#connect=$invitation&serverId=${Uri.encode(server.serverId)}"
        browser.loadUrl(destination, mapOf("X-Streamer-Client-Id" to clientId))
    }
    private fun openExternal(value: String) { if (ServerPolicy.safeExternal(value)) try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(value)).addCategory(Intent.CATEGORY_BROWSABLE)) } catch (_: Exception) { status.text = "No browser is available to open this link." } }
    private fun showChooser(cancelConnection: Boolean = true) {
        if (cancelConnection) {
            connectionVersion++
            clearRetry()
            clearLoadTimeout()
        }
        cancelVoiceSearch(); cancelMicrophoneRequest(); hideFullscreen(); web?.visibility = View.GONE; root.removeView(chooser); buildChooser(); remoteVisible = false
    }
    private fun hideFullscreen() { fullscreen?.let { root.removeView(it) }; fullscreen = null; fullscreenCallback?.onCustomViewHidden(); fullscreenCallback = null; web?.visibility = if (remoteVisible) View.VISIBLE else View.GONE; window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_VISIBLE }
    private fun forget() { connectionVersion++; clearRetry(); clearLoadTimeout(); preferences.edit().remove("selected").apply(); selected = null; CookieManager.getInstance().removeAllCookies { CookieManager.getInstance().flush() }; web?.destroy(); web = null; root.removeAllViews(); buildChooser(); discover() }
    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        if (keyCode == KeyEvent.KEYCODE_MENU) { showChooser(); return true }
        if (keyCode == KeyEvent.KEYCODE_BACK) { navigateBack(); return true }
        return super.onKeyDown(keyCode, event)
    }
    private fun navigateBack() { if (fullscreen != null) hideFullscreen() else if (remoteVisible && web?.canGoBack() == true) web?.goBack() else if (remoteVisible) showChooser() else finish() }
    override fun onBackPressed() { navigateBack() }
    override fun onPause() { if (microphoneRequest == null) cancelVoiceSearch(); super.onPause(); CookieManager.getInstance().flush() }
    override fun onStart() { super.onStart(); foreground = true; scheduleRetry(0) }
    override fun onStop() { foreground = false; retryTask?.let(handler::removeCallbacks); cancelVoiceSearch(); cancelMicrophoneRequest(); super.onStop() }
    override fun onDestroy() { connectionVersion++; clearRetry(); clearLoadTimeout(); cancelMicrophoneRequest(); worker.shutdownNow(); web?.destroy(); super.onDestroy() }
}
