# B2 • Przewijanie i archiwum czystego programu

## Zakres lokalny

`archive.mjs` utrzymuje w pamięci indeks według początku segmentu w UTC. Każdy z dwóch symulowanych regionów ma własne kopie materiału i sesje. Dane wejściowe pochodzą z zaufanego generatora FFmpeg. Przyjmowane są wyłącznie rekordy programu o jawnie dozwolonych polach. Odrzucamy reklamy, plansze, pola decyzji i powtórne użycie usuniętej pozycji. Typ materiału deklaruje generator. Kod nie rozpoznaje reklam zakodowanych w obrazie.

Lokalny odtwarzacz prosi o okno przez `GET /archive/r1/rewind` lub odpowiadającą ścieżkę w `r2`. Każde udane otwarcie sprawdza uprawnienia, wywołuje funkcję decyzji i zwraca nową sesję oraz nowy identyfikator decyzji. Lokalna reguła sprawdza region, audycję i przedział aktywności kampanii przy każdym otwarciu. Pusta pula w przeglądarce oraz wygasła kampania w próbie z przesunięciem zegara dają `fill:false`. Jeśli reguła znajdzie aktywną kampanię, test blokuje wydanie sesji, ponieważ w tym ćwiczeniu nie obsługujemy wstawiania reklam. Nie występuje rezerwacja ani obciążenie. Czysty indeks pozostaje niezależny od decyzji widza.

| Tryb | Pozycja względem punktu odniesienia UTC |
| --- | --- |
| live | końcowe 6 s studia |
| start | początek studia sprzed godziny |
| rewind | film sprzed 90 min |
| catchup | audycja sprzed 6 dni |
| outside, blocked, expired | odpowiednio poza oknem 2 h, brak praw do cofania, wygasłe prawa. HTTP 403 przed pobraniem mediów |

Pole `clock: "simulated"` oznacza stały czas UTC programu. Wartości `nowMs` i `anchorMs` wskazują wspólną krawędź nagrania obu regionów. Pole `wallMs` zawiera rzeczywisty czas odpowiedzi. Każdy wycinek obejmuje najwyżej trzy segmenty po 2 s. Okno dostępu i prawa są sprawdzane według symulowanego czasu programu. Niezależny zegar serwera odmierza czas sesji od jej wystawienia. Dostęp DVR obejmuje granicę dokładnie 2 h. Catch-up wymaga osobnego uprawnienia i kończy się najpóźniej 7 dni od początku segmentu.

Każdy manifest, plik WebVTT i segment wymaga ważnej sesji w swoim regionie. Sesja trwa do 60 s. Odpowiedzi mają `Cache-Control: no-store`. Cofnięcie praw choćby na część segmentu usuwa cały fragment. Archiwum pamięta też wycofane zakresy UTC przez cały czas działania instancji, więc odrzuca spóźnione zapisy nachodzące na te zakresy. Nowy manifest zaznacza lukę przez `EXT-X-DISCONTINUITY` i zachowuje daty UTC. Napisy mają czas względem skróconej osi odtwarzania. Wcześniejsze adresy sesji obejmującej wycofany fragment tracą ważność. Czyszczenie następuje przy dostępie lub wywołaniu `purge()`. Bufor archiwum jest zerowany, wpis usuwany, a czas i powód pozostają w dzienniku. Nie cofa to bajtów pobranych przed wygaśnięciem.

## Odtworzenie dowodu

W katalogu głównym z wersją Node z `.nvmrc` i FFmpeg z libx264 wykonaj

```sh
node --test infra/fast/archive.test.mjs
node infra/fast/archive-proof.mjs
```

Skrypt przesuwa zegar pomiędzy zapisem dwóch krótkich audycji, siódmą i ósmą dobą. Porównuje bajty z adresów w manifeście z plikami źródłowymi i sumami SHA-256 indeksu. Sprawdza napisy, dwie odrębne decyzje dla powtórnego odtworzenia oraz odmowę po terminie dla nowych i wcześniej wydanych adresów. W `.local/archive-*/proof.json` zapisuje wersję bazową, sumy źródeł, indeksy przed i po przesunięciu, dopasowane segmenty, decyzje i dziennik usunięć. Tymczasowe pliki TS usuwa po teście.

Odtwarzanie w przeglądarce z żądaniami do dwóch lokalnych originów sprawdza oddzielny `infra/fast/replay-browser.mjs`. Do odbioru B2 pozostają ciągłe nagranie przez siedem rzeczywistych dni, trwała retencja, uprawnienia i usuwanie we wszystkich kopiach, rzeczywiste regiony i limity startover, ponowna decyzja serwera reklam oraz próby na wspieranych urządzeniach. Wycinki syntetyczne nie mierzą opóźnienia rzeczywistej transmisji.
