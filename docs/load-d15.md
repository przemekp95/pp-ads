# D15 • lokalna kontrola PP Stream

Uruchom PP Stream z Oracle na 127.0.0.1:4322. W katalogu repozytorium wykonaj `bash tests/load/d15/run.sh`. Wymagane są k6, Java 17, Python 3, GNU timeout i Apache JMeter 5.6.3. Przy pierwszej instalacji pobierz [archiwum tgz i SHA-512 Apache](https://downloads.apache.org/jmeter/binaries/), sprawdź `sha512sum -c apache-jmeter-5.6.3.tgz.sha512` i dopiero po wyniku OK rozpakuj do `.local/apache-jmeter-5.6.3`.

Każdy profil używa jednego użytkownika i pięciu GET /api/health bez przekierowań. Wymaga HTTP 200, service=stream, database=Oracle i czasu każdej odpowiedzi poniżej 2 s. Katalog wypisany na początku zawiera k6.json, results.jtl, jmeter.log i report/index.html. Sprawdź kod wyjścia skryptu, sam raport HTML nie oznacza sukcesu.

23.12.2026 • ostatnia próba na lokalnym profilu D15

| Narzędzie | Udane | Średnia | Maksimum |
| --- | ---: | ---: | ---: |
| k6 2.0.0 | 5/5 | 28,90 ms | 34,81 ms |
| JMeter 5.6.3 | 5/5 | 32 ms | 42 ms |

Wyniki dotyczą wyłącznie kontroli dostępności. Nie określają przepustowości ani opóźnień decyzji, emisji i rozliczenia. Wcześniejszą próbę przerwano po 95 odczytach z powodu nieograniczonej pętli. Bieżący profil wyłącza tę opcję i ogranicza czas grupy do 5 s oraz procesu do 12 s.
