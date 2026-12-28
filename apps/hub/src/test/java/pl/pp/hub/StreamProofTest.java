package pl.pp.hub;

import com.sun.net.httpserver.HttpServer;
import java.net.*;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.*;
import org.springframework.boot.test.web.server.LocalServerPort;
import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest(properties = {"PP_PROOF=1","PP_HUB_TRACE_STREAM=1","PP_TEMPO=0"},
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ExtendWith(OutputCaptureExtension.class)
class StreamProofTest {
    @LocalServerPort int port;
    @org.springframework.test.context.bean.override.mockito.MockitoSpyBean StreamProof proof;
    private static final String TRACE = "e".repeat(32);
    private static final String PARENT = "00-" + TRACE + "-aaaaaaaaaaaaaaaa-01";
    private final HttpClient client = HttpClient.newHttpClient();

    private HttpResponse<String> send(boolean origin) throws Exception {
        var builder = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/v1/proof/stream"))
                .header("traceparent", PARENT).POST(HttpRequest.BodyPublishers.noBody());
        if (origin) builder.header("Origin", "http://localhost");
        return client.send(builder.build(), HttpResponse.BodyHandlers.ofString());
    }

    @Test
    void boundedRetryWithNewChildAndNoPayload(CapturedOutput output) throws Exception {
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        var pool = Executors.newFixedThreadPool(2);
        var headers = new CopyOnWriteArrayList<String>();
        server.setExecutor(pool);
        server.createContext("/api/v1/stream/break", exchange -> {
            try (exchange) {
                var h = exchange.getRequestHeaders();
                if (!"POST".equals(exchange.getRequestMethod()) ||
                        !"http://127.0.0.1:4322".equals(h.getFirst("Origin")) ||
                        !"{\"vp9\":false}".equals(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8)))
                    return;
                headers.add(h.getFirst("traceparent"));
                int n = headers.size();
                if (n == 1 || n >= 4) {
                    try { Thread.sleep(1400); } catch (InterruptedException stopped) { return; }
                }
                var bytes = "synthetic-ticket-marker".getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(n > 2 ? 503 : 201, bytes.length);
                exchange.getResponseBody().write(bytes);
            }
        });
        try {
            server.start();
            assertEquals(14322, proof.proxyPort());
            org.mockito.Mockito.doReturn(server.getAddress().getPort()).when(proof).proxyPort();
            assertEquals(404, send(true).statusCode());
            var response = send(false);
            assertEquals(204, response.statusCode());
            assertEquals("", response.body());
            String parent = response.headers().firstValue("traceparent").orElseThrow().substring(36, 52);
            assertEquals(2, headers.size());
            assertNotEquals(headers.get(0), headers.get(1));
            for (int i = 0; i < 2; i++) {
                String child = headers.get(i);
                assertTrue(child.matches("00-" + TRACE + "-[0-9a-f]{16}-01"));
                assertTrue(output.getOut().contains("\"parent\":\"" + parent + "\",\"span\":\""
                        + child.substring(36, 52) + "\",\"status\":" + (i == 0 ? 504 : 201) + ",\"attempt\":" + (i + 1)));
            }
            assertEquals(502, send(false).statusCode());
            assertEquals(3, headers.size());
            assertEquals(504, send(false).statusCode());
            assertEquals(5, headers.size());
            assertTrue(output.getOut().contains("\"attempt\":2,\"timeout\":true"));
            assertFalse(output.getAll().contains("synthetic-ticket-marker"));
            assertFalse(output.getOut().contains("PP_TIME " + TRACE));
        } finally {
            server.stop(0);
            pool.shutdownNow();
        }
    }
}
