package pl.pp.hub;

import java.io.IOException;
import java.security.SecureRandom;
import java.util.HexFormat;
import java.util.concurrent.atomic.LongAdder;
import java.util.regex.Pattern;
import jakarta.servlet.*;
import jakarta.servlet.http.*;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
class Telemetry extends OncePerRequestFilter {
    @org.springframework.beans.factory.annotation.Value("${PP_PROOF:0}")
    private String proof;
    @org.springframework.beans.factory.annotation.Value("${PP_TEMPO:0}")
    private String tempo;
    private static final Pattern PARENT = Pattern.compile(
            "00-((?!0{32})[0-9a-f]{32})-(?!0{16})[0-9a-f]{16}-(0[01])");
    private final SecureRandom random = new SecureRandom();
    private final LongAdder[] counts = {new LongAdder(), new LongAdder(), new LongAdder(),
            new LongAdder(), new LongAdder()};

    String id(int size) {
        byte[] bytes = new byte[size];
        do {
            random.nextBytes(bytes);
        } while (java.util.Arrays.equals(bytes, new byte[size]));
        return HexFormat.of().formatHex(bytes);
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
                                    FilterChain chain) throws IOException, ServletException {
        if ("/metrics".equals(request.getRequestURI())) {
            if (!"GET".equals(request.getMethod()) || !"127.0.0.1".equals(request.getRemoteAddr())
                    || !"127.0.0.1".equals(request.getLocalAddr())
                    || !("127.0.0.1:" + request.getLocalPort()).equals(request.getHeader("Host"))) {
                response.setStatus(404);
                return;
            }
            response.setContentType("text/plain; version=0.0.4; charset=utf-8");
            response.setHeader("Cache-Control", "no-store");
            var out = response.getWriter();
            out.println("# TYPE pp_http_requests_total counter");
            for (int i = 0; i < counts.length; i++)
                out.printf("pp_http_requests_total{service=\"hub\",status=\"%dxx\"} %d%n", i+1, counts[i].sum());
            return;
        }
        var values = request.getHeaders("traceparent");
        var parent = PARENT.matcher(values.hasMoreElements() ? values.nextElement() : "");
        boolean valid = !values.hasMoreElements() && parent.matches();
        String trace = valid ? parent.group(1) : id(16);
        String flags = valid ? parent.group(2) : "00";
        response.setHeader("X-Request-Id", trace);
        String span = id(8);
        request.setAttribute(Context.class.getName(), new Context(trace, span, flags));
        response.setHeader("traceparent", "00-" + trace + "-" + span + "-" + flags);
        boolean timed = "1".equals(proof) && "1".equals(tempo) && "01".equals(flags);
        var started = timed ? java.time.Instant.now() : null;
        boolean completed = false;
        try {
            chain.doFilter(request, response);
            completed = true;
        } finally {
            timing(trace, span, started);
            int status = completed ? response.getStatus() / 100 : 5;
            if ("1".equals(proof) && "01".equals(flags)) {
                System.out.println("{\"service\":\"hub\",\"kind\":\"server\",\"trace\":\"" + trace
                        + "\",\"parent\":\"" + parent.group().substring(36, 52)
                        + "\",\"span\":\"" + span + "\",\"status\":" + (completed ? response.getStatus() : 500) + "}");
            }
            if (status >= 1 && status <= 5) counts[status-1].increment();
        }
    }

    record Context(String trace, String span, String flags) {}

    static void timing(String trace, String span, java.time.Instant started) {
        if (started == null) return;
        var ended = java.time.Instant.now();
        long startNs = started.getEpochSecond() * 1_000_000_000L + started.getNano();
        long endNs = ended.getEpochSecond() * 1_000_000_000L + ended.getNano();
        System.out.printf("PP_TIME %s %s %d %d%n", trace, span, startNs, endNs);
    }
}
