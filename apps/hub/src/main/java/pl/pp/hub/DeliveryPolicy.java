package pl.pp.hub;

import java.io.IOException;
import java.io.InputStream;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import tools.jackson.core.JacksonException;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.databind.*;
import tools.jackson.databind.json.JsonMapper;

// Pure policy. The authenticated Stream ingress owns every durable transition.
@RestController
class DeliveryPolicy {
    private static final JsonMapper JSON = JsonMapper.builder()
            .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
            .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES,
                    DeserializationFeature.FAIL_ON_MISSING_CREATOR_PROPERTIES,
                    DeserializationFeature.FAIL_ON_NULL_CREATOR_PROPERTIES,
                    DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .disable(DeserializationFeature.ACCEPT_FLOAT_AS_INT)
            .disable(MapperFeature.ALLOW_COERCION_OF_SCALARS)
            .build();

    record Notification(String id, String resource, long version) {}
    record Attempt(int attempt, String result, long now, long deadline, double sample) {}
    record Decision(String state, Long nextAt) {}
    record Replay(String state, int attempt, String eventId, String actor, String reason, long now) {}

    @PostMapping(value="/v1/{operation:notification|delivery|replay}/{source}", consumes="application/json")
    ResponseEntity<?> evaluate(@PathVariable String operation, @PathVariable String source,
                               InputStream input) throws IOException {
        byte[] raw = input.readNBytes(8193);
        if (raw.length > 8192) return ResponseEntity.status(413).build();
        try {
            require(source.matches("[AB]"));
            Object response = switch (operation) {
                case "notification" -> {
                    var n = JSON.readValue(raw, Notification.class);
                    require(n != null && id(n.id) && id(n.resource)
                            && n.version > 0 && n.version <= 9007199254740991L);
                    yield n;
                }
                case "delivery" -> decide(JSON.readValue(raw, Attempt.class));
                case "replay" -> replay(source, JSON.readValue(raw, Replay.class));
                default -> throw new IllegalArgumentException();
            };
            return ResponseEntity.ok(response);
        } catch (JacksonException | IllegalArgumentException invalid) {
            return ResponseEntity.badRequest().build();
        }
    }

    private static boolean id(String value) {
        return value != null && value.matches("[A-Za-z0-9_-]{1,64}");
    }

    private static void require(boolean valid) {
        if (!valid) throw new IllegalArgumentException();
    }

    private static Decision decide(Attempt a) {
        require(a != null && a.attempt >= 1 && a.attempt <= 8 && a.now >= 0
                && a.sample >= 0 && a.sample < 1 && a.deadline >= a.now
                && a.result.matches("schema|timeout|[1-5][0-9]{2}"));
        if (a.result.equals("schema")) return new Decision("quarantine", null);
        if (a.result.startsWith("2")) return new Decision("sent", null);
        if (a.attempt < 8 && a.result.matches("timeout|408|429|5[0-9]{2}")) {
            long jitter = 1 + (long)(a.sample * 1000 * (1 << (a.attempt - 1)));
            if (a.deadline <= 253402300799999L - jitter)
                return new Decision("retry", a.deadline + jitter);
        }
        return new Decision("dlq", null);
    }

    private static Object replay(String source, Replay r) {
        require(r != null && "dlq".equals(r.state) && id(r.eventId) && r.now >= 0
                && r.attempt >= 1 && r.attempt <= 8 && !r.actor.isBlank() && !r.reason.isBlank());
        var audit = Map.of("actor", r.actor, "reason", r.reason, "at", r.now,
                "source", source, "eventId", r.eventId, "priorAttempts", r.attempt);
        return Map.of("source", source, "eventId", r.eventId, "state", "retry",
                "attempt", 0, "nextAt", r.now, "audit", audit);
    }
}
