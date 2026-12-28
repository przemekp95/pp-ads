package pl.pp.hub;

import jakarta.servlet.http.HttpServletRequest;
import java.net.*;
import java.net.http.*;
import java.time.*;
import java.util.concurrent.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
class StreamProof {
    private final Telemetry telemetry;
    private final HttpClient client;
    private final boolean timed;

    StreamProof(Telemetry telemetry, @Value("${PP_PROOF:0}") String proof,
                @Value("${PP_HUB_TRACE_STREAM:0}") String enabled, @Value("${PP_TEMPO:0}") String tempo) {
        this.telemetry = telemetry;
        timed = "1".equals(tempo);
        client = "1".equals(proof) && "1".equals(enabled) ? HttpClient.newBuilder()
                .version(HttpClient.Version.HTTP_1_1).proxy(HttpClient.Builder.NO_PROXY)
                .followRedirects(HttpClient.Redirect.NEVER).connectTimeout(Duration.ofSeconds(1)).build() : null;
    }

    // Fixed local fault injector forwards only the synthetic break to Stream.
    int proxyPort() { return 14322; }

    @PostMapping("/v1/proof/stream")
    ResponseEntity<Void> check(HttpServletRequest request) {
        if (client == null || request.getHeader("Origin") != null
                || !"127.0.0.1".equals(request.getRemoteAddr()) || !"127.0.0.1".equals(request.getLocalAddr())
                || !("127.0.0.1:" + request.getLocalPort()).equals(request.getHeader("Host"))
                || !(request.getAttribute(Telemetry.Context.class.getName()) instanceof Telemetry.Context context))
            return ResponseEntity.notFound().build();

        // Each attempt issues a fresh disposable ticket. No decision or confirmation follows.
        for (int attempt = 1; attempt <= 2; attempt++) {
            var span = telemetry.id(8);
            var child = "00-" + context.trace() + "-" + span + "-" + context.flags();
            var post = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + proxyPort() + "/api/v1/stream/break"))
                    .header("Content-Type", "application/json").header("Origin", "http://127.0.0.1:4322")
                    .header("traceparent", child).header("X-Request-Id", context.trace())
                    .POST(HttpRequest.BodyPublishers.ofString("{\"vp9\":false}")).build();
            var started = timed ? Instant.now() : null;
            var future = client.sendAsync(post, HttpResponse.BodyHandlers.discarding());
            int status;
            boolean timeout = false;
            try {
                status = future.get(1, TimeUnit.SECONDS).statusCode();
            } catch (TimeoutException failure) {
                future.cancel(true);
                timeout = true;
                status = 504;
            } catch (ExecutionException failure) {
                timeout = failure.getCause() instanceof HttpTimeoutException;
                status = timeout ? 504 : 502;
            } catch (InterruptedException failure) {
                future.cancel(true);
                Thread.currentThread().interrupt();
                status = 502;
            }
            if ("01".equals(context.flags())) {
                Telemetry.timing(context.trace(), span, started);
                System.out.println("{\"service\":\"hub\",\"kind\":\"client\",\"trace\":\"" + context.trace()
                        + "\",\"parent\":\"" + context.span() + "\",\"span\":\"" + span + "\",\"status\":" + status
                        + ",\"attempt\":" + attempt + ",\"timeout\":" + timeout + "}");
            }
            if (!timeout) return ResponseEntity.status(status == 201 ? 204 : 502).build();
        }
        return ResponseEntity.status(504).build();
    }
}
