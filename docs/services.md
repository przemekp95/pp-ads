# D15 · dwa lokalne procesy HTTP

Po przygotowaniu środowiska z README wykonaj `npm run db`, `npm run media`, `bash scripts/roles.sh` oraz `npm run build`. W dwóch terminalach z katalogu repozytorium uruchom poniższe polecenia. Kolejność startu usług jest dowolna. Zachowaj domyślne zmienne środowiskowe, bez eksportowania sekretów drugiego procesu.

| Polecenie | Adres | Zakres |
| --- | --- | --- |
| `npm run start:ads` | http://127.0.0.1:4321/api/health | PP_DEMO, migracje Ads, kampanie, decyzje, rezerwacje i raporty |
| `npm run start:stream` | http://127.0.0.1:4322/#avod | PP_STREAM, katalog, film, podpis przerwy, operacje na mediach i dotychczasowe webhooki |

Obie usługi korzystają ze wspólnej instancji Oracle Free i lokalnego klucza podpisu przerwy z `.local/issuer.env`. Każda sprawdza własny schemat przez `GET /api/health`. Stream nie potrzebuje hasła Ads ani działającego adserwera do startu. Usługi można oddzielnie zatrzymać przez Ctrl+C i ponownie uruchomić. Wspólny artefakt Node i panel pozostają etapem przejściowym. Pełny panel demonstracyjny ze starszymi ścieżkami reklamowymi uruchamia `npm start` na 4317. Tryb Stream obsługuje podgląd AVOD, bez lokalnych kontrolerów kampanii i raportów.

Stream przekazuje tylko POST na `/api/v1/decisions` i `/api/v1/decisions/media` do stałego adresu Ads. Wysyła JSON i własny Origin, pomija nagłówki sesji przeglądarki, odrzuca przekierowania i ogranicza każde wywołanie do 1400 ms. Limit odpowiedzi to 64 KiB JSON lub 10 MiB wideo, także bez Content-Length. Przekroczenie limitu albo błąd połączenia daje HTTP 503. Sprawdź odtwarzanie filmu po wyłączeniu procesu Ads oraz po jego powrocie. Testy `npm test` sprawdzają rozdział tras na losowych portach z kontrolowanym transportem do Ads. Odbiór E2E wymaga obu rzeczywistych procesów.

Tylko w izolowanej sieci lokalnego klastra profile `PP_SERVICE=ads` i `PP_SERVICE=stream` z `PP_PROFILE=local` oraz `PP_BIND_POD=1` nasłuchują na wszystkich interfejsach kontenera. Adres Ads w tym wariancie to `http://pp-ads:4321`. Sondy HTTP używają Host z adresem 127.0.0.1 i właściwym portem. Nie ustawiaj tej flagi na hoście. Nie wystawiaj portów publicznie.

## Pakiety lokalne

Po buildzie, przygotowaniu mediów i weryfikacji Huba wykonaj `bash tests/artifacts.sh`. Wypisany nowy katalog zawiera dwa osobne archiwa Node i jeden JAR. Dla każdej wersji usługę można pakować oddzielnie przez `bash scripts/package-service.sh ads KATALOG` z argumentem ads, stream albo hub. Pakowanie dotyczy zaufanego, zweryfikowanego wyniku lokalnego. Nie przekazuj archiwów poza projekt. Nie zawierają poświadczeń.

Rozpakuj archiwa Node do oddzielnych pustych katalogów. W każdym wykonaj `npm ci --omit=dev`. Przekaż zmienne procesu według odpowiedniego profilu i uruchom `./start.sh`. Kod serwera Node pozostaje wspólny. Archiwum Stream zawiera panel oraz film, Ads zawiera spot. Java startuje osobno przez `java -jar hub.jar`. Uruchomienia dema testują kod z dist i JAR, odrębne archiwa sprawdzamy strukturalnie. Kolejny odbiór obejmuje podmianę pakietów N/N−1 bez zatrzymania pozostałych usług.
