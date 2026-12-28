# #37 • Odtwarzanie DASH w profilu sieciowym Chromium

[Próba funkcjonalna](../tests/dash-network.mjs) uruchamia komponent DashPlayer z RxPlayer w oddzielnym procesie Chromium. Serwer HTTP nasłuchuje na losowym porcie adresu 127.0.0.1. Zwraca syntetyczny film Orbita z `scripts/media.sh`, VMAP oraz odpowiedzi o braku reklamy dla trzech przerw. Test wymaga wszystkich trzech decyzji i pobrania pliku inicjalizacyjnego oraz 45 segmentów. Przeglądarka pobiera odpowiedzi bez przechwytywania żądań przez Playwright. Cache jest wyłączony.

CDP ustawia opóźnienie 50 ms oraz 2 500 000 bajtów na sekundę w każdym kierunku. To emulacja w Chromium. Nie ma gwarancji rzeczywistego RTT w sieci operatora. Kontrola czasu pobrania MPD odrzuca wynik poniżej 45 ms.

[Pomiar](../tests/dash-network-model.mjs) zaczyna się przy aktywacji przycisku Enterem. Pierwszą klatkę zgłasza `requestVideoFrameCallback` na odtwarzanym filmie. Po niej oczekiwanie od zdarzenia `waiting` do `playing`, pauzy albo końca liczy się do udziału buforowania. Przerwa na decyzję w środku filmu pozostaje osobną pauzą. Mianownik obejmuje czas od pierwszej klatki do końca po odjęciu pauz. Test odrzuca przewijanie, zmianę tempa odtwarzania i błąd filmu. Przed pierwszą klatką RxPlayer może inicjalizować tempo od zera. Wartości są zapisane w polu `rates`.

Po przygotowaniu zależności, Chromium Playwright i plików z `npm run media` wykonaj

```sh
node --test tests/dash-network.test.mjs
node --import tsx tests/dash-network.mjs
```

Jeśli wcześniej wygenerowano ten sam zestaw w innym katalogu, podaj katalog z `film.mpd` jako argument ostatniego polecenia. Wyniki trafiają do prywatnego katalogu `.local/dash-network-*/playback.json`.

## Wynik lokalny

Na bazie `b35f122` z nowym testem, Linux, Node 24.22.3 i Chromium 161.0.8219.4 w trybie bez okna. Wykorzystano istniejący syntetyczny film z katalogu `../pp-ads-avod35next/.local/media/dash`. Skrypt generujący materiał ma w obu wersjach taką samą sumę SHA-256. Pierwszy pomiar odrzucał każde zdarzenie zmiany prędkości, również przed pierwszą klatką. Po dodaniu odczytu prędkości zarejestrowano inicjalizację 0 → 1 przed rozpoczęciem odtwarzania. Właściwa próba w `dash-network-sN3QGs` dała następujące wyniki.

| Miara                          |       Wynik |
| ------------------------------ | ----------: |
| Pobranie MPD                   |       53 ms |
| Start do pierwszej klatki      |    347,4 ms |
| Czas aktywny                   | 89 969,7 ms |
| Pauzy odtwarzacza              |    111,8 ms |
| Buforowanie po starcie         |   0 ms (0%) |
| Zaobserwowane klatki           |        2159 |
| Czas medialny ostatniej klatki |    89,958 s |
| Inicjalizacja i segmenty filmu |       46/46 |
| Decyzje bez reklamy            |         3/3 |

## Granice próby

Pojedynczy przebieg pozwala sprawdzić progi 3 s i 1% dla tej sesji. Nie potwierdza p95, skuteczności startu 99,5% ani zgodności WCAG. Materiał zawiera jedną reprezentację VP9 540p bez dźwięku. Poza zakresem są skutki utraty pakietów, odtwarzanie reklam, księgowanie, DRM, ABR i fizyczne urządzenia. Obsługę klawiatury i dostępność przerwy reklamowej opisuje [osobny test](dash-access.md).
