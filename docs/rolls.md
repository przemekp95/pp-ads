# CSAI i ciągłość HLS w Chromium

## Odtwarzanie

W lokalnym PP Stream na 4322 otwórz `#csai`. Harmonogram VMAP z `GET /api/v1/stream/vmap/hls` obejmuje początek, 6. sekundę i koniec 12-sekundowego fragmentu Orbity. Dla każdej przerwy odtwarzacz zatrzymuje film, pobiera podpis i decyzję, sprawdza VAST wobec wybranego spotu i pobiera HLS z podpisanej rezerwacji. Po spocie wznawia ten sam element filmu. Ekran końcowy pojawia się po ostatniej przerwie. Skok za środek pomija tę przerwę. Cofnięcie nie wywołuje go ponownie. Ponowne rozpoczęcie tworzy nową sesję. Limit jest oceniany przez Ads przy decyzji.

Zdarzenie pierwszej klatki pochodzi z requestVideoFrameCallback. Dopiero po odpowiedzi lub wyczerpaniu ponowień potwierdzenia odtwarzacz wysyła kolejne sygnały w kolejności ich obserwacji. Brak obsługi klatek, blokada autoplay, timeout i niezgodny VAST przed rozpoczęciem spotu oznaczają brak potwierdzenia. Odtwarzacz zwalnia znaną rezerwację. Nieodebrane decyzje wygasają po stronie Ads.

Tryb SSAI pod `#hls` sprawdza podpis osi czasu. Awaria przed wydaniem manifestu daje czysty HLS. Błąd po wydaniu lub wznowienie po wygaśnięciu przełącza na czas programu po odjęciu obejrzanych i pominiętych przedziałów reklamowych. Jeśli czysty HLS też zawiedzie, odtwarzacz próbuje awaryjnego WebM w granicach 12 s. Nowa ścieżka nie zamawia kolejnej reklamy.

Pełny 90-sekundowy WebM zachowano pod `#rolls`. Lokalny `#lab` umożliwia kontrolowaną utratę odpowiedzi. Test `node tests/rolls-unit.mjs` używa symulowanego HTTP, a `node tests/rolls.mjs` wymaga prawdziwych usług i trzech świeżych kampanii na odizolowanej bazie. Zmienia testowe saldo.

## Powtórzenie HLS

Wymagane są narzędzia z README, Chromium z Playwright, bwrap i obraz Oracle Free. Użyj dedykowanego katalogu roboczego z mediami syntetycznymi. Nie umieszczaj nagrań, tokenów ani surowych osi czasu w repozytorium.

```sh
npm ci
npm run media
node_modules/.bin/vite build apps/admin --outDir ../../.local/csai-web --emptyOutDir
node --import tsx tests/csai-browser.mjs
node --import tsx tests/csai-oracle.mjs 100
```

Pierwszy skrypt używa prawdziwego odtwarzacza, FFmpeg i Chromium oraz symulowanych odpowiedzi API do wymuszania awarii. Drugi uruchamia lokalne usługi Ads i Stream na losowych portach pętli zwrotnej. Zmienia adres transportu na port testowy i podstawia statyczny interfejs oraz nazwę filmu. Kampanie, decyzje, VAST, przygotowanie HLS, podpisy, potwierdzenia i księgowanie korzystają z implementacji aplikacji. Baza jednorazowa używa isolatedOracle i wspólnej rezerwacji RAM. Zgoda na automatyczny odtwarzacz jest ustawiana tylko w procesie testowym. Pozostaw tę opcję wyłączoną poza próbą. Odtwarzanie 8× na czterech stronach skraca próbę. Każda strona wykonuje kolejne seanse z nowymi identyfikatorami. Jeden przebieg strony jest nagrywany, a oś HTTP obejmuje wszystkie seanse.

## Wynik lokalny z 27 grudnia 2026

Na bazie 33dc172 z poprawkami A2, Chromium 161.0.8219.4 i Oracle Free 23 zarejestrowano 100 różnych sesji CSAI. Dla pre, mid i post uzyskano po 100 odtworzeń i łącznie 300 różnych wystąpień. Wszystkie 3000 zarejestrowanych żądań POST zwróciło 201. Pierwsze klatki przypadły na 21 ms spotu. W Oracle było 300 unikalnych obciążeń po 20 000 mikro-PLN i łącznie 6 000 000 mikro-PLN. Dla każdego z sześciu zdarzeń first-frame, start, q1, q2, q3 i complete Oracle zaakceptował po 300 wpisów. SHA-256 prywatnej osi czasu wynosi `6ed8422a74787d60f56f6bb57fd8b18d093549e42da7294e11a6aba09fa161e2`. Po tej próbie wspólny skrypt rozszerzono o wybór trybu SSAI i kontrolę trybu w potwierdzeniach.

| Próba z symulowanym HTTP | Potwierdzone pozycje |
|---|---|
| CSAI bez błędu, pauza z wznowieniem lub cofnięcie | pre, mid, post po jednym razie |
| CSAI zerwanie połączenia przy decyzji mid lub skok za mid | pre, post |
| CSAI brak obsługi klatek, blokada autoplay, brak spotu lub wadliwy VAST we wszystkich przerwach | brak |
| CSAI timeout VAST w pre | mid, post |
| CSAI lub SSAI zamknięcie przed mid | pre |
| SSAI brak manifestu | brak, czysty HLS |
| SSAI błąd multimediów po pre | pre, powrót z 12,155 s strumienia do 2,176 s filmu |
| SSAI skok przez mid | pre, post |
| SSAI cofnięcie | pre, mid, post po jednym razie |

Macierz potwierdza zachowanie klienta. Nie mierzy salda Oracle przy każdej wstrzykniętej usterce. W dodatkowej próbie dwie karty tego samego kontekstu Chromium wysłały potwierdzenia pre-roll z różnymi identyfikatorami sesji CSAI. Potrzebne są próby rzeczywistej utraty łączności urządzenia oraz odbiór fizycznych urządzeń. Brak zgody na sprzedaż i wdrożenie.
