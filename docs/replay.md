# Odbiór DVR i archiwum • lokalne próby B2.3–B2.5

W katalogu projektu z zależnościami npm, Chromium dla Playwright i FFmpeg z libx264 i drawtext wykonaj poniższe polecenia.

```sh
node --test infra/fast/archive.test.mjs infra/fast/replay.test.mjs
node infra/fast/replay-browser.mjs
```

Skrypt tworzy prywatny katalog .local/replay-*, uruchamia dwa serwery HTTP na losowych portach loopback i zapisuje dwa nagrania WebM oraz report.json. Raport zawiera wynik autoryzacji każdego wyboru, czasy UTC, sesje, żądania, odciski SHA-256 źródeł i pobranych segmentów, zdarzenia odtwarzacza oraz czasy przełączeń. Raport usuwa UUID i parametry zapytania. Decyzje identyfikuje po SHA-256.

## Metoda

- FFmpeg generuje 12 różnych dwusekundowych fragmentów MPEG-TS z oznaczeniem pozycji na obrazie. FFprobe sprawdza długość każdego z nich. Dwie kopie w pamięci dzielą proces Node. Każda udostępnia cztery sześciosekundowe próbki zakotwiczone w UTC. Punkty live, początku, cofnięcia i archiwum zaczynają się odpowiednio 6 s, godzinę, 90 min i 6 dni przed wspólną chwilą odniesienia.
- Dwa osobne konteksty Chromium uruchamiane kolejno wybierają klawiszem Enter pozycje w obu kopiach. Test sprawdza kolejno live, cofnięcie, początek, powrót do live i archiwum. HLS.js składa materiał w MSE. Test sprawdza wyświetlone klatki przez requestVideoFrameCallback, aktywny napis WebVTT zawierający identyfikator audycji oraz zgodność danych wszystkich pobranych fragmentów z plikami FFmpeg.
- Pozycje poza oknem 2 h, bez praw i po wygaśnięciu muszą zwrócić 403 bez żądania segmentu. Po pełnym przebiegu ponowne użycie pierwszego adresu segmentu po upływie 60 s czasu rzeczywistego musi również zwrócić 403. Klient HTTP w Node otwiera ponownie sesję i porównuje zawartość pierwszego segmentu z oryginałem. Osobny symulowany zegar praw i pozycji pozostaje stały.
- Podczas dodatkowych prób live, cofnięcia i archiwum pierwszy serwer zamyka nasłuch po wysłaniu pierwszego fragmentu. Drugi po wysłaniu drugiego fragmentu wznawia nasłuch pierwszego na poprzednim porcie i zamyka własny. Po trzecim fragmencie wraca też drugi serwer. Po błędzie połączenia odtwarzacz prosi drugi serwer o nową sesję, porównuje program oraz oś UTC, pobiera jego manifest i kontynuuje bez resetu dekodera. Każde otwarcie wymaga nowego identyfikatora decyzji. Obie kopie odpowiadają bez reklamy.
- Czas przełączenia biegnie od zatrzymania nasłuchu do wyświetlenia pierwszej klatki nowego fragmentu. Start liczony jest od obsługi wyboru do pierwszej klatki. Udział buforowania to czas między waiting i playing po pierwszej klatce podzielony przez nominalny czas próbek. P95 liczymy metodą najbliższej rangi.

## Granice dowodu

Próba wykorzystuje kontrolowane znaczniki czasu, krótkie playlisty VOD i syntetyczne decyzje. Nie potwierdza ciągłości pełnego okna DVR, tygodnia rzeczywistej retencji ani czasu od enkodera live do ekranu. Zatrzymanie nasłuchu HTTP zachowuje pamięć procesu i nie modeluje utraty całego regionu. Nowe sesje dotyczą ponownej autoryzacji przy zmianie źródła. Nie badano automatycznego odnowienia długiej sesji. Oba konteksty korzystają z jednego silnika i hosta. Brakuje pomiarów na łączu referencyjnym, fizycznego pilota, pozostałych urządzeń, pełnego U2/U4 oraz pilotażu 30 dni z celem 99,95% poprawnych sekund.

## Wynik lokalny

Na bazie 383530b805c12b6769b6b07e26086cf5fe1c6c85 z poprawkami B2, Linux, Node 24.22.3, Chromium 161.0.8219.4 i FFmpeg 8.0.1 wykonano 19 prób. Trzynaście odtworzeń po 144 klatki dało 39 zgodnych segmentów bez ubytków, a sześć odmów nie pobrało żadnego segmentu. Próba po wygaśnięciu sesji zwróciła 403, nowe otwarcie 200 i ponowny odczyt 200. Łącznie 105 żądań archiwum.

W trzech cyklach A → B → A od zatrzymania nasłuchu do pierwszej klatki zastępczego fragmentu minęło odpowiednio 2011 i 2609 ms, 2011 i 2606 ms oraz 2009 i 2621 ms. Dla pięciu lokalnych startów próbki live P95 wyniosło 178,4 ms. Podczas 78 s odtwarzania nie zarejestrowano zdarzeń buforowania po starcie. Metryki dotyczą wyłącznie pętli lokalnej.

Dowód w `.local/replay-dZlSo5` obejmuje dwa nagrania WebM o długości 49,64 s i 31,40 s oraz `report.json` o SHA-256 `4923972ba7a6bf6a4f21a710ed06dc86c7434271e414fce7678453b01ee00fb8`. Raport może powstać także przy błędzie. Wymagaj zakończenia procesu kodem 0 i komunikatu PASS po pełnym sprawdzeniu liczby prób.
