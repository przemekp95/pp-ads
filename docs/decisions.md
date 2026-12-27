# A1 • decyzje i rezerwacje lokalne

[Odtwarzacz](http://127.0.0.1:4317/#avod) korzysta z kampanii v1. W panelu ustaw PP Stream, orbita, science, pre-roll i aktywne okno UTC. Prześlij spot demo, zatwierdź drugą rolą i uruchom. Brak dopasowania prowadzi bezpośrednio do filmu. Kampanie o innej pisowni pól nie pasują. Stary pokaz CSAI z rozliczeniem jednej kampanii pozostaje na #stream. Tryb #avod rezerwuje wewnętrzny budżet do końca ważności kontekstu. Brak księgowania emisji w tej ścieżce.

## Granice zaufania

1. POST /api/v1/stream/break przyjmuje wyłącznie JSON z polem vp9 typu boolean. Wydawca serwerowy wiąże jednorazową sesję seansu i wystąpienie przerwy (dwa UUID), wydawcę, treść, kategorię, placement, 10 s, listę kodeków, zakres sesyjny, prawa do syntetycznej Orbity i ważność 60 s. Klucz HMAC-SHA-256 powstaje w .local/issuer.env. Nie przekazuj go do klienta. Każdy nowy seans oznacza nowy kontekst. To profil lokalny bez uwierzytelniania abonenta.
2. POST /api/v1/decisions przyjmuje cały wynik pierwszego żądania (context i signature). Sprawdza podpis przed odczytem. Odpowiedź zawiera fill oraz przy wyborze campaign, spot i version. Próba ponowienia używa tej samej koperty, bez ponownego tworzenia sesji. Oracle przechowuje identyfikator wystąpienia, podpis, wybór i przyczynę. Wynik jest stały w okresie ważności kontekstu. Wygaśnięcie daje 403 również przy powtórzeniu. Powtórzenie nie przedłuża dostępu.
3. POST /api/v1/decisions/media przyjmuje tę samą kopertę. Czyta BLOB wyłącznie dla zapisanego wyboru. Przy braku wyboru zwraca 404. Klient nie podaje identyfikatora pliku. Odpowiedzi v1 mają no-store. Limit lokalnego odtwarzacza dla całej ścieżki decyzji i pobrania wynosi 3 s. Osobny limit 3 s chroni przed zastojem odtwarzania.

## Macierz i dowody

| Próba | Oczekiwany wynik | Test |
|---|---|---|
| Obca domena wydawcy, podmienione pola, zły podpis, wygaśnięcie | odmowa 403 przed użyciem wyniku | signature.test.ts, decision-http.mjs |
| Dwanaście równoległych POST tego samego wystąpienia | jeden rekord, identyczne odpowiedzi | decision-http.mjs |
| Zmieniony i ponownie poprawnie podpisany placement pod tym samym UUID | 409 | decision-http.mjs |
| Brak praw, za krótka przerwa, brak VP9 lub uprawnionej sesji | brak reklamy, powód wyłącznie w bazie | rank.test.ts, decision-http.mjs |
| Szkic, pauza, brak spotu, czas poza [start,end), obcy kontekst | pominięcie | rank.test.ts |
| Różne priorytety, niedobory i remisy | malejący priorytet, malejący niedobór w mikro-PLN, stabilny skrót wystąpienia i kampanii | rank.test.ts |
| Pauza po decyzji | powtórzenie zachowuje wynik, nowy seans pomija kampanię | decision-http.mjs |
| Odtwarzanie | właściwy BLOB i przejście do filmu | decision-http.mjs, avod.mjs |

## Transakcja i ograniczenia

Pierwszy odczyt sprawdza wystąpienie. Oracle ogranicza aktywne wersje do zgodnego wydawcy, treści, kategorii i miejsca emisji. Kursor zwraca po 256 wierszy z saldami, kontaktami i parametrami tempa, bez BLOB. Przy braku dopasowań po filtrze kontekstowym powód to no_eligible_campaign. Liczba kampanii nie wywołuje capacity. Wiersz kampanii chroni równocześnie saldo i limit kontaktów. To również blokada używana przy pauzie i edycji. Po uzyskaniu blokady serwer ponownie ocenia całą pulę. Zmiana lidera oznacza cofnięcie do punktu zapisu przed blokadą. Maksymalnie trzy próby, potem brak reklamy (contention). Timeout lub błąd bazy kieruje odtwarzacz do treści. Po utracie odpowiedzi ponów tylko tę samą ważną kopertę. Unikalny klucz wystąpienia chroni wspólny zapis decyzji, AD_HOLD i AD_OUTBOX. Awaria zapisu outbox wycofuje całość.

Kwota jednej emisji to 10 razy CPM w groszach, w mikro-PLN. Cena i wersja są ustalane przy rezerwacji. Funkcja periodGrosz zaokrągla sumę okresu do grosza, połówki w górę jako założenie testowe. Saldo obejmuje wydane środki i niewygasłe rezerwacje. Dzień wynika z chwili decyzji w Europe/Warsaw. Cap sesji liczy poprzednie 24 h, bez kontaktów dokładnie na granicy. Seans lokalny nie dostarcza stabilnego identyfikatora między sesjami. Nie ma targetowania między urządzeniami. Wygaśnięcie wyłącza rezerwację z sum, bez fizycznego kasowania. Retencja, konsument outbox, potwierdzenie pierwszej klatki i księgowanie produkcyjne pozostają poza tym zakresem. [Krzywa po pauzie](pacing.md).

## Powtórzenie odbioru

Uruchom npm run decision:test po starcie syntetycznego demo na wydzielonej bazie bez konkurencyjnych kampanii. npm uruchamia najpierw tests/reservations.mjs, potem test HTTP. Dodaj -- --browser, aby sprawdzić film w Chromium. Testy pozostawiają historię kampanii. Zmiany schematu są addytywne. Przy cofaniu najpierw wstrzymaj kampanie, zachowaj tabele, wolumen i klucze. Nie uruchamiaj kampanii ze starszego buildu ignorującego limity.

Na Linuksie po instalacji zależności i Chromium Playwright uruchom `bash scripts/acceptance-u3.sh`. Wymaga Dockera z lokalnym obrazem Oracle z Compose, ffmpeg, ss, curl, OpenSSL i wolnych portów 1521 i 4318. Skrypt buduje aplikację, uruchamia jednorazową bazę w RAM i zapisuje prywatny protokół w `.local/u3-run.*/evidence.txt`. Do odbioru używaj czystej rewizji. Odtwarzacz `#rolls` potwierdza emisję. Próby kontrolne zwalniają rezerwacje. Dla kategorii i miejsca filtr SQL zwraca wspólne `no_eligible_campaign`. Przyczynę rozróżnia zmiana jednego pola względem udanej próby. Sprawdź nagranie i historię przed odbiorem.

Przy ręcznym uruchomieniu #14 użyj osobnego Oracle Free na 127.0.0.1:1521/FREEPDB1 ze schematami PP_DEMO i PP_STREAM, katalogiem Orbita i wygenerowanymi lokalnie danymi dostępowymi. W środowisku testowym ustaw PP_DB_CONNECT na ten adres oraz DB_PASS, STREAM_PASS, ISSUER_KEY, AUTHOR_TOKEN i REVIEWER_TOKEN z prywatnych plików. Ustaw PP_PROFILE=local i PP_PROOF=1. Po npm run media i npm run build uruchom node dist/apps/api/main.js (loopback 4318). W drugiej sesji z tą samą konfiguracją wykonaj node tests/acceptance-u3.mjs. Test wymaga Chromium i syntetycznego spotu. Nagranie w .local/u3 obejmuje wyłącznie odtwarzacz. Przypadki negatywne używają na serwerze testowym podpisanych wariantów kontekstu, rzeczywistego API i kontroli w Oracle. Dwie role w automatyzacji wymagają jeszcze potwierdzenia przez dwóch użytkowników.

## Wybór z wielu partii

Oracle sprawdza aktualną wersję, status, kontekst oraz okno UTC w indeksie HOUSE_TARGET_RANK. Okno porównujemy z zegarem bazy w milisekundach od epoki UTC. Indeks porządkuje pasujące kampanie według priorytetu i budżetu. Oracle liczy SHA-256 z wystąpienia i identyfikatora kampanii tylko w grupie o najwyższym priorytecie i najwyższym budżecie w tym priorytecie. Przy pełnym remisie musi obliczyć skrót dla wszystkich remisujących kandydatów. Zachowuje do dziewięciu wyników, z których pierwszych osiem przechodzi do sprawdzenia sald. Dziewiąty sygnalizuje nadmiar. Licznik pp_campaign_top_tier_max_rows mierzy największą zaobserwowaną liczebność tej grupy do dziewięciu włącznie (9 oznacza co najmniej 9). pp_campaign_scan_max_rows mierzy wiersze przekazane do aplikacji.

Budżet ogranicza z góry różnicę między planem a wydatkami. Jeżeli grupa przekracza osiem kampanii, zwycięzca próbki musi mieć tryb fast i zerowe wykorzystanie, żeby wykluczyć pozostałe kampanie z takim samym budżetem. Dodatkowo Oracle sprawdza następny niższy budżet w tym samym priorytecie. Jeżeli istnieje, zwycięzca musi mieć tryb fast i różnicę ściśle większą od tego budżetu. W razie niepewności lub braku zwycięzcy ponawiamy pełny wybór, także dla niższych priorytetów. Osiem to rozmiar próby, bez limitu kampanii. Pełny odczyt nadal może przekroczyć 150 ms, np. przy wielu kampaniach z pacingiem even.

Dla jednego kontekstu i chwili Oracle serwer przechowuje tylko bieżącą partię i dotychczasowego zwycięzcę. Porównuje priorytet, różnicę między planem a wydatkami, następnie dotychczasowy skrót identyfikatora wystąpienia i kampanii. Kolejność partii nie zmienia zwycięzcy. Ranking w aplikacji ma koszt O(n) i pamięć O(256). Nie jest to oszacowanie pracy optymalizatora Oracle ani kosztu transferu danych.

Po blokadzie zawsze następuje nowy odczyt. Wyłącznie dla całej puli krótszej niż jedna partia, w trybie fast i wewnątrz wszystkich okien emisji, można ponownie wykorzystać wynik. Muszą zgadzać się wszystkie pola każdego wiersza, w tym dostępna liczebność grupy, w tej samej kolejności, a kontekst musi pozostać ważny. Ta pamięć istnieje tylko podczas jednego wyboru. Dla większych pul i pacingu even ponawiany jest ranking.

Do odtworzenia na niezależnym Oracle Free uruchom `npm run build`, potem `node tests/campaign-scale.mjs`. Dane syntetyczne. Sprawdź również `node tests/reservations.mjs --isolated` dla konkurencji o budżet. Nie kieruj testów na bazę wydawcy.

### Monitoring

W lokalnym profilu pomiarowym Prometheus zbiera pp_campaign_scans_total, pp_campaign_scans_over_500_total, pp_campaign_scan_max_rows, pp_campaign_rechecks_reused_total i pp_campaign_choices_over_150ms_total. Ostatni licznik obejmuje cały wybór z blokadą i rewalidacją, bez zapisu rezerwacji i transportu HTTP. Alarm PPCampaignScanSlow wskazuje wzrost licznika w ciągu minuty. Sprawdź liczbę dopasowań, plan zapytania i czas oczekiwania na blokadę. Samo przekroczenie 500 nie jest błędem.

### Pomiar historyczny przed optymalizacją w #62

Trzy wywołania choose dla każdego rozmiaru. Jednostką jest ms. Pomiar obejmuje drugi odczyt pod blokadą. W tej serii równolegle działały inne kontrole lokalne. Pierwsze wywołanie uwzględnia rozgrzanie zapytania. Nie wyznaczamy percentyli z trzech próbek.

| Aktywne i dopasowane | Próba 1 | Próba 2 | Próba 3 | SQL execute | Pobrania kursora |
|---:|---:|---:|---:|---:|---:|
| 500 | 128,63 | 27,42 | 21,51 | 4 | 4 |
| 501 | 22,33 | 21,38 | 27,60 | 4 | 4 |
| 502 | 31,47 | 21,46 | 20,33 | 4 | 4 |
| 1 000 | 33,01 | 31,63 | 32,12 | 4 | 8 |
| 10 000 | 297,33 | 301,01 | 307,72 | 4 | 80 |

Wygrała wskazana kampania o najwyższym priorytecie. Sprawdzono także remis między pierwszym i ostatnim identyfikatorem, pojedyncze dopasowanie kategorii wśród 10 000 kampanii oraz dwie równoczesne próby zajęcia ostatnich 20 010 mikro-PLN. Powstała jedna rezerwacja. Kolejność wierszy SQL nie jest gwarantowana. Osobny deterministyczny test kursora wymusza zwycięstwo w drugiej partii i zmianę lidera pod blokadą.

Plan szacowany na syntetycznej bazie bez historii emisji pokazał RANGE SCAN dla HOUSE_HEAD_VERSION i AD_HOLD_CONTACTS oraz pełny skan indeksu AD_HOLD_BALANCE. Zweryfikować ponownie przy licznych rezerwacjach. Przy 10 000 pełnych dopasowań czas samego wyboru przekracza 150 ms. Nie jest to dowód osiągnięcia SLO ani pomiar przepustowości HTTP. Przed etapem R zmierzyć koszt pobierania JSON i zawężania puli na profilu wydawcy.

### Powtórzenie po dodaniu HOUSE_TARGET_RANK

Na osobnej instancji Oracle Free, na bazie 9871a13 ze zmianami #62,
dla 10 000 kampanii z pojedynczym liderem zmierzono 2,71 / 3,03 / 1,96 ms.
Każdy wybór wykonał cztery wywołania execute i dwa pobrania kursora.
Lider oczekujący na rozpoczęcie okna dał 4,83 ms. Pełny remis dał
42,24 ms, a wybór po zajęciu budżetu lidera 104,73 ms. Test sprawdził
drugie miejsce niezależnym skrótem dla wszystkich pozostałych kandydatów.
Próba z rezerwacją mierzy sam wybór, bez przygotowania stanu i obliczenia
wzorca. Maksimum grupy wynosiło 10 000, maksimum odebranych wierszy 8.
Licznik wyborów powyżej 150 ms wyniósł zero. Są to krótkie pomiary
syntetyczne bez równoległego ruchu 320 cykli/s.

### Integracja z kolumnami Oracle

W lokalnym porównaniu z 87f7cec mediana trzech wyborów pojedynczego
lidera dla 500, 1000 i 10 000 kampanii spadła odpowiednio z 17,81 do
5,61 ms, z 24,85 do 2,78 ms i ze 149,87 do 8,82 ms. Przy 10 000 kampanii
liczba pobrań kursora zmalała z 80 do 2 przy czterech wywołaniach execute.
Pełny remis zajął 60,30 ms, a wybór po zajęciu budżetu lidera 97,84 ms.
To pojedyncze próby syntetyczne. CI sprawdza poprawność oraz liczbę
wywołań i pobrań, bez progu czasu zależnego od maszyny.

Indeks HOUSE_TARGET_RANK używa kolumn wersji kampanii. Po usunięciu
payload Oracle usuwa powiązany indeks funkcyjny, dlatego migracja
odświeża listę obiektów przed odtworzeniem indeksu w tym samym przebiegu.

## Milion decyzji w Oracle dla #12

Po `npm ci` i `npm run build` uruchom `node tests/reservation-million.mjs` w osobnym procesie. Skrypt tworzy jednorazową bazę Oracle Free w RAM przez `isolatedOracle()`. Nie podłączaj go do działającej bazy. Każdy wiersz JSON opisuje jedną symulowaną dobę. Zachowaj wynik i kod wyjścia, ponieważ kontrola sald następuje po wypisaniu liczników.

- Generator z ziarnem 120013 losuje indeks sesji. Identyfikatory UUID i klucz podpisu są świeże w każdej próbie. Kolejność zdobywania blokad zależy od Oracle.
- Przez 100 dób po 10 000 podpisanych decyzji skrypt wywołuje `Decisions.select` w grupach po 20. Zegar aplikacji oraz wyrażenie zegara Oracle w wywołaniach testowego procesu wskazują południe UTC. Krok dokładnie 24 godzin sprawdza dolną granicę okna kontaktów.
- Do końca każdej serii rezerwacje pozostają otwarte. Przy 100 sesjach dzienny budżet pozwala na 128 przydziałów, przy 50 sesjach limit dwóch kontaktów pozwala na 100. W ostatniej dobie zostaje miejsce na 83. Łącznie oczekujemy 11 383 potwierdzeń po 20 000 mikro-PLN.
- Po pierwszej dobie i co dziesięć dób skrypt porównuje liczby decyzji, rezerwacji i zdarzeń AdReserved, sumy AD_DAILY i AD_BALANCE oraz obciążenia. Trzeci kontakt w czasie krótszym niż 24 godziny przerywa próbę. Pola `locks` i `maxLockCallMs` dotyczą liczby i maksymalnego czasu całych wywołań SQL zawierających `for update`, łącznie z wykonaniem i komunikacją z bazą. Nie mierzą samego oczekiwania na blokadę.

Test dotyczy integralności w warstwie aplikacji i bazy. Nie mierzy przepustowości HTTP. Osobny test `tests/reservations.mjs` obejmuje konkurencję o ostatnie miejsce, zmianę ceny, ponowienie decyzji, brak zakresu sesyjnego, błąd outbox i kontakty po obu stronach granicy 24 godzin.

Do testu ostatniego miejsca przygotuj syntetyczny plik `.local/media/spot.webm` zgodnie z `.github/workflows/ci.yml` i uruchom `node tests/reservations.mjs --isolated`. Pole `campaignLockCallsMs` zawiera pary czasów rozpoczęcia i zakończenia wywołań blokady kampanii w milisekundach od startu wyścigu. To historia widziana przez klienta. Pomiary uzyskania połączenia z puli są osobne. Po zmianie CPM test rozlicza stary przydział po pierwotnej cenie, następnie sprawdza odrzucenie limitu dziennego o jedną jednostkę poniżej łącznej wartości wydatków i rezerwacji oraz akceptację dokładnej kwoty.
