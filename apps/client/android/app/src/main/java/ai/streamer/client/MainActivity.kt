package ai.streamer.client

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.net.http.SslError
import android.os.Bundle
import android.os.Handler
import android.os.Looper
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
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.addCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.net.toUri
import androidx.core.view.isEmpty
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import java.util.UUID
import java.util.concurrent.Executors

@Suppress("DEPRECATION", "OVERRIDE_DEPRECATION")
class MainActivity : ComponentActivity() {
    private val worker = Executors.newSingleThreadExecutor()
    private val preferences by lazy { getSharedPreferences("streamerai-client", MODE_PRIVATE) }
    private val updates by lazy { Updates(this, worker) }
    private val warpAgent by lazy { WarpAgent(this) }
    private var onWarpReturn: (() -> Unit)? = null
    private val canScan by lazy { packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY) }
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

    // The discovery and policy classes also run without an Android context.
    private fun localizedError(message: String): String = when (message) {
        "This invitation expired or is no longer available." -> getString(R.string.invite_expired)
        "Too many code attempts. Wait a few minutes and try again." -> getString(R.string.too_many_attempts)
        "Cloud pairing is unavailable. Try again shortly." -> getString(R.string.pairing_unavailable)
        "Cloud pairing is unavailable. Check your internet connection and try again." -> getString(R.string.pairing_offline)
        "Cloud pairing returned invalid server information." -> getString(R.string.pairing_invalid)
        "This is not a StreamerAI server." -> getString(R.string.wrong_server)
        "Invalid discovery response." -> getString(R.string.invalid_discovery)
        "Invalid server identity." -> getString(R.string.invalid_identity)
        "Check that Cloudflare One Client is connected to your organization. Sign in again if required." -> getString(R.string.organization_check)
        "The server redirected discovery. Verify the server address." -> getString(R.string.discovery_redirect)
        "The server cannot be reached. Check its address and network." -> getString(R.string.server_unreachable)
        "Invalid server response." -> getString(R.string.response_invalid)
        "This address did not return a StreamerAI server identity." -> getString(R.string.identity_missing)
        "The server identity changed. Choose the server again before pairing." -> getString(R.string.identity_changed)
        "A WARP connection needs a secure server address." -> getString(R.string.warp_https)
        "Invalid Cloudflare organization. Request a new invitation." -> getString(R.string.invalid_team)
        "The server name could not be resolved. Check the address." -> getString(R.string.dns_failed)
        "The server is unreachable. Check your network connection." -> getString(R.string.network_failed)
        "Check that your home server is running and that your network or VPN is connected." -> getString(R.string.network_check)
        "Server address is too long." -> getString(R.string.address_length)
        "Enter the server's HTTP or HTTPS address without a path or setup key." -> getString(R.string.address_format)
        "Invalid server port." -> getString(R.string.invalid_port)
        "Use HTTPS for a server outside your local network." -> getString(R.string.require_https)
        "Invalid server QR link." -> getString(R.string.invalid_link)
        "Ambiguous connection link. Request a new invitation." -> getString(R.string.ambiguous_link)
        "Invalid server invitation." -> getString(R.string.invalid_invite)
        "The server name could not be resolved. Check the address. For a private server, connect your VPN or sign in to Cloudflare One (WARP)." ->
            getString(R.string.private_hint, getString(R.string.dns_failed))
        "The server is unreachable. Check your network connection. For a private server, connect your VPN or sign in to Cloudflare One (WARP)." ->
            getString(R.string.private_hint, getString(R.string.network_failed))
        else -> message
    }

    private fun cancelMicrophoneRequest() {
        microphoneRequest?.deny(); microphoneRequest = null
    }
    private fun cancelVoiceSearch() {
        web?.evaluateJavascript("window.dispatchEvent(new Event('streamer:voice-cancel'))", null)
    }
    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<String>, grantResults: IntArray) {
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
    private lateinit var chooser: ServerChooser

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        clientId = preferences.getString("clientId", null) ?: UUID.randomUUID().toString().also { preferences.edit().putString("clientId", it).apply() }
        selected = preferences.getString("selected", null)?.let { try { HomeServer.saved(it) } catch (_: Exception) { null } }
        root = FrameLayout(this).apply { setBackgroundColor(getColor(R.color.streamer_background)) }
        root.setOnApplyWindowInsetsListener { view, insets -> view.setPadding(insets.systemWindowInsetLeft, insets.systemWindowInsetTop, insets.systemWindowInsetRight, insets.systemWindowInsetBottom); insets }
        setContentView(root)
        onBackPressedDispatcher.addCallback(this) { navigateBack() }
        buildChooser()
        val link = intent?.dataString
        if (link?.startsWith("streamerai://") == true) connect(link)
        else selected?.let { connect(it.url, it.serverId, automatic = true) } ?: discover()
        intent?.let { updates.handleInstallResult(it) }
        updates.checkDaily()
    }
    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); setIntent(intent); if (updates.handleInstallResult(intent)) return; intent.dataString?.takeIf { it.startsWith("streamerai://") }?.let { connect(it) } }
    private fun buildChooser() {
        chooser = ServerChooser(
            this, selected, if (canScan) ::scanQr else null,
            connect = { value, id -> connect(value, id) },
            discover = ::discover,
            forget = ::forget,
            about = {
                AlertDialog.Builder(this)
                    .setTitle("StreamerAI ${BuildConfig.VERSION_NAME}")
                    .setIcon(R.drawable.streamer_mark)
                    .setMessage(getString(R.string.client_id, clientId))
                    .setNegativeButton(getString(R.string.close), null)
                    .setPositiveButton(getString(R.string.check_updates)) { _, _ -> updates.checkDaily(force = true) }
                    .show()
            },
            cancel = ::cancelPairing,
        )
        root.addView(chooser, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }

    private fun cancelPairing() {
        connectionVersion++
        clearRetry()
        clearLoadTimeout()
        chooser.clearNotice()
        if (chooser.servers.isEmpty() && chooser.search.isEnabled) discover()
    }

    private fun scanQr() {
        clearRetry()
        clearLoadTimeout()
        connectionVersion++
        chooser.clearNotice()
        if (checkSelfPermission(android.Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED)
            launchScanner()
        else cameraAccess.launch(android.Manifest.permission.CAMERA)
    }

    private val cameraAccess = registerForActivityResult(ActivityResultContracts.RequestPermission()) { allowed ->
        if (remoteVisible || chooser.hasNotice()) return@registerForActivityResult
        if (allowed) launchScanner()
        else {
            connectionNotice(getString(R.string.camera_permission), getString(R.string.camera_details))
            chooser.actions.addView(chooser.button(getString(R.string.enter_code), primary = true) { chooser.edit(chooser.code) })
            chooser.actions.addView(chooser.button(getString(R.string.app_settings)) {
                startActivity(Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, "package:$packageName".toUri()))
            })
        }
    }

    private fun launchScanner() {
        val options = ScanOptions()
            .setDesiredBarcodeFormats(ScanOptions.QR_CODE)
            .setOrientationLocked(false)
            .setPrompt(getString(R.string.scan_prompt))
            .setBeepEnabled(false)
            .setBarcodeImageEnabled(false)
        scanner.launch(options)
    }

    private val scanner = registerForActivityResult(ScanContract()) { result ->
        if (remoteVisible || chooser.hasNotice()) return@registerForActivityResult
        val value = result.contents ?: return@registerForActivityResult
        if (CloudConnection.isPairingQr(value)) connect(value)
        else requestNewInvite(getString(R.string.invalid_qr))
    }

    private fun requestNewInvite(reason: String) {
        connectionNotice(getString(R.string.new_invite), getString(R.string.new_invite_help, reason))
        if (canScan) chooser.actions.addView(chooser.button(getString(R.string.scan_again), R.drawable.ic_scan, action = ::scanQr))
        chooser.actions.addView(chooser.button(getString(R.string.new_code)) {
            chooser.code.text.clear()
            chooser.edit(chooser.code)
        })
    }

    private var alternatives = emptyMap<String, List<String>>()
    private fun discover() {
        chooser.status.visibility = View.VISIBLE
        chooser.search.isEnabled = false
        chooser.status.text = getString(R.string.searching)
        chooser.servers.removeAllViews()
        val current = chooser
        worker.execute {
            try {
                val found = Discovery.find(this).groupBy { it.serverId }
                runOnUiThread {
                    if (isDestroyed || current !== chooser) return@runOnUiThread
                    chooser.status.text = if (found.isEmpty()) getString(R.string.no_servers) else ""
                    chooser.status.visibility = if (found.isEmpty()) View.VISIBLE else View.GONE
                    alternatives = found.mapValues { (id, items) ->
                        val first = selected?.takeIf { it.serverId == id }?.url ?: items.first().url
                        ServerPolicy.choices(first, items.map { it.url })
                    }
                    for ((id, items) in found) {
                        val url = alternatives.getValue(id).first()
                        chooser.servers.addView(chooser.serverRow(items.first().name, url) { connect(url, id) })
                    }
                }
            }
            catch (_: Exception) {
                runOnUiThread { if (!isDestroyed && current === chooser) chooser.status.text = getString(R.string.discovery_failed) }
            } finally {
                runOnUiThread { if (!isDestroyed && current === chooser) chooser.search.isEnabled = true }
            }
        }
    }
    private fun connectionNotice(
        title: String, detail: String, checking: Boolean = false,
        icon: Int = if (checking) R.drawable.ic_server else R.drawable.ic_info,
        retry: (() -> Unit)? = null,
    ) {
        chooser.showNotice(title, detail, checking, icon)
        retry?.let {
            val retryButton = chooser.button(getString(R.string.retry_now), R.drawable.ic_refresh, primary = true, action = it)
            chooser.actions.addView(retryButton)
            retryButton.requestFocus()
        }
    }

    private fun clearRetry() {
        onWarpReturn = null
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
        if (error is CloudConnectionError && error.expired) {
            requestNewInvite(localizedError(error.message.orEmpty()))
            return
        }
        val trustError = error is InvalidServerIdentity || error is javax.net.ssl.SSLPeerUnverifiedException || error is javax.net.ssl.SSLHandshakeException
        val retry = { connect(value, expected, automatic, continuing = true) }
        val access = error is RemoteAccessRequired
        val willRetry = automatic && !trustError
        val detail = when {
            access -> localizedError(error.message.orEmpty())
            error is CloudConnectionError -> localizedError(error.message.orEmpty())
            error is InvalidServerIdentity -> localizedError(error.message.orEmpty())
            trustError -> getString(R.string.cert_invalid)
            else -> localizedError(ServerPolicy.networkHint(error))
        }
        connectionNotice(
            when {
                access -> getString(R.string.remote_access)
                trustError -> getString(R.string.verification_failed)
                willRetry -> getString(R.string.reconnecting)
                else -> getString(R.string.connect_failed)
            },
            if (willRetry) getString(R.string.retry_automatic, detail) else detail,
            icon = if (access || trustError) R.drawable.ic_lock else R.drawable.ic_offline,
            retry = retry,
        )
        if (!automatic && (CloudConnection.isPairingQr(value) || value.startsWith("streamerai://"))) {
            // Do not display a QR secret in the plain text address field.
            if (canScan) chooser.actions.addView(chooser.button(getString(R.string.scan_again), R.drawable.ic_scan, action = ::scanQr))
        } else if (!automatic) {
            val isCode = CloudConnection.codePattern.matches(value)
            val field = if (isCode) chooser.code else chooser.address
            field.setText(value)
            chooser.actions.addView(chooser.button(if (isCode) getString(R.string.edit_code) else getString(R.string.edit_address)) {
                if (isCode) chooser.edit(chooser.code) else chooser.showAddress(true)
                field.selectAll()
            })
            if (!isCode) chooser.actions.addView(chooser.label(getString(R.string.same_address), 14))
        }
        if (willRetry) {
            retryAction = retry
            scheduleRetry(minOf(2_000L shl retryAttempt.coerceIn(0, 4), 30_000L))
            retryAttempt++
        }
    }
    private fun showWarpGuide(target: ConnectionInput, version: Int, hint: String? = null,
                              reopening: Boolean = false, retry: Boolean = false, verify: () -> Unit) {
        if (isDestroyed || version != connectionVersion) return
        if (target.qrExpired()) {
            requestNewInvite(getString(R.string.qr_expired))
            return
        }
        val installed = warpAgent.installed()
        val team = target.warpTeam.takeUnless { reopening }
        val step = if (installed) getString(R.string.open_agent) else getString(R.string.get_agent)
        chooser.showWarp(target, installed, hint, reopening)

        fun check() {
            if (version != connectionVersion) return
            clearRetry()
            if (target.qrExpired()) {
                requestNewInvite(getString(R.string.qr_expired))
                return
            }
            connectionNotice(getString(R.string.verify_step), getString(R.string.verify_address, target.url), checking = true)
            worker.execute { verify() }
        }

        fun launch() {
            if (version != connectionVersion) return
            clearRetry()
            if (target.qrExpired()) {
                requestNewInvite(getString(R.string.qr_expired))
                return
            }
            if (installed && warpAgent.open(target.copy(warpTeam = team))) onWarpReturn = ::check
            else if (!installed && warpAgent.install()) onWarpReturn = { showWarpGuide(target, version, verify = verify) }
            else showWarpGuide(target, version, getString(R.string.store_failed), reopening, retry, verify)
        }

        val action = chooser.button(step, R.drawable.ic_shield, primary = true) {
            if (installed && team != null) {
                AlertDialog.Builder(this)
                    .setTitle(getString(R.string.sign_in_team, team))
                    .setMessage(getString(R.string.team_warning))
                    .setNegativeButton(getString(R.string.cancel), null)
                    .setPositiveButton(getString(R.string.continue_action)) { _, _ -> launch() }
                    .show()
            } else launch()
        }
        chooser.actions.addView(action)
        val checkButton = chooser.button(getString(R.string.check_connection), R.drawable.ic_refresh, action = ::check)
        chooser.actions.addView(checkButton)
        (if (installed) checkButton else action).requestFocus()
        if (retry) {
            retryAction = ::check
            scheduleRetry(minOf(5_000L shl retryAttempt.coerceIn(0, 3), 30_000L))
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
        val reopening = lookup == null && !value.startsWith("streamerai://")
        val input = try { if (lookup == null) ServerPolicy.connection(value) else null }
            catch (error: Exception) {
                connectionNotice(getString(R.string.check_address), error.message?.let(::localizedError) ?: getString(R.string.enter_link))
                return
            }
        connectionNotice(if (automatic) getString(R.string.reconnecting) else getString(R.string.connecting), getString(R.string.checking_identity), checking = true)
        fun failed(error: Exception) {
            runOnUiThread { if (!isDestroyed && version == connectionVersion) connectionFailed(value, expected, automatic, error) }
        }
        fun verify(target: ConnectionInput) {
            try {
                val server = Discovery.resolve(
                    target.copy(serverId = expected ?: target.serverId), saved,
                    if (target.invitation == null && !target.requiresWarp) choices else emptyList(),
                )
                val selection = if (reopening && server.url == saved?.url && server.serverId == saved.serverId)
                    server.copy(requiresWarp = saved.requiresWarp, warpTeam = saved.warpTeam)
                else server.copy(requiresWarp = target.requiresWarp, warpTeam = target.warpTeam)
                runOnUiThread { if (!isDestroyed && version == connectionVersion) openServer(selection, automatic, target.invitation, value) }
            } catch (error: Exception) {
                if (target.requiresWarp && (error is RemoteAccessRequired ||
                        (error is java.io.IOException && error !is javax.net.ssl.SSLException))) {
                    runOnUiThread {
                        showWarpGuide(target, version, getString(R.string.warp_unavailable),
                            reopening, retry = automatic && reopening) { verify(target) }
                    }
                } else failed(error)
            }
        }
        worker.execute {
            val target = try {
                if (reopening && input != null && saved != null) saved.reopen(input, expected)
                else input ?: CloudConnection.resolve(checkNotNull(lookup))
            }
                catch (error: Exception) { failed(error); return@execute }
            when {
                target.qrExpired() -> failed(CloudConnectionError(getString(R.string.qr_expired), expired = true))
                target.requiresWarp && !reopening -> runOnUiThread { showWarpGuide(target, version) { verify(target) } }
                CloudConnection.isPairingQr(value) -> runOnUiThread {
                    if (isDestroyed || version != connectionVersion) return@runOnUiThread
                    connectionNotice(getString(R.string.confirm_server), getString(R.string.confirm_invite, target.url))
                    chooser.actions.addView(chooser.button(getString(R.string.connect_server), R.drawable.ic_arrow, primary = true) {
                        connectionNotice(getString(R.string.connecting), getString(R.string.checking_identity), checking = true)
                        worker.execute { verify(target) }
                    })
                }
                else -> verify(target)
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
                    view.post { fail(InvalidServerIdentity(getString(R.string.server_redirect))) }
                }
                return request.isForMainFrame
            }
            override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
                handler.cancel()
                if (error.url == view.url || error.url == server.url || error.url == "${server.url}/")
                    fail(javax.net.ssl.SSLPeerUnverifiedException(getString(R.string.untrusted_certificate)))
            }
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (!request.isForMainFrame) return
                fail(when (error.errorCode) {
                    ERROR_HOST_LOOKUP -> java.net.UnknownHostException()
                    ERROR_CONNECT -> java.net.ConnectException()
                    ERROR_TIMEOUT -> java.net.SocketTimeoutException()
                    else -> java.io.IOException(getString(R.string.home_unavailable))
                })
            }
            override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
                if (!request.isForMainFrame) return
                val code = response.statusCode
                if (code == 401 || code == 403) fail(RemoteAccessRequired())
                else if (code >= 500) fail(java.io.IOException("HTTP $code"))
                else if (!opened && code >= 400) fail(InvalidServerIdentity(getString(R.string.http_failed, code)))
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
    private fun openExternal(value: String) { if (ServerPolicy.safeExternal(value)) try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(value)).addCategory(Intent.CATEGORY_BROWSABLE)) } catch (_: Exception) { android.widget.Toast.makeText(this, R.string.no_browser, android.widget.Toast.LENGTH_LONG).show() } }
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
        return super.onKeyDown(keyCode, event)
    }
    private fun navigateBack() {
        when {
            fullscreen != null -> hideFullscreen()
            remoteVisible && web?.canGoBack() == true -> web?.goBack()
            remoteVisible -> showChooser()
            chooser.hasNotice() -> cancelPairing()
            !chooser.back() -> finish()
        }
    }
    override fun onPause() { if (microphoneRequest == null) cancelVoiceSearch(); super.onPause(); CookieManager.getInstance().flush() }
    override fun onStart() { super.onStart(); foreground = true; scheduleRetry(0) }
    override fun onResume() {
        super.onResume()
        val resume = onWarpReturn
        onWarpReturn = null
        resume?.invoke()
    }
    override fun onStop() { foreground = false; retryTask?.let(handler::removeCallbacks); cancelVoiceSearch(); cancelMicrophoneRequest(); super.onStop() }
    override fun onDestroy() { connectionVersion++; clearRetry(); clearLoadTimeout(); cancelMicrophoneRequest(); worker.shutdownNow(); web?.destroy(); super.onDestroy() }
}
