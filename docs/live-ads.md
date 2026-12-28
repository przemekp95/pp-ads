# Lokalny test wstawiania reklam live

W katalogu repozytorium wykonaj oba polecenia. Potrzebne są Node z `.nvmrc`, FFmpeg z libx264, AAC i filtrem drawtext oraz ffprobe.

```sh
node --test infra/fast/live-ads.test.mjs infra/fast/scte.test.mjs infra/fast/breaks.test.mjs
node infra/fast/live-ads-proof.mjs
```

Skrypt wypisuje ścieżkę prywatnego katalogu `.local/live-ads-*`. Plik `index.m3u8` z segmentami MPEG-TS jest zamkniętym nagraniem syntetycznej osi czasu. Otwórz go w odtwarzaczu HLS. W `proof.json` są wersje środowiska, HEAD, sumy SHA-256 źródeł i nagrania, identyfikatory markerów, decyzje, wyniki dekodowania oraz wpisy symulacji. Przy niezapisanych w Git zmianach porównaj również sumy źródeł. UTC nagrania rozpoczyna się 1 stycznia 2026 o północy.

| Początek | Decyzja dla przerwy 6 s | Obraz i ton | Powrót do programu |
| --- | --- | --- | --- |
| 2 s | `decision-partial`, 4 s | Czerwony 660 Hz, następnie 2 s szarej planszy 220 Hz | 8 s |
| 10 s | Brak odpowiedzi i brak IN | Plansza 220 Hz do planowanego końca | 16 s |
| 18 s | `decision-return`, 6 s | Żółty 880 Hz | 24 s |
| 26 s | `decision-overlong`, 8 s | Plansza 220 Hz przez całą przerwę | 32 s |

Niebieski program 330 Hz otwiera próbę i wraca po każdej przerwie. Test sprawdza ciągłość PTS dla H.264 i AAC, kolor w rogu każdej klatki oraz energię i częstotliwość tonu w środkowej sekundzie każdego segmentu. Rejestruje 816 klatek przy 24 kl./s i 1594 pakiety AAC przy 48 kHz. Porównanie tonu pomija przejścia między segmentami. Sprawdzenie PTS obejmuje wszystkie granice.

## Reguły i pomiar

- Dla oznaczonego przedziału od 2 do 120 sekund na siatce 2 s metoda `ledger.fillBreak` wybiera jeden kompletny spot oraz planszę na resztę czasu. Odrzuca błędny marker. Niepoprawna decyzja, brak decyzji lub spot przekraczający dostępną długość dają samą planszę.
- W nagraniu sekcje SCTE-35 `splice_insert` i `time_signal` trafiają do `EXT-X-DATERANGE`. Funkcja `compileBreaks` otrzymuje jednakowe OUT z torów A i B. Test wymaga jednego markera i dokładnie jednego odrzuconego duplikatu na każdą przerwę. Długość pochodzi z odczytanego OUT. W drugiej przerwie nie ma IN, więc obowiązuje zaplanowany koniec. To przykład ze znanym z góry czasem i syntetycznymi decyzjami. Przerwa z odpowiedzią `null` symuluje brak adserwera bez wyłączania usług.
- Każde wywołanie `createLedger()` rozpoczyna oddzielną sesję. Pierwszy wybór dla markera pozostaje w niej niezmienny nawet przed pierwszą klatką. Dotyczy to również wyboru samej planszy. Ponowienie z inną decyzją zwraca pierwotne segmenty. Ten sam identyfikator z innymi granicami czasu powoduje błąd. Segment z innej sesji nie może potwierdzić emisji.
- Utworzenie manifestu i decyzji nie zapisuje jednostek. Po udanej kontroli zdekodowanego materiału skrypt zgłasza segment i ponawia identyczne zgłoszenie. Pierwszy oryginalny segment reklamy zapisuje jedną jednostkę na identyfikator przerwy w ramach sesji. Plansza, program, powtórzenie i podrobiony obiekt nie dodają jednostek. Dwa wpisy w pamięci służą wyłącznie do sprawdzenia deduplikacji. Nie potwierdzają wyświetlenia na ekranie, trwałości po restarcie ani rozliczeń Oracle.
- Próba obejmuje cztery przerwy w nagraniu. Nie zastępuje testu tysiąca przerw, odtwarzania na żywo ani integracji z rzeczywistym adserwerem.

## Porównanie z MediaTailor

Dla lokalnego testu wybrano własny, deterministyczny skład HLS. Pozwala odtworzyć ten sam scenariusz i bezpośrednio sprawdzić próbki obrazu i audio. Nie wymaga konta AWS. Spoty powstają lokalnie przed odtworzeniem, więc próba nie mierzy czasu przygotowania kreacji na żądanie.

MediaTailor w trybie SSAI może personalizować manifest sesji. Dla live usługa zastępuje materiał w oknie reklamowym. Może użyć przygotowanej planszy lub wrócić do materiału źródłowego, gdy brakuje pasujących gotowych reklam. Wcześniejszy sygnał powrotu może zakończyć podmianę przed planem. [Zachowanie MediaTailor przy wstawianiu reklam](https://docs.aws.amazon.com/mediatailor/latest/ug/ad-behavior.html)

Próba lokalna przyjmuje identyfikator i długość spotu. Przy integracji z MediaTailor należałoby osobno sprawdzić XML serwera reklam, dostępność odpowiednich wariantów po transkodowaniu oraz mapowanie zdarzeń raportowych na faktyczne odtworzenie i deduplikację. AWS opisuje zgodność z odpowiedziami do VAST 4.3 z ograniczeniami funkcji. [Wymagania integracji serwera reklam](https://docs.aws.amazon.com/mediatailor/latest/ug/vast.html)

Porównanie opiera się na dokumentacji. Nie uruchamiano MediaTailor ani nie mierzono kosztów lub wydajności AWS.
