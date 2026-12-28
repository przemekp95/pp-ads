# Odtworzenie archiwum po cofnięciu praw do programu

Lokalna próba części [#63](https://github.com/przemekp95/pp-ads/issues/63) i [#64](https://github.com/przemekp95/pp-ads/issues/64). Uruchom `node --test infra/fast/archive.test.mjs` z katalogu projektu. Testy używają syntetycznych bajtów i kontrolowanego zegara w regionach r1 i r2.

## Kolejność odtworzenia

1. Zachowaj `archive.backup().data` jako tekst JSON. Sumę SHA-256 z pola `sha256` tego samego wyniku trzymaj w zaufanym katalogu kopii. Kopia zawiera źródła, napisy, prawa, terminy i dotychczasowe zakresy zakazów. Nie zawiera sesji ani decyzji reklamowych.
2. Po każdym wygaśnięciu praw, przywróceniu oraz `revoke(from, to)` zachowaj osobno bieżący wynik `archive.withdrawals()`. Dziennik obejmuje również przedziały UTC, dla których nie było jeszcze segmentu. Przy odtwarzaniu wstrzymaj zmiany praw do zakończenia przełączenia i pobierz najnowszą sumę dziennika z niezależnego zaufanego rejestru.
3. Wywołaj `restoreArchive(region, backupData, journalData, { backup: backupHash, withdrawals: currentJournalHash })`. Obie sumy muszą pochodzić spoza odtwarzanych plików. Przy błędzie pozostaw odczyt wyłączony. Puste archiwum z ponownym importem samych plików pominęłoby cofnięcia.
4. Przełącz odczyt na zwróconą instancję dopiero po porównaniu indeksu i próbie odtworzenia. Nowa instancja sprawdza region, zgodność początku historii oraz SHA-256 każdego źródła, także wycofanego. Wystarczy jedna milisekunda przecięcia z zakazem, aby wykluczyć cały dwusekundowy segment. Wygaśnięcie zapisuje zakaz ponownego użycia całego przedziału w dzienniku i kolejnych kopiach. Odtwarzanie dopisuje też terminy, które upłynęły podczas awarii. Pozostałe źródła zachowują pierwotne ograniczenia czasu i trybu. Wydaj nowe sesje.

## Zakres dowodu

W obu regionach z trzech segmentów jeden zostaje cofnięty po kopii, drugi pozostaje czytelny, trzeci wygasa. Próba ponownego zapisu cofniętego segmentu oraz pierwszego zapisu w zakazanym przedziale kończy się odmową. Testy sprawdzają też poprzednią sesję, błędny region, nieaktualny dziennik i uszkodzenie źródła.

Model działa w pamięci. Zaufany rejestr sum, niezależna trwałość dziennika i blokada zmian podczas przełączenia pozostają obowiązkami operatora. Podstawienie starego dziennika razem ze starą zaufaną sumą może odtworzyć cofnięte prawa. Próba nie obejmuje zgód widza, usunięcia danych z kopii, szyfrowania, rzeczywistej utraty regionu, kopii poza kontem ani pomiarów RTO i RPO.
