# Jakość programu i odtwarzania

- Czy obie sondy odebrały obraz i dźwięk?
- Czy odbiorca wystartował na czas, bez zatrzymań i spadku poniżej dostępnego profilu?
- Czy czas emisji, EPG i sygnały przerw odpowiadają planowi?
- Czy opóźnienie raportu lub różnica w księdze blokują odbiór?

## Uruchomienie lokalne

W katalogu projektu z Node 24.22.3 i FFmpeg z libx264 wykonaj poniższe polecenia. Używaj tylko własnych syntetycznych plików z tej próby.

```sh
node --test infra/observability/quality.test.mjs
node infra/observability/quality-proof.mjs
```

Skrypt podaje prywatny katalog w `.local`. Otwórz `dashboard.html`. Wyszukaj w `report.json` wartość `trace` z wybranego okna. `origin` wskazuje pierwsze okno alarmu. Zdarzenie `firing` otwiera alarm, a `resolved` wiąże go z oknem poprawy. W `inputs` znajdziesz nazwy próbek obu torów. Na przykład r1a i black odpowiadają plikowi `r1a-black.ts`. Weryfikuj SHA-256 z `files`. Wymagaj zakończenia kodem 0, komunikatu PASS oraz `complete: true`.

Opcjonalny argument skryptu to ścieżka do kompletnego raportu z [lokalnego odtworzenia DVR](../replay.md). Z tej próby odczytywane są jedynie czas startu próbek live oraz buforowanie. Oddzielny wynik powiązano z raportem źródłowym przez SHA-256. Dane wejściowe dekoderów i pełne dane przeglądarki nie trafiają do dziennika.

## Pierwsze działania

Wszystkie progi dotyczą pojedynczego przekazanego okna. Alarm `page` wymaga natychmiastowej reakcji, `ticket` przeglądu przez właściciela. Jeżeli nie ma potwierdzenia P1 w ciągu 5 minut, eskaluj do zastępcy. Po naprawie sprawdź stan obu torów i nowe okno. Sam brak danych nie zamyka alarmu. Jeżeli nie dochodzi nawet do wywołania monitora, potrzebna jest niezależna kontrola jego działania.

| Alarm                                          | Ocena SLI i pierwszy krok                                                                                                                                                                                                                                                | Właściciel                 |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------- |
| r1a / r2b • black, freeze, silence             | FFmpeg bada 2 s materiału. Czerń według blackdetect, bezruch przy −55 dB lub cisza przy −45 dB przez co najmniej 1,2 s. Czerń ma pierwszeństwo przed bezruchem. Sprawdź równoległy tor, źródło i plan.                                                                   | wideo                      |
| r1a / r2b • no-audio, short, decode, missing   | Brak zdekodowanych próbek audio, liczba klatek inna niż 48 lub mniej niż 95 000 próbek przy 48 kHz, błąd dekodera albo brak odczytu sondy. Sprawdź HLS i kodeki. Limit procesu to 5 s.                                                                                   | wideo i SRE                |
| source-a, slate, manifest                      | Wybrany B zamiast A, plansza albo ostatnia publikacja starsza niż 6 s. Porównaj stan wejść z panelem B1 i sprawdź komplet segmentów.                                                                                                                                     | realizator                 |
| vod-start, live-start, live-delay, buffer, abr | P95 od intencji do klatki powyżej 3 s VOD lub 6 s live, udany start poniżej 99,5%, P95 opóźnienia live powyżej 30 s lub brak pomiaru, buforowanie powyżej 1% czasu odtwarzania albo wysokość poniżej minimum profilu. Sprawdź wybrany wariant, segmenty i przepustowość. | player i wideo             |
| ad-server, decision-p95, decision-p99          | Poniżej 99,9% udanych odpowiedzi albo P95 powyżej 150 ms lub P99 powyżej 300 ms. Sprawdź [panele HTTP](../decision-monitoring.md) i przejście na program bez reklamy.                                                                                                    | Ads i SRE                  |
| utc, epg, marker                               | Bezwzględny dryf powyżej 2 s, dowolna luka lub brak, spóźnienie bądź niezgodność dekodowanego SCTE-35 z oczekiwanym komunikatem. Sprawdź UTC, EPG i parę OUT/IN.                                                                                                         | realizator                 |
| queue, pool                                    | Najstarsze oczekujące zadanie raportu ma ponad 15 minut lub wystąpił timeout puli. Sprawdź [kolejkę](../../infra/observability/outbox.md), dostępność konsumenta i blokady.                                                                                              | SRE                        |
| ledger, rights                                 | Niezerowa różnica w najmniejszej jednostce księgi lub jakiekolwiek niedozwolone odtworzenie. Zatrzymaj obciążenia lub publikację. Porównaj rezerwacje i prawa z dziennikiem decyzji.                                                                                     | finanse lub bezpieczeństwo |
| telemetry                                      | Brak lub błąd próbki. Sprawdź kompletność i wersję źródła przed wznowieniem oceny.                                                                                                                                                                                       | SRE                        |

