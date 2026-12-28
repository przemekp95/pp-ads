# Ochrona materiałów syntetycznych w S1

Lokalny profil web PL z identyfikatorem praw `pp/<tytuł>/eme` wymaga szyfrowania DASH CENC i tymczasowej licencji Clear Key. Nie publikuj w nim materiałów z publicznego demo. Używaj osobnych syntetycznych źródeł. Testowe HLS służy wyłącznie do walidacji wewnętrznej. Odtwarzacz VOD nie przechodzi na jawny HLS ani plik źródłowy.

## Opcje prób bez zakupu · 28 grudnia 2026

Przegląd publicznej dokumentacji. Nie utworzono kont, nie kontaktowano się z dostawcami i nie wysłano żadnych żądań licencji do zewnętrznych usług.

- **Clear Key.** Dostępne lokalnie bez umowy z dostawcą DRM. [Specyfikacja EME](https://www.w3.org/TR/encrypted-media/#clear-key) przewiduje jawne klucze w odpowiedzi. Wybór do weryfikacji sesji, rotacji i awarii na własnych materiałach syntetycznych. Profil nie spełnia wymogu komercyjnego DRM.
- **PlayReady.** [Microsoft udostępnia bezpłatne materiały do testów](https://learn.microsoft.com/en-us/playready/advanced/testcontent/playready-test-content) i [publiczny serwer próbny](https://learn.microsoft.com/en-us/playready/overview/test-server) również dla podmiotów bez licencji. Kandydat do próby na zgodnym urządzeniu po dopuszczeniu ruchu zewnętrznego. Publiczne licencje nie sprawdzą reguł autoryzacji PP. Nie przekazuj kluczy ani materiałów PP.
- **Widevine.** [Google opisuje bezpłatne korzystanie z Widevine i dwa środowiska usługi](https://developers.google.com/widevine/drm/overview). Wymaga umowy, poświadczeń organizacji i pośrednika egzekwującego reguły dostępu. [Samouczek projektu Shaka Player](https://github.com/shaka-project/shaka-player/blob/main/docs/tutorials/license-server-auth.md) opisuje próbę na materiale demonstracyjnym. Nie potwierdzono dostępu PP do środowiska Test ani kosztów własnego pośrednika.
- **FairPlay Streaming.** [Apple opisuje SDK serwera, klucze deweloperskie i próbki dla HLS](https://developer.apple.com/streaming/fps/). Nie potwierdzono bezpłatnego dostępu PP do kompletnego testu na urządzeniu. Zgoda na poświadczenia produkcyjne wymaga wniosku właściciela konta Apple Developer Program. Nie testowano FairPlay.
- **SPEKE.** [Specyfikacja AWS](https://docs.aws.amazon.com/speke/latest/documentation/speke-api-specification.html) opisuje wymianę kluczy między modułem szyfrującym a dostawcą kluczy. Test licencji klienta nie sprawdza tej integracji. Brak wybranego dostawcy i potwierdzonego bezpłatnego środowiska.

Na hoście próby `ffmpeg -version` wskazał 8.0.1-3ubuntu2, a `ffmpeg -buildconf` zawierał `--enable-gpl` i `--enable-libx264`. [FFmpeg opisuje skutki wyboru komponentów GPL](https://ffmpeg.org/doxygen/trunk/md_LICENSE.html). To identyfikacja lokalnej konfiguracji. Przed dystrybucją nadal wymagane są ocena konkretnego artefaktu i praw do kodeków oraz decyzja właściciela praw o profilu ochrony. Nie udzielono zgody na sam podpisany URL.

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
| `pp/<tytuł>/eme-rotate`                     | Dwa okresy Clear Key dla lokalnego źródła 8 s. Wymaga obu paczek i ponownej walidacji przy otwarciu oraz odnowieniu. Brak dostępu do pliku źródłowego.                                                      |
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

Wariant opcjonalny dla procesu lokalnego (`PP_PROFILE=local`, bez `PP_BIND_POD=1`). Dla przyjętego syntetycznego źródła VP9 24 kl./s o długości dokładnie 8 s administrator wywołuje `POST /api/v1/media/abr` z identyfikatorem ingestu w polu `id` i `rotation: true`. Zlecenie przygotowuje zwykłą paczkę oraz dwa dodatkowe okresy ze źródła o tym samym skrócie SHA-256. Każdy okres ma osobną przestrzeń ścieżek i losową parę KID oraz klucz. Ponowienie zachowuje już przygotowane klucze.

W wersji redakcyjnej wybierz `pp/<tytuł>/eme-rotate` zarówno w `rights.id`, jak i w `bundle.rights`. Publikacja po standardowych zgodach weryfikuje sumy i odrębność kluczy. Brak drugiej paczki blokuje wydanie. Profil `eme` nadal korzysta z jednego klucza. Zmiana profilu unieważnia dotychczasową sesję. Pamięć podręczna rozróżnia profile. W obu profilach serwer po odczycie z dysku sprawdza sumę manifestu, inicjalizacji, segmentu i pliku klucza względem prywatnego indeksu paczki. To kontrola spójności przy założeniu zaufanego indeksu. Przy odczycie z pamięci podręcznej sprawdza ponownie prawa. Otwarcie i odnowienie ponownie sprawdzają obie paczki i prawa. Koszt tych kontroli rośnie z rozmiarem materiału.

Przygotuj zależności jak do próby awarii licencji. Wykonaj

```sh
SHAKA_PACKAGER="$PWD/.local/packager" node --import tsx tests/vod-browser.mjs --rotation
```

Tryb tworzy jeden syntetyczny film 8 s. Shaka szyfruje dwie kolejne części osobnymi losowymi kluczami od pierwszego segmentu. Moduł `vod-rotation.ts` składa jeden statyczny manifest DASH z okresami 0–4 i 4–8 s. Dozwolone identyfikatory kluczy wynikają z przygotowanych paczek tego wydania. Edge przyjmuje pojedynczy identyfikator Clear Key, wybiera klucz w obrębie wydania i weryfikuje identyfikator odpowiedzi oraz aktualne uprawnienia przed wysłaniem licencji.

- W pierwszym kontekście Chromium test tymczasowo usuwa z oczekiwanej ścieżki plik drugiego klucza w prywatnej paczce. Po pierwszej klatce i odnowieniu kolejna licencja i ponowne odnowienie muszą zgłosić niedostępność (503). Odtwarzacz zamyka sesję przed prezentacją drugiego okresu. Test przywraca plik w bloku `finally`.
- Drugi kontekst po przywróceniu klucza odtwarza materiał w jednej sesji. Adapter wstrzymuje obsługę drugiego żądania licencji do prezentacji klatki po 2 s, odnawia sesję i wydaje licencję. Wymagana jest prezentacja klatki po 5 s oraz zamknięcie sesji po powrocie do katalogu.
- Trzeci kontekst korzysta z tego samego wydania i ciepłej pamięci podręcznej. Przed drugą licencją adapter wycofuje prawa. Sprawdza odmowę odnowienia, otwarcia nowej sesji, dostępu do manifestu i pierwszego segmentu oraz wydania obu licencji. Odtwarzacz ma pokazać błąd i zamknąć sesję bez klatki z drugiego okresu. Łącznie trzy próby wykazują po jednym chybieniu pamięci podręcznej Edge dla manifestu i pierwszego segmentu. Kontrola integralności wykonuje dodatkowe odczyty.

Próba obejmuje RxPlayer, Chromium EME, Clear Key i lokalny VodEdge. Routing Playwright zastępuje transport HTTP oraz stan publikacji i historii. Odnowienie wywołuje adapter, bez oczekiwania na minutowy zegar odtwarzacza. Próba korzysta z kolejki ABR, walidatora publikacji i kodu wydającego oba okresy. Sprawdza odmowę przy braku paczek, uszkodzeniu inicjalizacji i żądaniu KID z wersji jednokluczowej. Nie uruchamia Oracle ani kontrolerów HTTP. Oczekiwanie do 2 s jest własnością próby. Serwer nie blokuje wcześniejszego pobrania drugiej licencji przez uprawnionego klienta. Test nie potwierdza komercyjnego DRM, SPEKE ani odebrania już wydanego klucza.

## Kontrolery HTTP i jednorazowa baza

Po sprawdzeniu zasad współbieżności Oracle i zapewnieniu zasobów dla współdzielonej rezerwacji wykonaj z katalogu repozytorium

```sh
SHAKA_PACKAGER="$PWD/.local/packager" node --import tsx tests/vod-rotation-oracle.mjs
```

Scenariusz tworzy własny syntetyczny film i okładkę w katalogu tymczasowym. Używa serwera Stream na pętli lokalnej oraz puli jednorazowego Oracle Free podłączonej w miejsce puli mediów. Przechodzi przez ingest, ABR i trzy zgody. Przy zwykłej paczce próba publikacji profilu rotowanego ma zwrócić 409. Edytor nie może uruchomić pakowania. Po przygotowaniu obu okresów przez administratora test wymaga publikacji, pozycji w katalogu, odmowy wydania źródła, odnowienia i obu licencji oddzielnie. Po wycofaniu sprawdza odmowy nowej sesji, odnowienia, odczytów z pamięci podręcznej i obu licencji. Nie uruchamia odtwarzacza. Obraz i zachowanie EME sprawdza osobna próba Chromium.

W lokalnej próbie na bazie `b35f122` z profilem rotowanym serwer zwrócił 409 dla pakietu bez wymaganych okresów. Po przygotowaniu obu okresów publikacja, odnowienie i wydanie obu kluczy przeszły. Po wycofaniu wszystkie badane odczyty zostały odrzucone. To lokalny profil Clear Key bez potwierdzenia licencji komercyjnego DRM.

## Wynik lokalny po rozszerzeniu #23

Na bazie `bd601ac` z lokalnymi zmianami w `test/accept146`, 28 grudnia 2026, Chromium 161.0.8219.4 i Shaka Packager 3.9.3. Wariant rotowany zatrzymał się na 2,041666 s przy awarii drugiego klucza. Po przywróceniu klucza kolejna sesja osiągnęła 5,041666 s. Przy wycofaniu praw ostatnia zaobserwowana klatka przypadała na 2,041666 s. W osobnej próbie 503 przy pierwszej licencji nie wyświetlono żadnej klatki. Po przywróceniu dostępności odtwarzanie wznowiono od 21 s.

Z ustawionym `SHAKA_PACKAGER` polecenie `node --import tsx --test tests/abr-key.test.ts tests/vod.test.ts tests/abr-integration.ts` przeszło 12/12. W profilu jednokluczowym potwierdzono odmowę po zmianie statycznego manifestu, inicjalizacji lub klucza oraz udany odczyt po przywróceniu zatwierdzonych bajtów. W tej serii nie uruchamiano Oracle ani komercyjnego DRM.
