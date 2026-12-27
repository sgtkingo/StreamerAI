package ai.streamer.client

import android.app.Activity
import android.app.AlertDialog
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import android.text.InputFilter
import android.text.InputType
import android.text.SpannableString
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.text.style.RelativeSizeSpan
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.LinearLayout.LayoutParams as RowParams
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.graphics.toColorInt
import androidx.core.view.isVisible
import androidx.core.widget.doAfterTextChanged

/** Native UI only. Network, permissions and the lifetime of an invitation stay in the activity. */
internal class ServerChooser(
    activity: Activity,
    saved: HomeServer?,
    scan: (() -> Unit)?,
    connect: (String, String?) -> Unit,
    discover: () -> Unit,
    forget: () -> Unit,
    about: () -> Unit,
    cancel: () -> Unit,
) : ScrollView(activity) {
    private fun dp(value: Int) = (value * resources.displayMetrics.density + 0.5f).toInt()
    private fun params(top: Int = 0) = RowParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = dp(top) }
    private fun column() = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
    private fun surface(fill: String, edge: String = fill) = GradientDrawable().apply {
        cornerRadius = dp(14).toFloat()
        setColor(fill.toColorInt())
        setStroke(dp(1), edge.toColorInt())
    }

    private val focused = intArrayOf(android.R.attr.state_focused)
    private val pressed = intArrayOf(android.R.attr.state_pressed)
    private val disabled = intArrayOf(-android.R.attr.state_enabled)
    private val normal = intArrayOf()

    fun label(value: String, size: Int = 15, bold: Boolean = false) = TextView(context).apply {
        text = value
        textSize = size.toFloat()
        setTextColor((if (bold) "#FAFAFD" else "#B8BBC8").toColorInt())
        if (bold) typeface = Typeface.create("sans-serif", Typeface.BOLD)
        setLineSpacing(dp(2).toFloat(), 1f)
    }

    fun button(value: String, icon: Int = 0, primary: Boolean = false, quiet: Boolean = false, action: () -> Unit) =
        Button(context).apply {
            text = value
            textSize = 15f
            isAllCaps = false
            isFocusable = true
            stateListAnimator = null
            minHeight = dp(if (primary) 54 else 50)
            typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
            layoutParams = params(10)
            background = StateListDrawable().apply {
                addState(disabled, surface("#202128"))
                addState(pressed, surface("#553241", "#FF6979"))
                addState(focused, surface("#383A49", "#FF7484"))
                addState(normal, when {
                    primary -> surface("#DB193B", "#F23550")
                    quiet -> surface("#00000000")
                    else -> surface("#24262F", "#393B47")
                })
            }
            setTextColor(ColorStateList(
                arrayOf(disabled, normal),
                intArrayOf("#9296A6".toColorInt(), (if (quiet) "#DADCE6" else "#FFFFFF").toColorInt())
            ))
            if (icon != 0) {
                setCompoundDrawablesRelativeWithIntrinsicBounds(icon, 0, 0, 0)
                compoundDrawableTintList = textColors
                if (value.isNotEmpty()) compoundDrawablePadding = dp(8)
            }
            setPadding(dp(16), dp(12), dp(16), dp(12))
            setOnClickListener { action() }
        }

    private fun iconButton(icon: Int, description: String, action: () -> Unit) =
        button("", icon, quiet = true, action = action).apply {
            contentDescription = description
            tooltipText = description
            setPadding(dp(13), 0, dp(13), 0)
            layoutParams = RowParams(dp(48), dp(48))
        }

    fun serverRow(name: String, url: String, action: () -> Unit) =
        button(name, R.drawable.ic_server, action = action).apply {
            gravity = Gravity.START or Gravity.CENTER_VERTICAL
            compoundDrawablePadding = dp(15)
            setCompoundDrawablesRelativeWithIntrinsicBounds(R.drawable.ic_server, 0, R.drawable.ic_arrow, 0)
            text = SpannableString("$name\n$url").apply {
                setSpan(ForegroundColorSpan("#BEC2D1".toColorInt()), name.length + 1, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                setSpan(RelativeSizeSpan(0.86f), name.length + 1, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            }
        }

    private fun heading(title: String, action: Button) = LinearLayout(context).apply {
        gravity = Gravity.CENTER_VERTICAL
        addView(label(title, 19, true).apply {
            setCompoundDrawablesRelativeWithIntrinsicBounds(R.drawable.ic_wifi, 0, 0, 0)
            compoundDrawablePadding = dp(10)
        }, RowParams(0, WRAP_CONTENT, 1f))
        addView(action)
    }

    private fun input(hintText: String, description: String, numeric: Boolean, send: () -> Unit) =
        EditText(context).apply {
            inputType = if (numeric) InputType.TYPE_CLASS_NUMBER
                else InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            setSingleLine(true)
            hint = hintText
            contentDescription = description
            importantForAutofill = IMPORTANT_FOR_AUTOFILL_NO
            setTextColor(Color.WHITE)
            setHintTextColor("#83889B".toColorInt())
            background = StateListDrawable().apply {
                addState(focused, surface("#17181F", "#FF657B"))
                addState(normal, surface("#111218", "#424452"))
            }
            minHeight = dp(56)
            setPadding(dp(12), dp(10), dp(12), dp(10))
            textSize = if (numeric) 25f else 16f
            if (numeric) {
                filters = arrayOf(InputFilter.LengthFilter(6))
                gravity = Gravity.CENTER
                typeface = Typeface.MONOSPACE
                letterSpacing = 0.28f
            }
            imeOptions = EditorInfo.IME_ACTION_GO
            setOnEditorActionListener { _, action, _ ->
                if (action == EditorInfo.IME_ACTION_GO) { send(); true } else false
            }
        }

    private val body = column()
    private val choices = LinearLayout(context)
    private val pair = column()
    private val codeRow = column().apply { gravity = Gravity.CENTER_VERTICAL }
    private val submit: Button
    private val nearby = column()
    private val notice = column()
    val actions = column()
    val servers = column()
    val status = label(resources.getString(R.string.search_network), 14)
    val search = iconButton(R.drawable.ic_refresh, resources.getString(R.string.search_again), discover)
    private val manual = column()
    private val toggle = button(resources.getString(R.string.enter_address), R.drawable.ic_link, quiet = true) {
        showAddress(!manual.isVisible)
    }
    lateinit var code: EditText
        private set
    lateinit var address: EditText
        private set

    init {
        isFillViewport = true
        background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
            intArrayOf("#21131D".toColorInt(), "#0E0F14".toColorInt(), "#0E0F14".toColorInt()))
        addView(body, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        body.addView(LinearLayout(context).apply {
            gravity = Gravity.CENTER_VERTICAL
            addView(ImageView(context).apply { setImageResource(R.drawable.streamer_mark) }, dp(38), dp(38))
            addView(label("StreamerAI", 21, true), RowParams(0, WRAP_CONTENT, 1f).apply { marginStart = dp(9) })
            addView(iconButton(R.drawable.ic_info, resources.getString(R.string.about_updates), about))
            addView(iconButton(R.drawable.ic_power, resources.getString(R.string.quit_app)) {
                activity.finishAndRemoveTask()
            })
        })

        notice.visibility = GONE
        notice.addView(actions)
        notice.addView(button(resources.getString(R.string.back_servers), quiet = true, action = cancel))
        body.addView(notice, params(26))
        body.addView(choices, params(20))
        choices.orientation = LinearLayout.VERTICAL
        choices.addView(pair)
        choices.addView(nearby)
        pair.addView(label(if (saved == null) resources.getString(R.string.connect_yours) else resources.getString(R.string.connect_other), 26, true))
        pair.addView(label(resources.getString(R.string.show_codes)), params(8))
        if (scan != null) {
            pair.addView(button(resources.getString(R.string.scan_code), R.drawable.ic_scan, primary = true, action = scan), params(22))
        }
        pair.addView(label(if (scan == null) resources.getString(R.string.six_digits) else resources.getString(R.string.enter_six), 14).apply {
            gravity = Gravity.CENTER
        }, params(20))
        fun submitCode() {
            val value = code.text.toString()
            if (CloudConnection.codePattern.matches(value)) connect(value, null)
            else code.error = resources.getString(R.string.all_digits)
        }
        code = input("000000", resources.getString(R.string.six_digits), true, ::submitCode)
        pair.addView(codeRow, params(10))
        codeRow.addView(code)
        submit = button(resources.getString(R.string.find_server), primary = true, action = ::submitCode)
        submit.isEnabled = false
        code.doAfterTextChanged { submit.isEnabled = CloudConnection.codePattern.matches(it.toString()) }
        codeRow.addView(submit)

        if (saved != null) {
            nearby.addView(label(if (saved.requiresWarp) resources.getString(R.string.saved_warp) else resources.getString(R.string.saved_direct), 19, true))
            nearby.addView(serverRow(saved.name, saved.url) {
                connect(saved.url, saved.serverId)
            })
            nearby.addView(button(resources.getString(R.string.forget_server), quiet = true) {
                AlertDialog.Builder(activity)
                    .setTitle(resources.getString(R.string.forget_confirm, saved.name))
                    .setMessage(resources.getString(R.string.forget_warning))
                    .setNegativeButton(resources.getString(R.string.cancel), null)
                    .setPositiveButton(resources.getString(R.string.forget_action)) { _, _ -> forget() }
                    .show()
            })
        }
        nearby.addView(heading(resources.getString(R.string.nearby), search))
        status.accessibilityLiveRegion = ACCESSIBILITY_LIVE_REGION_POLITE
        nearby.addView(status)
        nearby.addView(servers)
        nearby.addView(toggle)
        nearby.addView(manual)
        manual.visibility = GONE
        fun submitAddress() {
            val value = address.text.toString().trim()
            if (value.isEmpty()) address.error = resources.getString(R.string.address_required) else connect(value, null)
        }
        address = input("https://server.local:8443", resources.getString(R.string.address_link), false, ::submitAddress)
        manual.addView(address, params(8))
        manual.addView(button(resources.getString(R.string.connect), primary = true, action = ::submitAddress))
        if (isInTouchMode) {
            body.isFocusableInTouchMode = true
            body.requestFocus()
        } else (if (saved == null) pair else nearby).requestFocus(FOCUS_DOWN)
    }

    private var measuredFor = -1

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val w = MeasureSpec.getSize(widthMeasureSpec)
        if (w != measuredFor) {
            measuredFor = w
            arrange(w)
        }
        super.onMeasure(widthMeasureSpec, heightMeasureSpec)
    }

    private fun arrange(w: Int) {
        val wide = w >= dp(720)
        val side = maxOf(dp(22), (w - dp(if (wide) 960 else 480)) / 2)
        body.setPadding(side, dp(if (wide) 6 else 16), side, dp(24))
        val inline = wide && resources.configuration.fontScale <= 1.15f
        codeRow.orientation = if (inline) LinearLayout.HORIZONTAL else LinearLayout.VERTICAL
        code.layoutParams = if (inline) RowParams(0, WRAP_CONTENT, 1f) else params()
        submit.layoutParams = if (inline) RowParams(WRAP_CONTENT, WRAP_CONTENT).apply {
            marginStart = dp(10)
        } else params(10)
        choices.orientation = if (wide) LinearLayout.HORIZONTAL else LinearLayout.VERTICAL
        pair.layoutParams = if (wide) RowParams(0, WRAP_CONTENT, 1f) else params()
        nearby.layoutParams = if (wide) RowParams(0, WRAP_CONTENT, 1f).apply {
            marginStart = dp(44)
        } else params(24)
        val inset = maxOf(0, (w - 2 * side - dp(480)) / 2)
        notice.setPadding(inset, 0, inset, 0)
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        // Keep the address and its submit button together when the keyboard opens.
        if (h < oldh && address.hasFocus()) post {
            if (address.hasFocus()) smoothScrollTo(0, body.height)
        }
    }

    fun showAddress(visible: Boolean) {
        manual.visibility = if (visible) VISIBLE else GONE
        toggle.text = if (visible) resources.getString(R.string.hide_address) else resources.getString(R.string.enter_address)
        if (visible) edit(address) else {
            context.getSystemService(InputMethodManager::class.java)?.hideSoftInputFromWindow(windowToken, 0)
            toggle.requestFocus()
        }
    }

    fun edit(field: EditText) {
        clearNotice()
        field.requestFocus()
        field.post { context.getSystemService(InputMethodManager::class.java)?.showSoftInput(field, 0) }
    }

    fun clearNotice() {
        notice.visibility = GONE
        choices.visibility = VISIBLE
        actions.removeAllViews()
        if (!isInTouchMode) pair.requestFocus(FOCUS_DOWN)
    }

    fun back(): Boolean {
        if (!manual.isVisible) return false
        showAddress(false)
        return true
    }

    fun hasNotice() = notice.isVisible

    fun showWarp(target: ConnectionInput, installed: Boolean, hint: String?, reopening: Boolean) {
        showNotice(resources.getString(R.string.connect_cloudflare), resources.getString(R.string.known_server), false, R.drawable.ic_shield)
        actions.addView(column().apply {
            background = surface("#1D1D26", "#383843")
            setPadding(dp(16), dp(14), dp(16), dp(14))
            addView(label(target.url, 15, true))
            addView(label(target.warpTeam?.let { resources.getString(R.string.team, it) } ?: resources.getString(R.string.ask_team), 14), params(4))
        }, params(16))
        if (hint != null) actions.addView(label(hint).apply { setTextColor("#FFBC89".toColorInt()) }, params(12))
        val step = if (!installed) resources.getString(R.string.install_app) else if (reopening) resources.getString(R.string.reconnect_step) else resources.getString(R.string.login_step)
        val guide = if (installed && reopening)
            resources.getString(R.string.reopen_warp)
        else if (installed)
            resources.getString(R.string.sign_in_warp)
        else resources.getString(R.string.install_warp)
        actions.addView(label(step, 17, true), params(22))
        actions.addView(label(guide), params(6))
    }

    fun showNotice(title: String, detail: String, checking: Boolean, icon: Int) {
        context.getSystemService(InputMethodManager::class.java)?.hideSoftInputFromWindow(windowToken, 0)
        choices.visibility = GONE
        notice.visibility = VISIBLE
        actions.removeAllViews()
        actions.addView(label(title, 25, true).apply {
            accessibilityLiveRegion = ACCESSIBILITY_LIVE_REGION_POLITE
            setCompoundDrawablesRelativeWithIntrinsicBounds(icon, 0, 0, 0)
            compoundDrawablePadding = dp(12)
        })
        actions.addView(label(detail), params(12))
        if (checking) actions.addView(ProgressBar(context), RowParams(dp(36), dp(36)).apply {
            gravity = Gravity.CENTER
            topMargin = dp(20)
        })
        post { scrollTo(0, 0) }
    }
}
