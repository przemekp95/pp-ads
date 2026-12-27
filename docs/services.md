# D15 · dwa lokalne procesy HTTP

Po przygotowaniu środowiska z README wykonaj `npm run db`, `npm run media`, `bash scripts/roles.sh` oraz `npm run build`. W dwóch terminalach z katalogu repozytorium uruchom poniższe polecenia. Kolejność startu usług jest dowolna. Zachowaj domyślne zmienne środowiskowe, bez eksportowania sekretów drugiego procesu.

| Polecenie | Adres | Zakres |
| --- | --- | --- |
| `npm run start:ads` | http://127.0.0.1:4321/api/health | PP_DEMO, migracje Ads, kampanie, decyzje, rezerwacje i raporty |
| `npm run start:stream` | http://127.0.0.1:4322/#avod | PP_STREAM, katalog, film, podpis przerwy, operacje na mediach i dotychczasowe webhooki |

Obie usługi korzystają ze wspólnej instancji Oracle Free i lokalnego klucza podpisu przerwy z `.local/issuer.env`. Każda sprawdza własny schemat przez `GET /api/health`. Stream nie potrzebuje hasła Ads ani działającego adserwera do startu. Usługi można oddzielnie zatrzymać przez Ctrl+C i ponownie uruchomić. Archiwa mają wspólny kod serwera, osobne skrypty startowe i różne zasoby. Pełny panel demonstracyjny ze starszymi ścieżkami reklamowymi uruchamia `npm start` na 4317. Tryb Stream obsługuje podgląd AVOD, bez lokalnych kontrolerów kampanii i raportów.

Stream przekazuje do stałego adresu Ads żądania POST na `/api/v1/decisions` i podścieżki `media`, `confirm`, `complete`, `release` oraz `report`. Wysyła JSON i własny Origin, pomija nagłówki sesji przeglądarki, odrzuca przekierowania i ogranicza każde wywołanie do 1400 ms. Limit odpowiedzi to 64 KiB JSON lub 10 MiB wideo, także bez Content-Length. Przekroczenie limitu albo błąd połączenia daje HTTP 503. Sprawdź odtwarzanie filmu po wyłączeniu procesu Ads oraz po jego powrocie. Testy `npm test` sprawdzają rozdział tras na losowych portach z kontrolowanym transportem do Ads. Odbiór E2E wymaga obu rzeczywistych procesów.

Tylko w izolowanej sieci lokalnego klastra profile `PP_SERVICE=ads` i `PP_SERVICE=stream` z `PP_PROFILE=local` oraz `PP_BIND_POD=1` nasłuchują na wszystkich interfejsach kontenera. Adres Ads w tym wariancie to `http://pp-ads:4321`. Sondy HTTP używają Host z adresem 127.0.0.1 i właściwym portem. Nie ustawiaj tej flagi na hoście. Nie wystawiaj portów publicznie.

## Pakiety lokalne

Po buildzie, przygotowaniu mediów i weryfikacji Huba wykonaj `bash tests/artifacts.sh`. Wypisany nowy katalog zawiera dwa osobne archiwa Node i jeden JAR. Dla każdej wersji usługę można pakować oddzielnie przez `bash scripts/package-service.sh ads KATALOG` z argumentem ads, stream albo hub. Pakowanie dotyczy zaufanego, zweryfikowanego wyniku lokalnego. Nie przekazuj archiwów poza projekt. Nie zawierają poświadczeń.

Rozpakuj archiwa Node do oddzielnych pustych katalogów. W każdym wykonaj `npm ci --omit=dev`. Przekaż zmienne procesu według odpowiedniego profilu i uruchom `./start.sh`. Kod serwera Node pozostaje wspólny. Archiwum Stream zawiera panel oraz film, Ads zawiera spot. Java startuje osobno przez `java -jar hub.jar`.

## Próba wymiany archiwów #84

Użyj pełnej historii Git, wersji Node i npm z README, lokalnego obrazu z Compose, FFmpeg, Linux z `ss` i wolnych portów 1521, 4321 i 4322. Po `npm ci` wykonaj `bash scripts/service-artifacts.sh`. Podaj katalog wypisany po `Evidence` jako argument `bash scripts/acceptance-services.sh KATALOG`. Używaj tylko własnych zaufanych pakietów. Pliki `revisions`, `SHA256SUMS`, archiwa i wyniki `run.*` zostają w prywatnym katalogu. Zaliczenie wymaga kodu wyjścia 0 i podsumowania ośmiu rozliczeń. Bramka repozytorium sprawdza składnię. Pełną próbę uruchamiaj osobno.

Skrypt buduje N z zatwierdzonego HEAD. N−1 oznacza poprzednią wybraną implementację danej usługi w historii main. Dla Ads to `ab4ee94` sprzed #119, dla Stream `7201409` sprzed #113. Obie wersje korzystają z tych samych syntetycznych mediów. Test porównuje skompilowany kod usługi, rozpakowuje archiwa poza repozytorium i instaluje zależności wykonawcze osobno. Jednorazowy Oracle korzysta z RAM. Ads dostaje hasło PP_DEMO i role kampanii, Stream tylko hasło PP_STREAM. Oba procesy dostają wspólny klucz wystawcy. Żadne hasło nie trafia do archiwum.

