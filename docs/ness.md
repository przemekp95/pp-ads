# PP Ads i PP Stream • integracja lokalna

## Start od pustej bazy

W katalogu pp-ads na przygotowanym Linuksie potrzebne są Node i npm z repozytorium, Playwright Chromium, JDK 17, Maven 3.9, Docker z lokalnym obrazem Oracle z compose.yaml, Bash, ss, curl, OpenSSL, bwrap, prlimit, FFmpeg z libvpx i libx264, ffprobe, font DejaVu Sans oraz narzędzia repozytorium z README. Wymagane wolne porty 1521, 4321, 4322 i 18093. Lokalny profil 4317 może działać równolegle. Używaj tylko syntetycznych mediów. Przy braku obrazu skrypt przerywa próbę.

```bash
npm ci
npm run media
./.codex/check quick
./.codex/verify
bash scripts/ness.sh --show
```

Przygotuj pokaz kilka minut wcześniej. Poczekaj na końcowy komunikat Open. Bez flagi --show próba automatycznie kończy procesy i usuwa tylko własny kontener z wolumenem testowym. W trybie pokazu zakończ Ctrl+C. Katalog .local/ness.* zawiera prywatne logi. Nie pokazuj plików środowiska, ruchu z podpisami ani nagłówków autoryzacji.

## Integracja

[Architektura usług](service-architecture.md) · [Uzgodnienie raportów](ness-report.md) · [Ograniczenia obciążenia](ness-load.md)

Stream udostępnia CSAI pod http://127.0.0.1:4322/#lab oraz HLS pod http://127.0.0.1:4322/#lab-hls. Skrypt porównuje panel, REST i Oracle po utracie odpowiedzi i restarcie Ads. Wynik końcowy dla czystej bazy to 12 obciążeń o łącznej wartości 0,24 zł oraz jedno zwolnienie bez opłaty.

## Nawigacja i uprawnienia

- Widz korzysta z 4322/#stream, #rolls lub #hls. Starszy #avod to osobny podgląd bez księgowania. W profilu łączonym 4317 pozostaje starszy odtwarzacz. Tryb Lab wymaga lokalnej próby Ness i nie jest dostępny w podach.
- PP Ads otwiera 4321/#ads z raportem starszego scenariusza. Kampanie na 4321/#campaigns wymagają odpowiedniej roli. Filtry obejmują bieżącą stronę. Recenzent może zobaczyć raport kampanii i podgląd spotu. Media na 4322/#media mają odrębne uprawnienia. Loguj się przed udostępnieniem ekranu. Nie kopiuj uprawnień między usługami.
- PP Ads Lab pokazuje stan Stream i Ads oraz dostępność metryk Huba. Podgląd VAST opisuje niezależny szablon demonstracyjny. HLS opisuje bieżącą playlistę. Wartość Oracle dotyczy kampanii z ostatniego potwierdzenia, a trace wskazuje identyfikator żądania. Nowy seans zeruje widok diagnostyczny. Tylko porównanie panelu, REST i tabel przez test daje niezależne uzgodnienie.
- Uruchom seans klawiaturą w obu trybach. Przejdź do PP Ads, odśwież, wróć przez Wstecz. Przed pokazem skrypt sprawdza te trasy w Chromium przy 1280 × 720 i 390 × 844. Bez aktywnej emisji dodatkowe testy kontrolowanych błędów UI to `node tests/report-ui.mjs`, `node tests/operator-ui.mjs` i `node tests/players-ui.mjs`. Przy uruchomionym --show można osobno uruchomić `node tests/lab-ui.mjs` (symulowane odpowiedzi).

## Dodatkowe dowody

Po zatrzymaniu pokazu uruchom `PP_MEASURE=1 bash scripts/ness.sh` lub po przygotowaniu PP TV `PP_MEASURE=1 PP_FAST=1 bash scripts/ness.sh`. Pomiar kosztu raportu dodaje 21 zwolnionych rezerwacji pre-roll dopiero po wszystkich kontrolach księgi. W profilu łączonym obserwuj kolejno uzgodnienie 11 emisji AVOD, 13 po dwóch widzach, 14 po powrocie Ads i na końcu wynik puli. Osobna próba księgi jest poza tymi liczbami. Monitoring kończy się przed próbą PP TV. Potrzebne lokalne obrazy z infra/observability/verify.sh. Prometheus i Grafana monitorują trzy lokalne usługi przez czas próby w osobnej sieci. Wiersze READY, DOWN i RECOVERED mają pokazać kolejno 0, 1 i 0 aktywnych alarmów. Program sprawdza również 100 niezależnych śladów HTTP. W trakcie --show można uruchomić `bash tests/load/d15/run.sh` po przygotowaniu JMeter według docs/load-d15.md.

