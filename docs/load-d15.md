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
