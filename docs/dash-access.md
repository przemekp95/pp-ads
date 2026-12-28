# MPEG-DASH na komputerze • klawiatura i przerwa w dostawie obrazu

Lokalna próba [#37](https://github.com/przemekp95/pp-ads/issues/37) korzysta z kompilacji PP Stream, strony `#dash`, RxPlayer i syntetycznego filmu Orbita. W dwóch kolejnych próbach w Chromium 161.0.8219.4 na Linuksie (1280 × 800, bez okna, Node 24.22.3) test przeszedł cały opisany scenariusz. Baza kodu to `7ba6c2a33ef00c478449bec528c87ccfbfa9e0b4` z lokalnymi zmianami odtwarzacza.

## Przebieg i wynik

1. Tab doprowadził do przycisku „Rozpocznij seans”. Enter uruchomił odtwarzanie. Fokus przeszedł na wideo „Reklama”, a obszar `aria-live="polite"` pokazał „Reklama”.
2. Spacja zatrzymała spot, a link „Otwórz reklamę” zniknął. Kolejna spacja wznowiła spot i przywróciła link. Po wznowieniu test przyspieszył spot trzykrotnie. Fokus przeszedł na „Orbita · MPEG-DASH”, a komunikat zmienił się na „Film · Orbita”.
3. Test wstrzymał odpowiedź na żądanie drugiego segmentu do zdarzenia `waiting` po rozpoczęciu filmu. W obu próbach ostatnia zaobserwowana klatka miała czas medialny 1,958 s. To pozycja w filmie, nie czas oczekiwania. Po dostarczeniu segmentu przeglądarka zaprezentowała klatkę po 2,5 s filmu i fokus pozostał na wideo.
4. Spacja zatrzymała i ponownie uruchomiła film. Test potwierdził prezentację klatki ponad sekundę za pozycją pauzy. Zarejestrowano po jednym żądaniu przerwy i potwierdzenia spotu na próbę.

## Powtórzenie

Po przygotowaniu zależności, lokalnego Chromium Playwright oraz syntetycznych plików z `scripts/media.sh` użyj kompilacji w `.local/dash-web`. Jeśli jej brakuje, z katalogu repozytorium wykonaj `node_modules/.bin/vite build apps/admin --outDir ../../.local/dash-web`. Uruchom test z obsługą importów TypeScript.

```sh
node --import tsx tests/dash-access.mjs
```

| Plik z próby      | SHA-256                                                          |
| ----------------- | ---------------------------------------------------------------- |
| index-Bw4tEyPG.js | 11bc5f620ff241999741f8b77a98b82c3aaceaad9f0fcacb2960c550afd272e6 |
| rx-DD84maHl.js    | 73f1dc21c3734b7012c24690da18601a248ed4b15000e9194cc3be9dd0de9877 |
| film.mpd          | 2d9defc4f1b53a1f092d38fa082ef03b96e17f872b90e7d3eb558e67e7974cdb |

## Granice wyniku

Playwright przechwytuje ruch strony, podaje lokalne pliki i symuluje odpowiedzi API, w tym VMAP, VAST i potwierdzenia. Pozostałe żądania są blokowane. Próba nie sprawdza księgowania. Film zawiera jedną reprezentację VP9 bez audio. Zatrzymanie pojedynczego segmentu nie mierzy ABR, utraty pakietów, parametrów 20 Mb/s i RTT 50 ms, p95 startu ani udziału buforowania.

Sprawdzono nazwy, komunikaty i fokus w DOM. Do odbioru pozostają m.in. czytnik ekranu, widoczność fokusu, pełny audyt WCAG 2.2 AA, napisy, audio, pełny ekran, rotacja, tokeny, pilot, urządzenia fizyczne, pozostałe przeglądarki i nagrania U4.