Percentyle wyliczamy z udanych pomiarów metodą najbliższej rangi. `null` sygnalizuje nieudaną próbę, pozostaje w mianowniku. Brak wypełnienia z prawidłową odpowiedzią to sukces. Progi czasów startu, decyzji, dostępności, raportów i buforowania pochodzą z PLAN.md. Minimum ABR zależy od profilu. Histereza 1,2 s i wiek 6 s odpowiadają lokalnym próbom B1. Reguła 99,5% startów dla live jest lokalnym rozszerzeniem progu VOD.

## Dowód i granice

Baza 7ba6c2a33ef00c478449bec528c87ccfbfa9e0b4 z poprawkami R.1, Linux, Node 24.22.3, FFmpeg 8.0.1. Katalog `.local/quality-g294cd`. Raport SHA-256 `934c87383d88b9a49c4c69f3644bead219ba67c382843aee190f711d9294db5e`, panel SHA-256 `be0fa8bec3e802e3ac7eb4c44d7cc405781a0fc01b0e250d2597d57e044c2487`. W obu plikach kontrola tekstowa wykazała zero adresów HTTP, pełnych IPv4 oraz wzorców tokenów i podpisów. Surowe komunikaty FFmpeg nie są kopiowane. Identyfikatory śladów są lokalne.

- 151 okien, 81 otwarć i 81 powrotów do normy. W 37 parach odczytów działają dwa osobne procesy FFmpeg na jednym hoście. Każdą z sześciu usterek medialnych wymuszono kolejno na r1a, r2b i obu torach. Po każdej ponownie zdekodowano oba poprawne pliki.
- Pozostałe 19 scenariuszy wykonano trzykrotnie na syntetycznych metrykach i sygnale SCTE-35. W tych oknach bazowa próbka dekoderów jest ponownie wykorzystywana. Osobny raport Chromium z B2 dał pięć poprawnych startów live z P95 178,4 ms i 0 ms buforowania w 78 s.
- Test potwierdza lokalne reguły i statyczny panel. Sondy współdzielą host i nie obserwują dwóch niezależnych sieci. Nie sprawdzono przekazania alarmu na dyżur, ciągłej telemetrii z odtwarzaczy, miesięcznego SLO ani pełnego łańcucha awarii R.5. Zmiana pola źródła nie mierzy czasu przełączenia. Symulowane wskaźniki księgi i praw nie stanowią dowodu rozliczeń. Osobny rzeczywisty scrape usług opisuje D15.

## Kiedy pozostawić alarm otwarty

Niedostępność Ads bez udanej odpowiedzi nie potwierdza poprawy P95 lub P99. Po przywróceniu zbierz nowe czasy zakończonych odpowiedzi. Plansza nie potwierdza powrotu A. Gdy sonda zgłasza brak danych, błąd dekodowania albo niepełny segment, zachowaj wcześniejsze alarmy toru. Po utracie audio sprawdź, czy wraz z powrotem ścieżki ustąpiła cisza. Po czerni potwierdź ruch obrazu. Do wyjaśnienia użyj śladu początku alarmu.

Po imporcie próbki Chromium przekroczenie progów startu lub buforowania przerywa próbę z kodem 1. Sprawdź nagranie, czas oczekiwania na pierwszy obraz i odstępy po starcie przed ponownym pomiarem. Sumę milisekund buforowania zaokrąglamy w górę. Próba kontrolna po wprowadzeniu startu 7000 ms i buforowania 2500 ms zwróciła oba kody, `live-start` i `buffer`. Wersja bez tych zmian przeszła.
