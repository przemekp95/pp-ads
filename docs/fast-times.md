# Czas przełączenia widoczny w podglądzie PP TV (#40)

Po zainstalowaniu zależności projektu, Chromium dla Playwright i FFmpeg uruchom w katalogu repozytorium

```sh
node --test infra/fast/fast-times.test.mjs
node infra/fast/fast-times.mjs
```

Próba trwa około 70 sekund. Wykorzystuje istniejące kodowanie FFmpeg, automat realizacji oraz stronę `/broadcast` z jej ustawieniami hls.js. Izolowany serwer na losowym porcie pętli lokalnej udostępnia tej stronie stan emisji i multimedia toru `r1a`. Playout produkuje równolegle cztery tory i 33 dwusekundowe segmenty na każdy. Przeglądarka obserwuje jeden z nich w czasie rzeczywistym.

W trzech cyklach skrypt usuwa sygnał A, następnie B, potem oba. Osobno po kontroli wejść usuwa źródło B wybrane dla kodera `r1a`, powodując błąd renderowania FFmpeg. Po każdej z dwóch awarii wymagających planszy skrypt sprawdza, czy automat nadal ją emituje po odzyskaniu sygnałów. Wywołuje wtedy komendę operatora powrotu do A. Czas decyzji człowieka i obsługę panelu pominięto. Osobną próbę interfejsu opisuje [procedura realizacji](control.md).

## Pomiar

Początkiem jest czas tuż przed usunięciem sygnału lub potwierdzeniem powrotu. Chromium odczytuje kolor piksela (40, 40) poza ruchomą etykietą z każdej klatki zgłoszonej przez `requestVideoFrameCallback`. Czerwień odpowiada A, żółć B, a szarość planszy. Jako koniec przyjmuje późniejszą z chwil wywołania funkcji i przewidywanej prezentacji pierwszej zaobserwowanej klatki nowego koloru. Zegary procesów na tym samym hoście porównuje przez `performance.timeOrigin` oraz `Date.now()`. Wynik zaokrągla w górę do milisekundy.

Kontrola wymaga zgodności kolejności, liczby i położenia zmian na osi mediów z dokładnością poniżej pół sekundy. Każda zmiana musi nastąpić po publikacji właściwego segmentu. Limit wynosi 10 s dla przełączenia źródła i 15 s dla planszy. Dla automatycznie wydanego potwierdzenia powrotu przyjęto ten sam limit 10 s co dla źródła.

Prywatny katalog `.local/fast-times-*` zawiera surowe próbki i czasy w `frames.json`, zweryfikowane przejścia w `timings.json`, dziennik `operator.jsonl`, plan, manifesty i segmenty. Próba obejmuje bufor przeglądarki. Nie mierzy fizycznego ekranu, audio u widza, CDN, niezależnych regionów ani 72 godzin ciągłej emisji. Awarie wywołano na granicach segmentów.

## Wynik lokalny z 28 grudnia 2026 r.

Baza `f3b8123` z nowym testem, Node 24.22.3, FFmpeg 8.0.1, Chromium 161.0.8219.4 i hls.js 1.7.5. Pierwszą awarię wywołano o 08:49:25 UTC. Dowód lokalny zapisano w `.local/fast-times-ilisXJ`.

| Zdarzenie                   | Czasy do obrazu w Chromium (ms)    | Maksimum do publikacji (ms) | Limit do obrazu (ms) |
| --------------------------- | ---------------------------------- | --------------------------: | -------------------: |
| Utrata A, przełączenie na B | 2545, 2567, 2600                   |                         221 |                10000 |
| Utrata B, przełączenie na A | 2546, 2569, 2604                   |                         269 |                10000 |
| Utrata obu wejść, plansza   | 2544, 2582, 2595                   |                          79 |                15000 |
| Błąd kodowania, plansza     | 2385, 2458, 2471                   |                         149 |                15000 |
| Potwierdzenie powrotu do A  | 2420, 2408, 2459, 2466, 2501, 2476 |                          84 |                10000 |

Zarejestrowano 1584 klatki w 33 segmentach. Wszystkie 18 przejść zmieściło się w limitach. Czas medialny zmiany koloru odchylał się od nominalnych granic dwusekundowych o maksymalnie 85,334 ms. Dzielenie klatek wyłącznie na sztywne przedziały czasu przypisywałoby końcówki poprzedniego obrazu do następnego segmentu. Dodatkowe sprawdzenie przeprowadzono według numeru klatki przy 24 kl./s. W każdym z 18 segmentów ze zmianą wszystkie 48 próbek miało oczekiwany kolor, a czas pierwszej zgadzał się z raportem.
