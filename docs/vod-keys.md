# Ochrona materiałów syntetycznych w S1

Lokalny profil web PL z identyfikatorem praw `pp/<tytuł>/eme` wymaga szyfrowania DASH CENC i tymczasowej licencji Clear Key. Nie publikuj w nim materiałów z publicznego demo. Używaj osobnych syntetycznych źródeł. Testowe HLS służy wyłącznie do walidacji wewnętrznej. Odtwarzacz VOD nie przechodzi na jawny HLS ani plik źródłowy.

## Powtórzenie

Na Linux x86-64 użyto [Shaka Packager v3.9.3](https://github.com/shaka-project/shaka-packager/releases/tag/v3.9.3). Przed uruchomieniem zweryfikuj binarium wydania. Nie instaluj go do obrazu produkcyjnego.

```sh
export SHAKA_PACKAGER="$PWD/.local/packager"
echo "7a3cf35ad146fd7810b4ededab363c8a3e6121d1b2c8391f53863126186f9ee6  $SHAKA_PACKAGER" | sha256sum -c - &&
node --import tsx --test tests/abr-integration.ts tests/abr-key.test.ts
```

Ustaw tę samą zmienną dla procesu przygotowującego paczki. Nowy skrót źródła dostaje nowy losowy KID i klucz AES. Ponowienie dla tych samych bajtów zachowuje opublikowaną parę. Przed publikacją zweryfikuj sumy plików. Klucze, katalogi robocze, logi oraz przechwycone wywołania licencyjne pozostają prywatne. Nie wystawiaj katalogu `.local` przez serwer HTTP. Plik klucza ma uprawnienia 0600. To rozwiązanie nie chroni przed administratorem hosta ani klientem odczytującym własną licencję.

## Granice odbioru

Wycofanie blokuje nowe pobrania i licencje. Nie odbiera już dostarczonych bajtów ani klucza. Zmiana klucza między różnymi materiałami nie dowodzi rotacji w trakcie emisji. Wymagania FairPlay, Widevine, PlayReady, SPEKE oraz nieznane profile pozostają poza lokalnym odbiorem. Brak zgody na awaryjne udostępnienie jawnego filmu. Przed użyciem zewnętrznym potrzebne są zatwierdzone prawa do dystrybucji, ocena licencji konkretnego buildu FFmpeg i kodeków, dostawca DRM oraz próby na docelowych urządzeniach.

## Reguły wydania w Development

Publikacja wymaga materiału syntetycznego, zgód technicznych, prawnych i redakcyjnych, aktywnych praw oraz profilu PL, web, VOD, AVOD. Identyfikator praw odnosi się do bieżącego tytułu.

| Profil praw                                 | Decyzja                                                                                                                                                                                                     |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pp/<tytuł>/eme`                            | Wymagana sprawdzona paczka szyfrowana. Edge sprawdza profil przy otwarciu, odnowieniu, wydaniu licencji i każdym odczycie, także z pamięci podręcznej. Bez dostępu do źródłowego wideo przez `media/asset`. |
| `pp/<tytuł>/license`                        | Starszy syntetyczny przykład redakcyjny. Dostęp do jawnego wideo przez `media/asset` wymaga klucza publikacji. Nie trafia do odtwarzacza chronionego.                                                       |
| Inny profil lub źródło inne niż syntetyczne | Odmowa publikacji i dostępu do materiału.                                                                                                                                                                   |

Profil redakcyjny nie stanowi zgody na dystrybucję bez DRM. Materiały obu profili muszą być rozłączne. Kontrola identyfikatora praw jednej wersji nie dowodzi rozłączności źródeł.

## Awaria licencji i wznowienie

Po instalacji zależności, Chromium dla Playwright, FFmpeg z libx264 i zweryfikowanego packagera wykonaj w katalogu repozytorium

```sh
node --import tsx --test tests/abr-controller.test.ts tests/vod.test.ts
SHAKA_PACKAGER="$PWD/.local/packager" node --import tsx tests/vod-browser.mjs
```

Próba tworzy tymczasowy syntetyczny film H.264 o długości 32 s. Używa rzeczywistych modułów Vod, RxPlayer, VodEdge i szyfrowania CENC. Playwright zastępuje transport HTTP, katalog, zapis historii i źródło uprawnień. Awaria 503 blokuje pierwszą licencję. Wymagane są komunikat błędu, zamknięcie sesji, zero klatek i brak żądań poza listą dozwolonych zasobów. Następnie dwa odrębne konteksty Chromium odtwarzają film i wznawiają go po zapisie w 21. sekundzie. Czas pierwszej prezentowanej klatki po wznowieniu musi być w granicy jednego segmentu (2 s). Weryfikacja obejmuje jedną ścieżkę wideo. Nie sprawdza trwałości historii w Oracle, synchronizacji audio, adaptacji pasma ani działania na dwóch fizycznych urządzeniach.

## Zmiana pasma i synchronizacja

Tryb `--tracks` wymaga dodatkowo bwrap i FFmpeg z libvpx-vp9. Z katalogu repozytorium wykonaj

```sh
SHAKA_PACKAGER="$PWD/.local/packager" node --import tsx tests/vod-browser.mjs --tracks
```

Dla nowego syntetycznego źródła 960 × 540, 24 kl./s, 24 s, test uruchamia lokalny enkoder ABR i szyfrowanie. Playwright opóźnia odpowiedzi proporcjonalnie do liczby bajtów w segmencie wideo. Pierwsze dwa żądania mają limit 0,8 Mb/s, kolejne 20 Mb/s. Wymagana jest zmiana prezentowanych klatek z 360p na 540p. Symulacja obejmuje wyłącznie dostarczenie segmentów wideo, bez kształtowania całego łącza.

Test sprawdza dekodowanie audio w Chromium oraz maksymalne przesunięcie początku 12 fragmentów dla każdej z trzech ścieżek AAC względem wideo bez klatek B. Używa znaczników tfdt i skali czasu mdhd w paczce CENC. Limit wynosi 100 ms. Aktywacja i zniknięcie polskiego napisu w odtwarzaczu mają mieścić się w granicy 250 ms względem prezentowanych klatek przy 0 i 2 s. Próba nie mierzy dźwięku z głośników, synchronizacji mowy z ruchem ust ani czasu wyświetlenia pikseli na fizycznym ekranie.

Shaka z szablonem segmentów wymaga opcji `--generate_static_live_mpd` dla VOD. Dynamiczny manifest powodował start 24-sekundowego filmu w 14. sekundzie. Nowe paczki muszą mieć manifest statyczny. Odczyt dynamicznego manifestu z dysku kończy się błędem `VOD_STATIC` przed zapisaniem go w pamięci podręcznej. Ta sama kontrola blokuje ponowną publikację starej paczki. Nie nadpisuj istniejących wydań ani kluczy. Do próby użyj nowego syntetycznego źródła w odizolowanym katalogu.

W profilu testowym Shaka opcja `--clear_lead=0` wymusza szyfrowanie od pierwszego segmentu. Domyślne 5 s pozostawiało początek filmu dostępny przed wydaniem licencji. Kontrola paczki i odczyt segmentu wymagają w każdym fragmencie danych szyfrowania `senc` dla liczby próbek wskazanej w `trun`. Jest to kontrola struktury dla jednego fragmentu i jednej ścieżki na segment w tym profilu, a nie pełny walidator CENC. Test awarii opóźnia odpowiedź 503 o 500 ms, żeby odtwarzacz miał czas przetworzyć pobrane segmenty.

## Zmiana klucza podczas odtwarzania

Przygotuj zależności jak do próby awarii licencji. Wykonaj

```sh
SHAKA_PACKAGER="$PWD/.local/packager" node --import tsx tests/vod-browser.mjs --rotation
```

Tryb tworzy jeden syntetyczny film 8 s. Shaka szyfruje dwie kolejne części osobnymi losowymi kluczami od pierwszego segmentu. Adapter testowy składa jeden statyczny manifest DASH z okresami 0–4 i 4–8 s. Dozwolone identyfikatory kluczy wynikają z przygotowanych paczek tego wydania. Edge przyjmuje pojedynczy identyfikator Clear Key, wybiera klucz w obrębie wydania i weryfikuje identyfikator odpowiedzi oraz aktualne uprawnienia przed wysłaniem licencji.

- Pierwszy kontekst Chromium odtwarza materiał w jednej sesji. Adapter wstrzymuje obsługę drugiego żądania licencji do prezentacji klatki po 2 s, odnawia sesję i wydaje licencję. Wymagana jest prezentacja klatki po 5 s oraz zamknięcie sesji po powrocie do katalogu.
- Drugi kontekst korzysta z tego samego wydania i ciepłej pamięci podręcznej. Przed drugą licencją adapter wycofuje prawa. Sprawdza odmowę odnowienia, otwarcia nowej sesji, dostępu do manifestu i pierwszego segmentu oraz wydania obu licencji. Odtwarzacz ma pokazać błąd i zamknąć sesję bez klatki z drugiego okresu. Łącznie obie próby czytają manifest i pierwszy segment z magazynu po jednym razie.

Próba obejmuje RxPlayer, Chromium EME, Clear Key i lokalny VodEdge. Routing Playwright zastępuje transport HTTP oraz stan publikacji i historii. Odnowienie wywołuje adapter, bez oczekiwania na minutowy zegar odtwarzacza. Montaż wielu okresów i wybór klucza z dwóch paczek dotyczą tylko tej próby. Standardowa ścieżka publikacji nadal używa jednego klucza na materiał. Test nie potwierdza komercyjnego DRM, SPEKE ani odebrania już wydanego klucza.