## Granice pokazu

- Zgoda D0 Development obejmuje tylko lokalny pokaz. W K3s przećwiczono rollback różnych obrazów Ads, Stream i Huba. Patrz docs/kube-d15.md, także opis przerw w dostępie. Pozostaje odbiór integracji partnerów.
- SSAI ma jeden wariant H.264 bez audio i 12 sekund syntetycznego filmu. Segmenty żyją w pamięci jednego procesu. Po wygaśnięciu podpisu przy wznowieniu odtwarzacz przechodzi na materiał WebM bez dalszych reklam. Czas odtwarzania pomniejsza o odtworzone bloki reklamowe. Ochrona treści, ABR, DASH, DRM i obsługa urządzeń wymagają dalszych prac.
- Pokaz mierzy pierwszą klatkę i deduplikację. Podpisany kontekst nie stanowi niezależnego dowodu odtworzenia. Brakuje produkcyjnej autoryzacji raportu, pełnych zdarzeń, kliknięć, korekt i rozrachunku. Profil XML testowany osobno. Odbiór U5 pozostaje otwarty.
- Lokalne próby CI opisano w docs/ci-variants.md. Synteza CDK jest lokalna. Bez autoryzacji nie uruchamiać AWS, sprzedaży ani produkcji.


## Lab po angielsku

Wybierz EN w PP Ads Lab. Język nawigacji, przycisków, komunikatów i osi zdarzeń zmienia się także podczas seansu. PL przywraca polskie etykiety. Sam film i kreacje pozostają w języku materiału źródłowego. Rozwiń VAST XML pod odtwarzaczem. To osobny szablon demonstracyjny ze schowanymi identyfikatorami, adresami i potwierdzeniem. W SSAI po rozpoczęciu odtwarzania rozwiń Session manifest. Podgląd pochodzi z bieżącej sesji i zachowuje kolejność znaczników, czas trwania oraz przerwy. Zamiast adresów segmentów widoczne są ich kolejne numery. Oś podaje rodzaj zdarzenia również tekstem. Przekazanie materiału do odtwarzacza nie jest jeszcze potwierdzeniem pierwszej klatki.

## Rozszerzenie lokalne PP TV

Po instalacji zależności wykonaj `npm --prefix infra/fast ci --ignore-scripts` oraz `./.codex/verify`. Port 18921 musi być wolny. Uruchom `PP_FAST=1 bash scripts/ness.sh --show` i poczekaj na komunikat Open. Otwórz [PP TV](http://127.0.0.1:18921/) w dwóch kartach. Kliknij Oglądaj na żywo w obu i porównaj program, EPG oraz przerwę. W PP Stream wybierz MPEG-DASH, a następnie wróć do HLS. Nagranie 627dba3 dokumentuje wyłącznie bazowe wydanie.

## Diagnoza potwierdzeń HLS pod obciążeniem CI

Wiersz `HLS ACK` pokazuje numer próby, numer przerwy, status HTTP (0 oznacza brak odpowiedzi) i znacznik duplikatu. Nie zapisujemy podpisu, identyfikatora sesji ani treści żądania. Liczba prób transportowych może być większa od liczby wyświetleń.

Pierwsza próba HLS w skrypcie Ness celowo zastępuje odpowiedź po rzeczywistym zapisie pre-roll w Oracle błędem 503. Ponowienie musi zachować identyczną podpisaną operację i zwrócić potwierdzenie duplikatu. Po przywróceniu Ads drugie odtworzenie działa bez wstrzykiwania błędu. Tryb offline wymaga zera prób i sześciu segmentów. Dla każdej z trzech przerw wymagane są odrębna operacja, potwierdzony stan spent, uzgodnienie i wynik odtwarzacza. Druga odpowiedź sukcesu, brak przerwy, zmiana podpisu lub przekroczenie dwóch prób oznaczają błąd. Ostateczne kwoty sprawdzają osobno panel, klient REST i księga Oracle.

Przy próbie równoległej uruchom standardowe CI na oddzielnej VM i `PP_FAST=1 bash scripts/ness.sh` na hoście. Nie uruchamiaj drugiego Huba na porcie 18093. Sprawdź pokrycie czasowe testów i wynik obu przebiegów. Nie używaj pokazu z danymi użytkownika do prób błędów.
