package pl.pp.hub;

import com.github.tomakehurst.wiremock.WireMockServer;
import java.net.URI;
import java.net.http.*;
import java.nio.file.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.*;
import static com.github.tomakehurst.wiremock.client.WireMock.*;
import static com.github.tomakehurst.wiremock.core.WireMockConfiguration.options;
import static com.github.tomakehurst.wiremock.http.Fault.EMPTY_RESPONSE;
import static com.github.tomakehurst.wiremock.stubbing.Scenario.STARTED;
import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest(properties = "server.address=127.0.0.1", webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class DistributionTest {
    static final WireMockServer media = new WireMockServer(options().bindAddress("127.0.0.1").dynamicPort());
    @LocalServerPort int port;
    final HttpClient client = HttpClient.newHttpClient();

    @DynamicPropertySource
    static void enable(DynamicPropertyRegistry properties) {
        media.start();
        properties.add("demo.media-port", media::port);
    }

    @AfterAll static void stop() { media.stop(); }
    @BeforeEach void reset() { media.resetAll(); }

    private String sync(String provider, int revision, int status) throws Exception {
        var url = URI.create("http://127.0.0.1:" + port + "/demo/sync/" + provider + "/" + revision);
        var result = client.send(HttpRequest.newBuilder(url).POST(HttpRequest.BodyPublishers.noBody()).build(),
                HttpResponse.BodyHandlers.ofString());
        assertEquals(status, result.statusCode());
        return result.body();
    }

    @ParameterizedTest
    @ValueSource(strings = {"A", "B"})
    void publishesOnceThenWithdrawsDespiteLostReply(String provider) throws Exception {
        var fixtures = Path.of("src/test/resources");
        String input = Files.readString(fixtures.resolve(provider + "-input.json"));
        String expected = Files.readString(fixtures.resolve(provider + "-expected.json"));
        String source = "/management/" + provider + "/1";
        String target = "/distribution/pp/" + provider + "_film";
        String key = provider + "-film-1";
        media.stubFor(get(source).inScenario("outage").whenScenarioStateIs(STARTED)
                .willReturn(serviceUnavailable()).willSetStateTo("up"));
        media.stubFor(get(source).inScenario("outage").whenScenarioStateIs("up").willReturn(okJson(input)));
        media.stubFor(put(target).inScenario("delivery").whenScenarioStateIs(STARTED)
                .withHeader("Idempotency-Key", equalTo(key)).withRequestBody(equalToJson(expected))
                .willReturn(aResponse().withFault(EMPTY_RESPONSE)).willSetStateTo("published"));
        media.stubFor(put(target).inScenario("delivery").whenScenarioStateIs("published")
                .withHeader("Idempotency-Key", equalTo(key)).withRequestBody(equalToJson(expected))
                .willReturn(noContent()));
        assertEquals("published", sync(provider, 1, 200));
        assertEquals("duplicate", sync(provider, 1, 200));
        media.verify(2, getRequestedFor(urlEqualTo(source)));
        media.verify(2, putRequestedFor(urlEqualTo(target)));
        media.stubFor(get("/management/" + provider + "/3").willReturn(okJson(
                input.replace("2031-01-01", "2030-05-01"))));
        media.stubFor(delete(target).atPriority(10).willReturn(serviceUnavailable()));
        sync(provider, 3, 502);
        media.verify(3, deleteRequestedFor(urlEqualTo(target)));
        assertEquals("stale", sync(provider, 2, 200));
        media.stubFor(delete(target).inScenario("delivery").whenScenarioStateIs("published")
                .withHeader("Idempotency-Key", equalTo(provider + "-film-3"))
                .willReturn(noContent()).willSetStateTo("withdrawn"));
        assertEquals("withdrawn", sync(provider, 3, 200));
        assertEquals("stale", sync(provider, 2, 200));
        media.verify(4, deleteRequestedFor(urlEqualTo(target)));
        assertTrue(media.findAllUnmatchedRequests().isEmpty());
    }
}
