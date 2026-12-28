# D15.6 • Lokalny kolektor śladów

Próba odpowiada na trzy pytania. Czy zebrano oba kierunki wywołań? Która próba przekroczyła limit czasu i co stało się z następną? Czy film odtwarza się po zatrzymaniu kolektora?

## Przebieg

Test izolowany `node --test tests/collector.test.mjs` uruchamia proces w katalogu tymczasowym na syntetycznych wpisach. Sprawdza też wiersze dzielone między odczytami, dodatkowe pola, niezgodne źródło, nieprawidłowe identyfikatory i typy.

W świeżym przebiegu `PP_TRACE_DEMO=1 PP_TEMPO=0 bash scripts/ness.sh` kolektor działa jako osobny proces `node tests/collector.mjs "$dir"`. Korzysta wyłącznie z lokalnych plików. Wymaga prywatnego katalogu `.local/ness.*`, osobnych dzienników `ads.log`, `stream.log`, `hub.log` bez rotacji oraz próbkowania `01` i `PP_PROOF=1` po stronie usług. Zapisuje kolejne obiekty w `spans.jsonl` z prawami 0600. Plik powstaje wyłącznie w nowym przebiegu. Kolektor czyta od początku, potem co 50 ms pobiera dopisane bajty. Po pierwszym odczycie tworzy `collector.ready`. Po SIGTERM odczytuje końcówki, zamyka plik wynikowy i zapisuje `collector.stopped`.

Powiąż wpisy przez `trace` i relację `parent` → `span`. Kolejność linii z różnych procesów nie określa kolejności wywołań. Identyfikatory są niezerowe, szesnastkowe. Wpis zawiera również usługę i rodzaj operacji. Serwer podaje status HTTP, klient Hub dodatkowo numer próby i flagę przekroczenia czasu, konsument Stream numer próby i wynik. Kolektor odrzuca obce pola, błędne wartości i linie powyżej 1024 bajtów. Przy brakach sprawdź próbkowanie, nazwę pliku oraz zgodność schematu ze źródłem. Kompletność ustala test śladów. Nie publikuj surowych dzienników ani katalogu przebiegu.

## Odtwarzanie po zatrzymaniu

Po zakończeniu prób skrypt musi wysłać SIGTERM do kolektora i poczekać na jego poprawne wyjście. Przed założeniem kampanii uruchamia `node tests/collector-off.mjs "$dir"`. Wymagane są działające lokalne Ads i Stream, Chromium i syntetyczny film przygotowany przez `npm run media`. Test sprawdza zakończenie procesu, wymusza próbkowane żądanie zdrowia Ads, a następnie używa `ness-hls.mjs --offline`. Ta opcja wymaga pustej listy reklam. Ads pozostaje uruchomiony. Chromium ma pokazać klatki w każdym z sześciu dwusekundowych przedziałów filmu i zakończyć odtwarzanie bez prób potwierdzenia emisji. Ślad kontroli zdrowia musi pojawić się w źródle, a SHA-256 zbioru kolektora pozostać bez zmian. Test izolowany sam nie dowodzi odtwarzania ani kompletności stu prób.

## Powtórzenie z awarią i pomiarem decyzji

Na izolowanym hoście z zależnościami Ness, gotowym JAR Hub i zbudowanymi aplikacjami uruchom `PP_TRACE_DEMO=1 PP_MEASURE=1 PP_TEMPO=0 bash scripts/ness.sh`. Wymagane są wolne porty profilu Ness oraz 14322. Tryb pomiarowy korzysta z rezerwacji wyłącznej i jednorazowego Oracle w pamięci. Skrypt zezwala na syntetyczne zdarzenia Chromium wyłącznie w lokalnym procesie Ads próby. Przerwij przy braku zasobów. Instrukcje interpretacji paneli zawiera [monitoring decyzji](decision-monitoring.md).

Każdy ze 100 identyfikatorów łączy trzy gałęzie ze wspólnym rodzicem. Stream pyta Ads o decyzję bez wypełnienia i Hub o podgląd. Następnie klient demonstracyjny Hub wysyła do Stream żądanie nowego biletu przez lokalny serwer testowy. Serwer pośredniczący czeka 1400 ms z przekazaniem pierwszej odpowiedzi. Po 1000 ms Hub przestaje na nią czekać i podejmuje jeszcze jedną próbę. Oczekujemy dwóch potwierdzonych odpowiedzi serwera Stream, przekroczenia czasu u klienta i udanego ponowienia z innym identyfikatorem odcinka. Bilety są odrzucane. Ta gałąź nie inicjuje rezerwacji ani rozliczeń. Tryb wymaga PP_PROOF i PP_HUB_TRACE_STREAM, działa wyłącznie na pętli zwrotnej. Nie zmienia docelowego kierunku publikacji ani mechanizmu dostarczania do dostawców.

W pliku spans.jsonl oczekuj po 11 odcinków na ślad. Testy trace-delivery.test.ts sprawdzają niezależnie kontekst asynchronicznego konsumenta i ponowienia 100 syntetycznych zleceń. Trwałość po restarcie wymaga odrębnej weryfikacji. Nie łącz tego profilu z eksportem Tempo.

W fazach wyłączenia i powrotu Ads odszukaj w wyniku skryptu linie `Decision via Stream`. Powiąż identyfikator z wpisami serwera i klienta w stream.log. W przypadku odmowy połączenia z Ads serwer Ads nie otrzymuje żądania. Kolektor pozostaje już wyłączony. Czas braku dostępności odczytaj z próbek Prometheusa.
