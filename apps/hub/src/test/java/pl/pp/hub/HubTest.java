package pl.pp.hub;

import java.net.URI;
import java.net.http.*;
import java.nio.file.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import tools.jackson.databind.json.JsonMapper;
import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest(properties = {"PP_PROOF=1", "PP_TEMPO=1", "PP_HUB_TRACE_STREAM=0"}, webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class HubTest {
    @LocalServerPort int port;
    private final HttpClient client = HttpClient.newHttpClient();

    private String fixture(String name) throws Exception {
        return Files.readString(Path.of("src/test/resources/" + name + ".json"));
    }

    private HttpResponse<String> post(String provider, String body) throws Exception {
        var url = URI.create("http://127.0.0.1:" + port + "/v1/preview/" + provider + "/pp");
        var request = HttpRequest.newBuilder(url).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body)).build();
        return client.send(request, HttpResponse.BodyHandlers.ofString());
    }

    @Test
    void traceProofNeedsSeparateOptIn() throws Exception {
        var url = URI.create("http://127.0.0.1:" + port + "/v1/proof/stream");
        var request = HttpRequest.newBuilder(url).POST(HttpRequest.BodyPublishers.noBody()).build();
        assertEquals(404, client.send(request, HttpResponse.BodyHandlers.discarding()).statusCode());
    }

    @ParameterizedTest
    @ValueSource(strings = {"A", "B"})
    void matchesExchange(String provider) throws Exception {
        var result = post(provider, fixture(provider + "-input"));
        assertEquals(200, result.statusCode());
        var json = new JsonMapper();
        assertEquals(json.readTree(fixture(provider + "-expected")), json.readTree(result.body()));
    }

    @Test
    void rejectsAmbiguousOrForeignReferences() throws Exception {
        String body = fixture("A-input");
        assertEquals(400, post("B", body).statusCode());
        assertEquals(400, post("A", body.replaceFirst("pp/film", "other/film")).statusCode());
        assertEquals(400, post("A", body.replace("pp/kosmos", "pp/../kosmos")).statusCode());
        assertEquals(400, post("A", body.replaceFirst("film", "x".repeat(63))).statusCode());
        assertEquals(400, post("A", body.replaceFirst("\\{", "{\"id\":\"film\",")).statusCode());
        assertEquals(400, post("A", body + "{}").statusCode());
        assertEquals(413, post("A", body + " ".repeat(65536)).statusCode());
    }

    @Test
    void oversizedStreamIsNotDrainedByController() throws Exception {
        var stream = org.mockito.Mockito.mock(java.io.InputStream.class);
        org.mockito.Mockito.when(stream.readNBytes(65537)).thenReturn(new byte[65537]);
        assertEquals(413, new Preview().preview("A", "pp", stream).getStatusCode().value());
        org.mockito.Mockito.verify(stream).readNBytes(65537);
        org.mockito.Mockito.verifyNoMoreInteractions(stream);
    }

    @Test
    void standaloneFilmOmitsEpisode() throws Exception {
        var json = new JsonMapper();
        var body = (tools.jackson.databind.node.ObjectNode) json.readTree(fixture("A-input")).get("data");
        body.remove("episode");
        var result = post("A", json.writeValueAsString(java.util.Map.of(
                "schema", "A/1", "publisher", "pp", "id", "film", "data", body)));
        assertEquals(200, result.statusCode());
        assertFalse(json.readTree(result.body()).get("data").has("episode"));
    }

    @Test
    @org.junit.jupiter.api.extension.ExtendWith(org.springframework.boot.test.system.OutputCaptureExtension.class)
    void preservesTraceAndCountsErrorsWithoutIds(org.springframework.boot.test.system.CapturedOutput output) throws Exception {
        String base = "http://127.0.0.1:" + port;
        String trace = "f".repeat(32);
        var request = HttpRequest.newBuilder(URI.create(base + "/v1/preview/A/pp"))
                .header("Content-Type", "application/json")
                .header("traceparent", "00-" + trace + "-aaaaaaaaaaaaaaaa-01")
                .POST(HttpRequest.BodyPublishers.ofString("{}")).build();
        var result = client.send(request, HttpResponse.BodyHandlers.ofString());
        assertEquals(400, result.statusCode());
        assertTrue(output.getOut().contains("\"parent\":\"aaaaaaaaaaaaaaaa\""));
        assertEquals(trace, result.headers().firstValue("x-request-id").orElse(""));
        String child = result.headers().firstValue("traceparent").orElse("");
        assertTrue(child.matches("00-" + trace + "-[0-9a-f]{16}-01"));
        assertFalse(child.contains("aaaaaaaaaaaaaaaa"));
        assertTrue(output.getOut().contains("PP_TIME " + trace + " " + child.substring(36, 52) + " "));
        var metrics = client.send(HttpRequest.newBuilder(URI.create(base + "/metrics")).build(),
                HttpResponse.BodyHandlers.ofString());
        assertEquals(200, metrics.statusCode());
        assertTrue(metrics.body().contains("pp_http_requests_total{service=\"hub\",status=\"4xx\"} "));
        assertFalse(metrics.body().contains(trace));
    }

}
