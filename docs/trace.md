# Lokalna korelacja HTTP

[Próba D15.6 z osobnym kolektorem i wymuszonym timeoutem](collector.md) oraz [pomiar decyzji i czasu przywrócenia](decision-monitoring.md).

Czy rośnie liczba błędów? Czy odczyt metryk działa dla wszystkich trzech usług? Czy dwa wywołania należą do jednego żądania?

Stream przekazuje do Ads i Hub nagłówek `traceparent` wersji 00 z flagą 00 lub 01. Każdy etap generuje własny identyfikator odcinka. Brak lub błąd formatu rozpoczyna nowy ślad. Pole odpowiedzi `X-Request-Id` to 32 cyfry szesnastkowe identyfikatora śladu. Porównuj je podczas testów HTTP. To niezaufany znacznik diagnostyczny, bez roli w autoryzacji lub deduplikacji. Domyślnie ślady pozostają w logach. Profil PP_TEMPO eksportuje jeden sprawdzony ślad do lokalnego Tempo.

## Widok dla dyżurnego

1. Uruchom oddzielne lokalne procesy Ads, Stream i Hub. Dla każdego sprawdź `curl --fail http://127.0.0.1:PORT/metrics` z portem 4321, 4322 lub 18093. Node odrzuca ten odczyt w profilu poda. Hub wymaga połączenia z obu stron przez IPv4 loopback. Nie wystawiaj ścieżki przez proxy.
2. Jeśli masz lokalny Prometheus, użyj `prometheus --config.file=infra/observability/prometheus.yml --web.listen-address=127.0.0.1:9090`. Konfiguracja wymaga wspólnej przestrzeni sieciowej hosta. Nie używa publicznych adresów docelowych.
3. Dla lokalnej Grafany nasłuchującej tylko na pętli zwrotnej użyj `infra/observability/datasource.yml` jako konfiguracji źródła w `provisioning/datasources`. Zaimportuj `infra/observability/dashboard.json`. Widok obejmuje tempo odpowiedzi i wynik pobrania metryk.
4. Przy wartości `up=0` sprawdź proces oraz dostępność portu. Przy wzroście 5xx odtwórz problem na syntetycznej paczce lub żądaniu decyzji, porównaj nagłówki i statusy. Sukces pobrania licznika nie potwierdza emisji ani rozliczenia.

Liczniki w pamięci procesu zerują się po restarcie. Obejmują klasy odpowiedzi 1xx–5xx bez ścieżek, identyfikatorów lub treści. Nie obejmują samego odczytu metryk. Node liczy zakończone odpowiedzi po wejściu do middleware. To pierwszy wycinek diagnostyki bez pomiarów percentyli i alarmów SLO.

## Powtarzalny test Prometheusa i Grafany

Z katalogu repozytorium uruchom `bash infra/observability/verify.sh` dla próbki syntetycznej albo `bash infra/observability/verify.sh 4322` dla działającego Stream. Pełny zestaw wymaga trzech uruchomionych usług i polecenia `bash infra/observability/verify.sh 4321 4322 18093`.

Skrypt wymaga Pythona 3 oraz lokalnych obrazów prom/prometheus:v3.5.0, grafana/grafana:12.1.0 i python:3.11-slim. Kontenery współdzielą izolowaną przestrzeń sieciową bez wyjścia na zewnątrz i opublikowanych portów. Anonimowy podgląd Grafany jest aktywny jedynie w tej przestrzeni. Przy każdym pobraniu przez Prometheusa lokalny proces łączy się przez prywatne gniazdo uniksowe z przekaźnikiem. Ten odczytuje na żywo pięć liczników z ustalonego adresu pętli zwrotnej. Nie przechowuje poprzedniej odpowiedzi. Niedostępna usługa lub błędny format skutkuje HTTP 503 i up=0.

Wariant `bash infra/observability/verify.sh --cycle` oczekuje kolejno na dostępność kompletu usług, niedostępność wyłącznie Ads i przywrócenie kompletu. Test pobiera pulpit przez API Grafany i wykonuje zapytania obu paneli przez serwer proxy źródła danych. Każdy etap wymaga dwóch odrębnych pomiarów w odstępie około sekundy. Oczekuj READY, DOWN i RECOVERED z czasem UTC oraz odpowiednio 15, 10 i 15 bieżącymi licznikami. Zapytanie rate może nadal widzieć serię sprzed awarii w oknie pięciu minut. Skrypt nie zatrzymuje usług. Nie ocenia wizualnego wyglądu paneli.

## Dowód korelacji

Procesy uruchomione z PP_PROOF=1 rejestrują dla flagi 01 wyłącznie usługę, typ odcinka, identyfikatory śladu i odcinków oraz status po stronie serwera. Test `tests/trace-live.mjs` wysyła żądanie podpisanej przerwy bez obsługi VP9 i sprawdza poprawną decyzję bez emisji. Następnie wysyła syntetyczny manifest A przez Stream do Hub. Dla każdej gałęzi odtwarza z lokalnych logów relację żądania, wyjścia ze Stream i wejścia do usługi docelowej. Nie publikuje treści, danych uwierzytelniających ani samych logów.

W odizolowanej sesji Ness można uruchomić dodatkową serię poleceniem `clean_node --env-file="$dir/stream.env" tests/trace-live.mjs "$dir" --100` w obrębie skryptu sesji. Każda próba ma unikalny identyfikator, dwa wywołania przez Stream oraz sześć odcinków. Dowodem odbioru jest 100/100 zweryfikowanych identyfikatorów i 200 gałęzi z poprawnymi powiązaniami. Test przerywa się przy niespodziewanym polu w zdarzeniu diagnostycznym.

