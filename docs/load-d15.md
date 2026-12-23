# D15 • lokalna kontrola PP Stream

Uruchom PP Stream z Oracle na 127.0.0.1:4322. W katalogu repozytorium wykonaj `bash tests/load/d15/run.sh`. Wymagane są k6, Java 17, Python 3, GNU timeout i Apache JMeter 5.6.3. Przy pierwszej instalacji pobierz [archiwum tgz i SHA-512 Apache](https://downloads.apache.org/jmeter/binaries/), sprawdź `sha512sum -c apache-jmeter-5.6.3.tgz.sha512` i dopiero po wyniku OK rozpakuj do `.local/apache-jmeter-5.6.3`.

Każdy profil używa jednego użytkownika i pięciu GET /api/health bez przekierowań. Wymaga HTTP 200, service=stream, database=Oracle i czasu każdej odpowiedzi poniżej 2 s. Katalog wypisany na początku zawiera k6.json, results.jtl, jmeter.log i report/index.html. Sprawdź kod wyjścia skryptu, sam raport HTML nie oznacza sukcesu.

23.12.2026 • ostatnia próba na lokalnym profilu D15

| Narzędzie | Udane | Średnia | Maksimum |
| --- | ---: | ---: | ---: |
| k6 2.0.0 | 5/5 | 28,90 ms | 34,81 ms |
| JMeter 5.6.3 | 5/5 | 32 ms | 42 ms |

Wyniki dotyczą wyłącznie kontroli dostępności. Nie określają przepustowości ani opóźnień decyzji, emisji i rozliczenia. Wcześniejszą próbę przerwano po 95 odczytach z powodu nieograniczonej pętli. Bieżący profil wyłącza tę opcję i ogranicza czas grupy do 5 s oraz procesu do 12 s.

## Podpisana decyzja i zwolnienie rezerwacji • #62

Uruchom `bash scripts/ness.sh --show` zgodnie z instrukcją Ness. Poczekaj na komunikat o otwarciu odtwarzacza, po kontroli sald. W drugim terminalu uruchom `bash tests/load/d15/decide.sh .local/ness.XXXXXX`, podstawiając dokładny katalog Evidence z pierwszego terminala. Potrzebne są również Node z repo, Linux z /proc, ss i lokalny Oracle przygotowany przez ten sam start Ness. Po zakończeniu zatrzymaj Ness przez Ctrl+C.

Skrypt odrzuca obce katalogi, sprawdza flagi profilu i procesu nasłuchującego na obu portach. PP Stream podpisuje dziesięć odrębnych kontekstów Orbity. Node weryfikuje je przed próbą i usuwa plik kontekstów przy wyjściu. Klucz nie trafia do profili pomiarowych.

Każde narzędzie wykonuje pięć par POST na 4321 jednym użytkownikiem. Decyzja musi wybrać reklamę, a zwolnienie tej samej rezerwacji potwierdzić uzgodniony stan released. Skrypt sprawdza wszystkie dziesięć wystąpień w Oracle, po jednym zwolnieniu i zero obciążenia. Próba dopisuje dziesięć zwolnień do izolowanej bazy, dlatego uruchom ją dopiero po standardowym teście bilansu. Nie wysyła potwierdzeń emisji. W razie przerwania nie ponawiaj na tym samym zbiorze, zatrzymaj Ness i zacznij od świeżej bazy.

Raporty w katalogu wypisanym przez skrypt obejmują k6.json (decision_release), results.jtl, report/index.html i oracle.txt. Limit kontrolny pary to 2 s. JMeter uwzględnia w czasie próbki narzut skryptu Groovy i inicjalizacji klienta. Rozkłady pięciu próbek nie stanowią dowodu SLO.

W przebiegu z 23.12.2026 k6 zaliczył 5/5 par (średnia 16 ms, maksimum 21 ms), JMeter 5/5 (średnia 144,6 ms, maksimum 645 ms). Oracle potwierdził 10 zwolnień i 0 obciążenia dla wskazanych wystąpień.

## Trzy seanse HLS 1× na izolowanym środowisku

Po zbudowaniu usług, syntetycznych mediów i klienta Chromium według instrukcji Ness wykonaj `bash tests/load/d15/soak.sh` zamiast ręcznie uruchamiać środowisko. Wymaga wolnych portów 1521, 4321, 4322 i 18093 oraz narzędzi do powyższej próby. Blokada flock na .local/pp-ness-ci-18093.lock zapobiega nakładaniu się prób stosujących tę samą blokadę. Skrypt uruchamia osobną instancję przez scripts/ness.sh, czeka na wynik standardowego pokazu, wykonuje #62 i trzy kolejne seanse w osobnych kontekstach Chromium na tym samym serwerze. Przy wyjściu zatrzymuje właściciela środowiska wraz z jednorazową bazą. Nie uruchamiaj samodzielnie pliku soak.mjs.

W wypisanym katalogu .local/soak.* plik ness.log dokumentuje przygotowanie i awarię PP Ads, decisions.log próbę zwolnień, a qoe.jsonl zawiera po jednym pomiarze każdego seansu. Interpretuj pomiary tylko po zakończeniu ze statusem 0. Czas startu biegnie od kliknięcia do pierwszego wywołania requestVideoFrameCallback. Przerwa oznacza przejście od waiting po pierwszej klatce do kolejnego playing. Liczniki klatek pochodzą z getVideoPlaybackQuality. Test sprawdza prędkość 1×, czas materiału co najmniej 41,9 s, ponad 990 wyświetlonych klatek po odjęciu pominiętych, brak błędów elementu video, 21 poprawnych odpowiedzi segmentów oraz trzy uzgodnione, niepowtórzone potwierdzenia emisji. Pokaz używa syntetycznych rozliczeń. Dane dotyczą rozgrzanego serwera lokalnego i pojedynczego widza bez ograniczenia sieci.

Próba 23.12.2026 • 3 × 42 s, start po 179, 163 i 181 ms. Łącznie 3024 klatki, 0 pominiętych, 0 przerw, 0 błędów wideo, 63 odpowiedzi segmentów HTTP 200 i 9 potwierdzeń emisji. W poprzedzającym przebiegu #62 k6 uzyskał średnio 11,8 ms i maksymalnie 13 ms, JMeter odpowiednio 167 i 751 ms. Oracle potwierdził 10 zwolnień bez obciążenia. Te 126 s odtwarzania nie dowodzą stabilności wielogodzinnej emisji ani pracy pod obciążeniem wielu widzów.
