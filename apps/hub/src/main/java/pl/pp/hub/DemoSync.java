package pl.pp.hub;

import java.io.*;
import java.net.URI;
import java.net.http.*;
import java.time.*;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import tools.jackson.databind.json.JsonMapper;

/** Local synthetic full snapshots only. No live provider credentials or arbitrary destinations. */
@RestController
@ConditionalOnProperty(name = "demo.media-port")
class DemoSync {
    private static final LocalDate AIR_DATE = LocalDate.of(2030, 6, 1);
    private final Map<String, Long> observed = new HashMap<>();
    private final Map<String, Long> delivered = new HashMap<>();
    private final HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(1))
            .proxy(HttpClient.Builder.NO_PROXY).build();
    private final URI root;
    private final Preview preview;
    private final JsonMapper json = new JsonMapper();

    DemoSync(@Value("${demo.media-port}") int port, Preview preview) {
        this.root = URI.create("http://127.0.0.1:" + port);
        this.preview = preview;
    }

    @PostMapping("/demo/sync/{provider:[AB]}/{revision}")
    synchronized ResponseEntity<String> sync(@PathVariable String provider, @PathVariable long revision,
                                             jakarta.servlet.http.HttpServletRequest request) {
        if (!"127.0.0.1".equals(request.getRemoteAddr()) || !"127.0.0.1".equals(request.getLocalAddr())
                || !("127.0.0.1:" + request.getLocalPort()).equals(request.getHeader("Host"))
                || request.getHeader("Origin") != null) return ResponseEntity.notFound().build();
        if (revision < 1) return ResponseEntity.badRequest().build();
        // An unacknowledged withdrawal must still fence older publication attempts.
        if (revision < observed.getOrDefault(provider, 0L)) return ResponseEntity.ok("stale");
        if (revision == delivered.getOrDefault(provider, 0L)) return ResponseEntity.ok("duplicate");
        observed.put(provider, revision);
        try {
            var fetch = HttpRequest.newBuilder(root.resolve("/management/" + provider + "/" + revision))
                    .timeout(Duration.ofSeconds(2)).GET().build();
            var snapshot = send(fetch);
            if (snapshot.statusCode() != 200) return ResponseEntity.status(502).build();
            var entry = preview.preview(provider, "pp", new ByteArrayInputStream(snapshot.body())).getBody();
            if (entry == null || !entry.title().equals(provider + "_film")) return ResponseEntity.status(422).build();

            var rights = entry.data().rights();
            boolean publish = "PL".equals(rights.territory()) && rights.from() != null && rights.until() != null
                    && !AIR_DATE.isBefore(LocalDate.parse(rights.from())) && AIR_DATE.isBefore(LocalDate.parse(rights.until()));
            var target = HttpRequest.newBuilder(root.resolve("/distribution/pp/" + entry.title()))
                    .timeout(Duration.ofSeconds(2)).header("Idempotency-Key", provider + "-film-" + revision);
            if (publish) target.header("Content-Type", "application/json")
                    .PUT(HttpRequest.BodyPublishers.ofByteArray(json.writeValueAsBytes(entry)));
            else target.DELETE();
            if (send(target.build()).statusCode() != 204) return ResponseEntity.status(502).build();
            delivered.put(provider, revision);
            return ResponseEntity.ok(publish ? "published" : "withdrawn");
        } catch (DateTimeException malformed) {
            return ResponseEntity.status(422).build();
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
            return ResponseEntity.status(503).build();
        } catch (IOException unavailable) {
            return ResponseEntity.status(502).build();
        }
    }

    private HttpResponse<byte[]> send(HttpRequest request) throws IOException, InterruptedException {
        for (int attempt = 1; ; attempt++) {
            try {
                var response = client.send(request, HttpResponse.BodyHandlers.ofByteArray());
                if (response.statusCode() < 500 || attempt == 3) return response;
            } catch (IOException failure) {
                if (attempt == 3) throw failure;
            }
            Thread.sleep(50L * attempt);
        }
    }
}