Przy każdej zmianie zatrzymaj wyłącznie wymienianą usługę. Sprawdź `/api/health` drugiej podczas przerwy. W pustym katalogu rozpakuj zweryfikowane archiwum wybranej wersji, wykonaj `npm ci --omit=dev --ignore-scripts` i uruchom `./start.sh` z dotychczasową konfiguracją tej usługi. Przy powrocie użyj jej archiwum `previous`. Pozostaw bazę i klucz bez zmian. Sprawdź obie sondy, PID drugiego procesu i ponów tę samą podpisaną decyzję oraz potwierdzenie. Przy rozbieżności wstrzymaj kolejne zmiany i uzgodnij rezerwacje z księgą. Nie powtarzaj rozliczenia z nowym identyfikatorem.

**Wynik lokalny z 27 grudnia 2026.** N = `5189392`, Node 24.22.3, npm 11.19.1, Oracle Free 23. Obie wersje obu usług uruchomiły się samodzielnie i odrzuciły obce trasy API oraz mediów kodem 404. Dwa odczyty właścicieli powiodły się, oba odczyty krzyżowe zwróciły ORA-00942. Zaliczone pary Ads/Stream to N−1/N−1, N/N−1, N/N i N−1/N. Po czterech restartach w tej samej wersji, dwóch aktualizacjach i dwóch powrotach PID drugiej usługi nie zmienił się, a jej sonda odpowiedziała w trakcie każdej przerwy i po niej. Osiem podpisanych decyzji z pobraniem spotu i osiem ponowień po zmianie procesu dały osiem pojedynczych rozliczeń, łącznie 160 000 mikro-PLN w symulacji. Próba dotyczy HTTP i Oracle na jednej maszynie. Nie mierzy ciągłej dostępności, wyświetlenia klatki w przeglądarce ani wdrożenia klastra lub Huba.

## Odtwarzanie po awarii Ads #86

Przygotuj pakiety jak w #84. Po instalacji Chromium poleceniem `npx playwright install chromium` uruchom `bash scripts/acceptance-services.sh --continuity KATALOG` na wolnych portach. Ten tryb używa pary `current`, odrębnych procesów i pustej, jednorazowej bazy Oracle w RAM. Zapisuje wynik w prywatnym pliku `run.*`. Wymagaj kodu wyjścia 0, siedmiu prób bez obciążeń oraz jednego rozliczenia po ponowieniach. Zwykła bramka sprawdza składnię tego scenariusza.

W każdej próbie Chromium otwiera nową sesję CSAI na `/#rolls`. Najpierw Ads zwraca brak reklamy. Po aktywacji kampanii test zatrzymuje Ads i sprawdza niedostępność. Następnie serwer testowy na wolnym porcie Ads zwraca HTTP 502, niepełną decyzję lub uszkodzony JSON, zrywa połączenie albo milczy do upływu limitu klienta. Stream obsługuje rzeczywiste żądania HTTP. Test sprawdza brak żądań mediów reklamowych i rozliczenia, wzrost liczby prezentowanych klatek filmu o co najmniej cztery i czasu filmu o ponad 0,4 s oraz zerowe obciążenia w Oracle.

Po wyłączeniu serwera testowego uruchom ponownie ten sam pakiet Ads z tym samym kluczem i bazą. Pozostaw Stream uruchomiony. Test sprawdza sondę i PID Stream, decyzję dla aktywnej kampanii oraz odtwarzanie spotu i filmu. Po potwierdzeniu zapisu przez osobne połączenie Oracle Playwright odcina pierwszą odpowiedź na potwierdzenie. Odtwarzacz ponawia tę samą operację. Test ponawia ją jeszcze raz po kolejnym restarcie Ads. Oba ponowienia muszą zwrócić duplikat. Przy rozbieżności wstrzymaj kolejne próby i porównaj rezerwację oraz rozliczenie po tym samym identyfikatorze. Procedura powrotu do wcześniejszego pakietu jest opisana w #84 powyżej.

**Wynik lokalny z 27 grudnia 2026.** Pakiety `7027990d`, Node 24.22.3, npm 11.19.1, Chromium 161.0.8219.4 i Oracle Free 23. W każdej z siedmiu prób bez emisji przybyło 10 klatek filmu w czasie medialnym 0,416–0,417 s. Oracle wykazał zero obciążeń. PID Stream pozostał ten sam przez oba restarty Ads. Decyzja po powrocie wskazała kampanię testową. Odtworzył się spot, potem film. Utrata odpowiedzi i dwa ponowienia dały jedno rozliczenie na 20 000 mikro-PLN w symulacji. Próba dotyczy początku seansu w lokalnym Chromium i syntetycznych mediów. Nie obejmuje innych przeglądarek, klastra, długotrwałej dostępności ani rzeczywistych płatności.
