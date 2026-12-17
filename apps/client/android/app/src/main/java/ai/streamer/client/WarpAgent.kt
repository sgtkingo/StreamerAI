package ai.streamer.client

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import androidx.core.net.toUri

/** Only this package may receive an organization name. No invitation data leaves the client. */
class WarpAgent(private val activity: Activity) {
    private val agent = "com.cloudflare.cloudflareoneagent"
    private val packages get() = activity.packageManager

    @Suppress("DEPRECATION")
    fun installed(): Boolean = try {
        packages.getApplicationInfo(agent, 0).enabled
    } catch (_: PackageManager.NameNotFoundException) {
        false
    }

    fun install(): Boolean =
        launch(Intent(Intent.ACTION_VIEW, "market://details?id=$agent".toUri()).setPackage("com.android.vending")) ||
            launch(Intent(Intent.ACTION_VIEW, "https://play.google.com/store/apps/details?id=$agent".toUri()))

    // Older versions do not support enrollment URLs. Let the user enter the team manually.
    fun open(target: ConnectionInput): Boolean {
        val team = target.warpTeam
        if (team != null && launch(Intent(Intent.ACTION_VIEW,
                "cf1app://oneapp.cloudflare.com/team?name=$team".toUri()).setPackage(agent))) return true
        return launch(packages.getLaunchIntentForPackage(agent) ?: packages.getLeanbackLaunchIntentForPackage(agent))
    }

    private fun launch(intent: Intent?): Boolean {
        if (intent == null) return false
        return try {
            activity.startActivity(intent)
            true
        } catch (_: ActivityNotFoundException) {
            false
        } catch (_: SecurityException) {
            false
        }
    }
}