## Alarm niedostępności

W profilu pomiarowym uruchom `bash infra/observability/check-alerts.sh` i następnie `PP_MEASURE=1 bash scripts/ness.sh`. Reguła PPAdsUnavailable weryfikuje brak odpowiedzi z lokalnego portu Ads. Interwał i próg jednej sekundy służą do krótkiej próby awarii. Brak próbek może też wynikać z błędu transportu metryk. Skrypt nie wysyła powiadomień.

Prometheus odczytuje co sekundę nowe wartości przez pośrednika z ograniczeniem do pięciu liczników HTTP na usługę. Test wymaga dwóch odrębnych odczytów dla każdego stanu oraz zgodności alarmu z oczekiwanym stanem Ads. W próbie z 23 grudnia 2026 przez API Grafany odczytano kolejno 15, 10 i 15 liczników oraz 0, 1 i 0 aktywnych alarmów. Pomiar obejmuje trzy punkty kontrolne i nie dowodzi spełnienia produkcyjnego SLO. Próba śladów objęła 100 identyfikatorów, 200 gałęzi i 600 powiązanych odcinków HTTP. Pozostaje obsługa śladów zadań asynchronicznych i rozproszony magazyn śladów.

## Zlecenia asynchroniczne

Przy PP_PROOF=1 wywołujący processDelivery może przekazać piąty argument, zaufany traceparent wspólny dla kolejnych prób. Każda wysyłka ma osobny span consumer. Status opisuje wywołanie odbiorcy, nie zatwierdzenie transakcji. Wyłączenie próbkowania pomija zapis. Identyfikatory klientów i treść zdarzenia nie trafiają do spanów.

W tests/trace-delivery.test.ts 100 syntetycznych zleceń wykonuje timeout oraz ponowienie z wynikiem 200. Łącznie 400 odcinków konsumenta i klienta. Osobny test wywołuje błąd zapisu diagnostyki. W tests/delivery-oracle.mjs na jednorazowym profilu Ness z PP_PROOF=1 zaobserwowano jeden ślad i osiem prób po ponownym połączeniu z bazą. Symulator zwrócił timeout i siedem razy 503. Kontekst utrzymuje wywołujący w pamięci. Przeniesienie go przez trwałą kolejkę po restarcie procesu i niezależny kolektor nadal wymagają odbioru.

## Lokalny pokaz Grafana Tempo

Na Linuksie użyj lokalnego Dockera z Compose i gniazdem Unix. Profil wymaga wolnej sieci 10.245.118.0/28, dostępu hosta do mostu i obrazów z [pliku Compose](../infra/tempo/compose.yaml). Nie uruchamiaj na współdzielonym serwerze. Grafana dopuszcza anonimowy odczyt. Tempo nie uwierzytelnia klientów. Nie ma publikacji portów ani połączenia sieci kontenerów z Internetem. Oba magazyny są tymczasowe. Nie podłączaj innych kontenerów ani proxy.

Przygotuj [zależności demo](ness.md) i sprawdź wersje narzędzi. Pobierz przypięte obrazy poleceniem `docker compose -p pp-ness-tempo -f infra/tempo/compose.yaml pull`, jeśli brakuje ich lokalnie. Następnie wykonaj kolejno

```bash
docker compose -p pp-ness-tempo -f infra/tempo/compose.yaml up -d --pull never
docker compose -p pp-ness-tempo -f infra/tempo/compose.yaml exec -T grafana curl -fsS --retry 20 --retry-connrefused --retry-delay 1 http://tempo:3200/ready
PP_TEMPO=1 bash scripts/ness.sh
```

W wierszu `Tempo verified` znajdziesz identyfikator. Wklej go w Trace ID na [lokalnym dashboardzie](http://10.245.118.2:3000/d/pp-ness-trace/pp) i zatwierdź Enter. Rozwiń pp-ads i pp-hub. Sprawdź atrybut http.response.status_code, odpowiednio 201 i 200. Wersja rozszerzona `PP_TEMPO=1 PP_MEASURE=1 PP_FAST=1 bash scripts/ness.sh` dodatkowo uruchamia dotychczasowe próby Prometheusa z osobną instancją Grafany i test PP TV. Po pokazie zatrzymaj środowisko poleceniem `docker compose -p pp-ness-tempo -f infra/tempo/compose.yaml down`. Zatrzymanie usuwa dane z tmpfs.

Klient weryfikuje 100 śladów, 200 gałęzi i 600 odcinków aplikacji. Eksportuje przez OTLP/HTTP ostatni kompletny ślad. Korzeń ness-client mierzy cały scenariusz, w tym oczekiwanie na odczyt logów. To dwa wywołania przez Stream z tym samym rodzicem, decyzja Ads oraz podgląd pakietu przez Hub. Odcinki klienta Node kończą się po nagłówkach odpowiedzi. Odcinki serwera mierzą obsługę HTTP w Node lub filtr Springa. Wspólny zegar hosta jest założeniem pokazu. Do Tempo trafiają identyfikatory, stałe nazwy, rodzaj, czasy i statusy HTTP. Procesy aplikacji nie wysyłają danych siecią do Tempo. Klient testowy weryfikuje odczyt siedmiu odcinków, w tym korzenia. Profil nie eksportuje ciągłego ruchu, adresów URL, nagłówków autoryzacji ani zawartości żądań. Nie publikuj plików środowiskowych i logów z .local.
