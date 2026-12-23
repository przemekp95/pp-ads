# Lokalna korelacja HTTP

Czy rośnie liczba błędów? Czy odczyt metryk działa dla wszystkich trzech usług? Czy dwa wywołania należą do jednego żądania?

Stream przekazuje do Ads i Hub nagłówek `traceparent` wersji 00 z flagą 00 lub 01. Każdy etap generuje własny identyfikator odcinka. Brak lub błąd formatu rozpoczyna nowy ślad. Pole odpowiedzi `X-Request-Id` to 32 cyfry szesnastkowe identyfikatora śladu. Porównuj je podczas testów HTTP. To niezaufany znacznik diagnostyczny, bez roli w autoryzacji lub deduplikacji. Brak eksportera i magazynu śladów.

## Widok dla dyżurnego

1. Uruchom oddzielne lokalne procesy Ads, Stream i Hub. Dla każdego sprawdź `curl --fail http://127.0.0.1:PORT/metrics` z portem 4321, 4322 lub 18093. Node odrzuca ten odczyt w profilu poda. Hub wymaga połączenia z obu stron przez IPv4 loopback. Nie wystawiaj ścieżki przez proxy.
2. Jeśli masz lokalny Prometheus, użyj `prometheus --config.file=infra/observability/prometheus.yml --web.listen-address=127.0.0.1:9090`. Konfiguracja wymaga wspólnej przestrzeni sieciowej hosta. Nie używa publicznych adresów docelowych.
3. Dla lokalnej Grafany nasłuchującej tylko na pętli zwrotnej użyj `infra/observability/datasource.yml` jako konfiguracji źródła w `provisioning/datasources`. Zaimportuj `infra/observability/dashboard.json`. Widok obejmuje tempo odpowiedzi i wynik pobrania metryk.
4. Przy wartości `up=0` sprawdź proces oraz dostępność portu. Przy wzroście 5xx odtwórz problem na syntetycznej paczce lub żądaniu decyzji, porównaj nagłówki i statusy. Sukces pobrania licznika nie potwierdza emisji ani rozliczenia.

Liczniki w pamięci procesu zerują się po restarcie. Obejmują klasy odpowiedzi 1xx–5xx bez ścieżek, identyfikatorów lub treści. Nie obejmują samego odczytu metryk. Node liczy zakończone odpowiedzi po wejściu do middleware. To pierwszy wycinek diagnostyki bez pomiarów percentyli i alarmów SLO.

## Powtarzalny test Prometheusa i Grafany

Z katalogu repozytorium uruchom `bash infra/observability/verify.sh` dla próbki syntetycznej albo `bash infra/observability/verify.sh 4322` dla działającego Stream. Pełny zestaw wymaga trzech uruchomionych usług i polecenia `bash infra/observability/verify.sh 4321 4322 18093`.

Skrypt korzysta z lokalnego gniazda Docker i obecnych obrazów prom/prometheus:v3.5.0, grafana/grafana:12.1.0 oraz python:3.11-slim. Nie pobiera obrazów. Dla wskazanych portów pobiera jedną próbkę z pętli zwrotnej i odtwarza tylko pięć liczników każdej usługi. Kontenery współdzielą izolowaną przestrzeń sieciową bez wyjścia na zewnątrz i opublikowanych portów. Anonimowy podgląd Grafany jest aktywny jedynie w tej przestrzeni. Dane i konfiguracja tymczasowa są usuwane po zakończeniu.

Test wczytuje pulpit przez API Grafany, wykonuje zapytania obu paneli przez serwer proxy źródła danych i porównuje wartości w Prometheusie z próbką. Oczekuj pięciu zgodnych liczników na usługę. Wartość up dotyczy lokalnego odtwarzania próbki. Liczniki są stałe podczas próby, więc tempo może wynosić zero. Test nie mierzy ruchu ciągłego ani nie ocenia wyglądu paneli.
