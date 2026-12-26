package ai.streamer.client

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class PairingTest {
    private val key = "a".repeat(64)
    private val qr = "https://cloud.streamer-ai.workers.dev/connect#$key"
    private val link = "streamerai://connect?url=https%3A%2F%2Fhome.example&serverId=home&invitation=$key"
    private val payload = JSONObject().put("origin", "https://home.example").put("serverId", "home")
        .put("requiresWarp", true).put("warpTeam", "my-team").put("expiresAt", 300000L)

    @Test fun savedWarpModeIsBoundToOneServerAndDoesNotSaveTheInvitation() {
        val server = HomeServer("home", null, "Cinema", "https://home.example", true, "my-team")
        val saved = HomeServer.saved(server.json())
        val input = ConnectionInput(server.url)
        assertEquals(input.withWarp(true, "my-team", null), saved.reopen(input, "home"))
        assertFalse(saved.reopen(input, "other").requiresWarp)
        assertFalse(saved.reopen(ConnectionInput("https://other.example"), null).requiresWarp)
        val old = JSONObject(server.json()).apply { remove("requiresWarp") }
        assertFalse(HomeServer.saved(old.toString()).requiresWarp)
        assertFalse(server.json().contains("invitation"))
    }

    @Test fun scannerAcceptsOnlyAnExactCloudPairingQr() {
        assertTrue(CloudConnection.isPairingQr(qr))
        assertEquals(key, CloudConnection.lookup(qr)!!.getString("key"))
        for (invalid in listOf(
            "123456", link, "intent://settings", "https://home.example", qr + "0", qr.dropLast(1),
            qr.replace("https:", "http:"), qr.replace(".dev/", ".dev@evil.test/"),
            qr.replace("connect#", "connect?team=evil#"),
        )) assertFalse(invalid, CloudConnection.isPairingQr(invalid))
    }

    @Test fun qrAndHostedLinkShareTheSameOrganizationAndExpiry() {
        val target = CloudConnection.resolved(payload, CloudConnection.lookup(qr)!!)
        assertEquals(ConnectionInput("https://home.example", "home", key, true, "my-team", 300000L), target)
        assertEquals(target, ServerPolicy.connection("$link&warp=1&warpTeam=my-team&expiresAt=300000"))
        assertFalse(target.qrExpired(299999L))
        assertTrue(target.qrExpired(300000L))
    }

    @Test fun manualCodeOnlyStartsOwnerApproval() {
        val lookup = CloudConnection.lookup("012345")!!
        assertEquals("012345", lookup.getString("code"))
        val target = CloudConnection.resolved(payload, lookup)
        assertEquals(ConnectionInput("https://home.example", "home", "manual", true, "my-team"), target)
        assertFalse(target.qrExpired(500000L))
    }

    @Test fun optionalTeamIsUsedOnlyForWarpAndValidatedBeforeEnrollment() {
        assertNull(ServerPolicy.connection("$link&warpTeam=unused").warpTeam)
        assertNull(ServerPolicy.connection("$link&warp=1").warpTeam)
        assertThrows(IllegalArgumentException::class.java) {
            ServerPolicy.connection("$link&warp=1&warpTeam=home&warp%54eam=other")
        }
        assertNull(CloudConnection.resolved(payload.put("requiresWarp", false), CloudConnection.lookup(qr)!!).warpTeam)
        assertNull(CloudConnection.resolved(payload.put("requiresWarp", true).put("warpTeam", JSONObject.NULL), CloudConnection.lookup(qr)!!).warpTeam)
        for (bad in listOf("", "-team", "team-", "a".repeat(64), "a%26b", "team.other", "abc@evil", "MyTeam")) {
            assertThrows(IllegalArgumentException::class.java) { ServerPolicy.connection("$link&warp=1&warpTeam=$bad") }
            assertThrows(IllegalArgumentException::class.java) {
                CloudConnection.resolved(payload.put("warpTeam", bad), CloudConnection.lookup(qr)!!)
            }
        }
    }
}
