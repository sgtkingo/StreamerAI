package ai.streamer.client
import org.junit.Assert.*
import org.junit.Test
class ServerPolicyTest {
    @Test fun prefersSavedOriginAndNeverDowngradesTls() {
        val saved = "https://home.local:8443"
        val lan = "https://192.168.1.2:8443"
        assertEquals(listOf(saved,lan), ServerPolicy.choices(saved, listOf(lan, saved, "http://192.168.1.2:8080")))
    }
    @Test fun explainsPrivateDnsAndRouteFailures() {
        val dns = ServerPolicy.networkHint(java.net.UnknownHostException())
        assertTrue(dns.contains("name could not be resolved"))
        assertTrue(dns.contains("Cloudflare One (WARP)"))
        assertTrue(ServerPolicy.networkHint(java.net.NoRouteToHostException()).contains("unreachable"))
        assertFalse(ServerPolicy.networkHint(java.io.IOException("HTTP 503")).contains("WARP"))
    }

    @Test fun acceptsServerOriginsAndQrLinks() {
        assertEquals("https://home.local:8443", ServerPolicy.origin("https://home.local:8443/"))
        assertEquals(ConnectionInput("https://home.local:8443", "server-1"), ServerPolicy.connection("streamerai://connect?url=https%3A%2F%2Fhome.local%3A8443&serverId=server-1"))
    }
    @Test fun cloudInvitationsRequireHttpsAndTheServerIdentity() {
        val origin = "https://home.local:8443"
        val qrKey = "a".repeat(64)
        assertEquals(ConnectionInput(origin, "server-1", qrKey, true), ServerPolicy.connection("streamerai://connect?url=https%3A%2F%2Fhome.local%3A8443&serverId=server-1&invitation=$qrKey&warp=1"))
        assertEquals(ConnectionInput(origin, "server-1", qrKey), ServerPolicy.invitedConnection(origin, "server-1", qrKey))
        assertEquals(ConnectionInput(origin, "server-1", "manual"), ServerPolicy.connection("streamerai://connect?url=https%3A%2F%2Fhome.local%3A8443&serverId=server-1&invitation=manual"))
        for ((url, id) in listOf("http://192.168.1.2" to "server-1", origin to null)) {
            assertThrows(IllegalArgumentException::class.java) {
                ServerPolicy.invitedConnection(url, id, qrKey)
            }
        }
    }
    @Test fun rejectsNativeSchemesAndEmbeddedCredentials() {
        for (value in listOf("file:///etc/passwd", "javascript:alert(1)", "https://user:secret@host", "https://host/#setup=secret", "https://host/path", "http://public.example", "http://fd.public.example", "http://10.a.1.1.1")) {
            try { ServerPolicy.origin(value); fail("Accepted unsafe address") } catch (_: Exception) { }
        }
        assertFalse(ServerPolicy.safeExternal("intent://open")); assertFalse(ServerPolicy.sameOrigin("https://other.local", "https://home.local"))
        assertTrue(ServerPolicy.sameOrigin("https://home.local/api/v1/profiles", "https://home.local"))
    }
}
