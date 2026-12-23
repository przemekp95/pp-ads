package pl.pp.hub;

import java.io.IOException;
import java.io.InputStream;
import java.util.*;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import tools.jackson.core.JacksonException;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.databind.*;
import tools.jackson.databind.json.JsonMapper;

@RestController
class Preview {
    private static final JsonMapper JSON = JsonMapper.builder()
            .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
            .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES,
                    DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .disable(MapperFeature.ALLOW_COERCION_OF_SCALARS)
            .build();

    record Envelope(String schema, String publisher, String id, Data data) {}
    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    record Data(String name, Episode episode, Asset source, Asset artwork,
                List<Track> tracks, Rights rights, Bundle bundle) {}
    record Episode(String series, long number) {}
    record Asset(String id, String origin, String sha256) {}
    record Track(String id, String origin, String sha256, String kind, String language, String source) {}
    record Rights(String id, String territory, String from, String until) {}
    record Bundle(String id, List<String> files, String rights) {}
    record Entry(String publisher, String title, Data data) {}

    @PostMapping(value = "/v1/preview/{provider}/{publisher}", consumes = "application/json")
    ResponseEntity<Entry> preview(@PathVariable String provider, @PathVariable String publisher,
                                  InputStream input) throws IOException {
        byte[] bytes = input.readNBytes(65537);
        if (bytes.length > 65536) return ResponseEntity.status(413).build();
        try {
            Envelope body = JSON.readValue(bytes, Envelope.class);
            check(body != null && provider.matches("[AB]") && publisher.equals(body.publisher)
                    && publisher.matches("[A-Za-z0-9_-]{1,64}") && (provider + "/1").equals(body.schema));
            String title = scope(provider, body.id);
            var mapper = new Mapping(publisher + "/" + body.id + "/", publisher + "/" + title + "/");
            return ResponseEntity.ok(new Entry(publisher, title, mapper.map(body.data, publisher, provider)));
        } catch (JacksonException | IllegalArgumentException invalid) {
            return ResponseEntity.badRequest().build();
        }
    }

    private static void check(boolean valid) {
        if (!valid) throw new IllegalArgumentException();
    }

    private static String scope(String provider, String id) {
        check(id != null && id.matches("[A-Za-z0-9_-]{1,62}"));
        return provider + "_" + id;
    }

    private record Mapping(String prefix, String target) {
        String local(String id) {
            check(id != null && id.startsWith(prefix));
            String key = id.substring(prefix.length());
            check(key.matches("[A-Za-z0-9_-]{1,64}"));
            return target + key;
        }

        Asset asset(Asset a) {
            check(a != null && "synthetic".equals(a.origin));
            return new Asset(local(a.id), a.origin, a.sha256);
        }

        Data map(Data data, String publisher, String provider) {
            check(data != null && data.tracks != null && data.tracks.size() <= 100);
            Asset source = asset(data.source);
            Asset artwork = asset(data.artwork);
            Set<String> ids = new HashSet<>();
            ids.add(source.id);
            check(ids.add(artwork.id));
            List<Track> tracks = new ArrayList<>();
            for (Track t : data.tracks) {
                check(t != null && "synthetic".equals(t.origin) && data.source.id.equals(t.source));
                String id = local(t.id);
                check(ids.add(id));
                tracks.add(new Track(id, t.origin, t.sha256, t.kind, t.language, source.id));
            }
            Rights r = data.rights;
            Bundle b = data.bundle;
            check(r != null && b != null && b.files != null);
            Rights rights = new Rights(local(r.id), r.territory, r.from, r.until);
            check(r.id.equals(b.rights) && b.files.size() == ids.size());
            var files = b.files.stream().map(this::local).toList();
            check(ids.equals(new HashSet<>(files)) && ids.add(rights.id) && ids.add(local(b.id)));
            Bundle bundle = new Bundle(local(b.id), files, rights.id);
            Episode episode = data.episode;
            if (episode != null) {
                check(episode.series != null && episode.series.startsWith(publisher + "/"));
                String key = episode.series.substring(publisher.length() + 1);
                episode = new Episode(publisher + "/" + scope(provider, key), episode.number);
            }
            return new Data(data.name, episode, source, artwork, tracks, rights, bundle);
        }
    }
}
