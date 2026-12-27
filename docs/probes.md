# B1.4 • Porównanie lokalnej emisji z EPG

Realizator sprawdza, czy opublikowano właściwy program, czy obraz i dźwięk dotarły do obu archiwów oraz ile sekund odjęła plansza. W katalogu głównym z wersją Node z `.nvmrc` i FFmpeg z libx264 uruchom:

```sh
node --test infra/fast/probe.test.mjs
node infra/fast/probe-smoke.mjs
```

Skrypt ogranicza emisję do sześciu segmentów. Działa na danych syntetycznych, bez reklam i połączeń z usługami zewnętrznymi. Zachowuje prywatny katalog `.local/probe-*/` z archiwami HLS, dziennikami `events.json` i plikiem `proof.json`. Ten ostatni zawiera wersje narzędzi, bazowy commit, SHA-256 źródeł, rewizję planu, badane pozycje EPG, wyniki dekodowania i wykresy. Jeden znak odpowiada sekundzie od początku okna UTC. Oczekiwany wynik próby z wymuszoną awarią:

```text
r1a  ++++++++xx++
r2b  ++++++++xx++
```

Każde `x` oznacza stratę. W sekundach 9 i 10 zaplanowano studio, ale nadajnik dostał polecenie przełączenia na planszę. Skrypt wymaga wykrycia planszy na obu torach i powrotu do programu. Oczekiwane 10/12 na tor jest poniżej miesięcznego celu 99,95%. Test potwierdza wykrycie degradacji. Nie przyznaje zaliczenia B1.

## Interpretacja

- Mianownik wynika z EPG. Dla każdej pozycji porównaj ID, rodzaj programu, indeks, tor i przedział z dziennikiem. Sprawdź datę programu i długość w HLS. Odchylenie to czas publikacji według nadajnika minus start w planie, z tolerancją ±2000 ms.
- FFmpeg po emisji dekoduje oddzielnie oba archiwa. W każdej sekundzie sprawdzamy kolor w rogu wszystkich 24 klatek, ponad 38 400 aktywnych próbek PCM przy 48 kHz i liczbę cykli tonu testowego (330, 440, 660 lub 220 Hz, tolerancja poniżej 10%). Paleta rozróżnia syntetyczne VOD, live A, live B i planszę. Sam kolor nie identyfikuje odcinka ani nie dowodzi płynności. Aktywność audio nie rozpoznaje treści.
- Przy stracie sprawdź wiersz `rows` dla tego indeksu, faktyczne próbki i dziennik. Brak lub błąd manifestu, niezgodność z EPG, plansza, dryf, brak dekodowania, błędny obraz albo cisza wymagają wyjaśnienia. Przekaż niewyjaśnioną różnicę zespołowi wideo wraz z torem, czasem UTC i ID audycji.

## Warunki dalszej próby

Do odbioru B1 potrzeba dwóch zewnętrznych odbiorników w niezależnych lokalizacjach, synchronizacji UTC, identyfikacji audycji w sygnale, pomiaru czasu pierwszej klatki z dźwiękiem, ciągłego nadajnika z automatyką i uzgodnionego środowiska oraz kosztów. Zachować wersję, nagrania A/B i planszy, dziennik ingerencji, EPG z rewizjami, wykresy i wyjaśnienia wszystkich różnic. Wymagane 72 h bez ręcznej naprawy, 100 zmian VOD/live i odchylenie każdego planowego startu do 2 s pozostają otwarte. U2 to osobny 30-dniowy odbiór z realizatorem, przewijaniem i archiwum według [planu](../PLAN.md).

## Okno archiwum

Dla archiwum usługi HTTP w `.local/pp-tv/playout-*/` użyj pliku `plan.json` z tego przebiegu jako szóstego argumentu `probe(slots, track, events, manifest, read, archive)`. Pobierz pozycje z `epg(archive.draft).slots` i potwierdź zgodność rewizji z zatwierdzonym planem. Dziennik danego toru pochodzi z jego `events.json`, stan HTTP pokazuje tylko ostatnie zdarzenia. Wczytuj zamknięte archiwum, po zakończeniu nadawania.

Pomiar obejmuje `maxSegments` segmentów od `fromMs`. Krótka próba zaczyna się 28 s po starcie pierwszej audycji i kończy 2 s przed końcem ostatniej. Dla pierwszej pozycji mierzymy odchylenie publikacji fragmentu, sam początek programu leży poza oknem. Ramka AAC ma 1024 próbki. Wymagana liczba ramek w segmencie wynika z różnicy zaokrąglonych granic, czyli 93 albo 94 przy 48 kHz. Werdykt `slate` wymaga zdekodowanego obrazu i tonu planszy. Sam wpis w dzienniku nie wystarcza.
