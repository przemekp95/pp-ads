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
