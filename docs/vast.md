# A2.1 • profil XML dla syntetycznej Orbity

Moduł `packages/contracts/vast.ts` udostępnia generator i parser dla jednej, ściśle określonej serializacji PP. Wzorce to [specyfikacja VAST 4.3](https://github.com/InteractiveAdvertisingBureau/vast/blob/master/VAST_4.3_spec.md) oraz [schemat VMAP](https://github.com/InteractiveAdvertisingBureau/vmap/blob/master/xsd/vmap.xsd). Dla planu VMAP 1.0.1 atrybut version ma wartość 1.0. Brak AdSource pozostawia wybór źródła odtwarzaczowi.

- `vastXml(origin, token)` generuje InLine dla lokalnego spotu 10 s, WebM 960×540. Podaj zaufane origin z konfiguracji i UUID rezerwacji. `parseVast(xml, location.origin)` zwraca token, adres medium, impression, tracking, error, clickThrough, clickTracking i durationSeconds. Nie pobiera zasobów. Adresy /api/events to kontrakt, obsługa przez backend wymaga oddzielnej integracji.
- `vmapXml(45, 90)` opisuje start, 45. sekundę i koniec 90-sekundowej Orbity. `parseVmap(xml, 90).midSeconds` zwraca 45. Dozwolone są całe sekundy wewnątrz filmu o długości poniżej doby.
- Parser przyjmuje wyłącznie dokładny wynik generatora. Najpierw ogranicza rozmiar i wyłuskuje UUID lub czas, potem porównuje cały tekst z odtworzonym wzorcem i dopiero wtedy uruchamia DOMParser. Inna kolejność atrybutów lub dodatkowe odstępy też powodują odmowę. Przy błędzie pomiń reklamę. Sprawdzenie struktury nie uwierzytelnia wystawcy ani nie potwierdza istnienia rezerwacji.

## Raport lokalny

`node tests/vast.mjs` w Chromium 161.0.8219.4 przeszedł dla obu dokumentów. Odrzucono 17 przypadków obejmujących m.in. Wrapper, dodatkowy plik interaktywny, zewnętrzną encję, obcy adres, błędne zdarzenie, duplikaty oraz offset poza filmem. Przechwycono 0 żądań podczas walidacji. Test nie korzysta z Oracle.

Dodatkowo xmllint --nonet zaakceptował przykład VAST w [XSD 4.2](https://github.com/InteractiveAdvertisingBureau/vast/blob/master/VAST_4.2_schema.xsd). To tylko kontrola pomocnicza starszego schematu. Walidacja niezależnym XSD VMAP pozostała otwarta. Import vast3_draft.xsd wymaga deklaracji VAST w przestrzeni http://www.iab.net/videosuite/vast, której nie rozwiązał dostępny schemat VAST 3.0. Brakuje potwierdzenia pełnej zgodności, integracji ze ścieżką odtwarzacza oraz odbioru z biblioteką mediów M.
