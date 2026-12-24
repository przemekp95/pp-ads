# I.1 · Lokalne kontrakty wymiany mediów

Dwa syntetyczne profile o wspólnym formacie. Propozycja do prób, bez deklaracji zgodności z dostawcami. Moduł `apps/api/media/exchange.ts` przetwarza JSON i mapę bajtów. Ścieżki HTTP i lokalizacje plików poniżej opisują proponowany transport. Nie uruchomiono usług.

| Profil i schema | REST import PUT i eksport GET | Manifest do importu i eksportu | Klucz tytułu w bibliotece |
| --- | --- | --- | --- |
| A/1 | /v1/A/{publisher}/titles/{id} | A/{publisher}/{id}/manifest.json | A_{id} |
| B/1 | /v1/B/{publisher}/titles/{id} | B/{publisher}/{id}/manifest.json | B_{id} |

W obu profilach JSON UTF-8 application/json do 65 536 bajtów. Do PUT najpierw przygotować obiekty w izolowanym obszarze sesji. GET udostępnia manifest i wymaga oddzielnego pobrania obiektów. Proponowana ścieżka obiektu to ścieżka REST tytułu z końcówką `/files/{leaf}` lub plik `files/{leaf}` obok manifestu. Przy imporcie plikowym manifest dostarczyć ostatni. Transport ma sprawdzić dostęp, zgodność ID z trasą, jednoznaczność kluczy JSON i limity przed buforowaniem. Dostawca i wydawca pochodzą z konfiguracji sesji. Błędne dane odrzucić w całości (422), przekroczenie limitu 413, konflikt 409. Nowa wersja wymaga jawnego mapowania.

## Pola i obieg

- Dokładnie cztery pola manifestu. `schema` z tabeli, `publisher`, `id` tytułu oraz `data` zgodne z [MediaDraft](../apps/api/media/index.ts). Segmenty ID zawierają 1–64 litery ASCII, cyfry, podkreślenia lub łączniki. Tytuł i końcówka ID serii mają maksymalnie 62 znaki przed dodaniem prefiksu. Prefiksy A_ i B_ zarezerwować dla importów.
- Obowiązkowe name, source, artwork, tracks, rights i bundle. Opcjonalne episode zawiera series w formacie publisher/seria oraz dodatni numer number. Identyfikatory składników to publisher/id/leaf. Import dodaje prefiks do tytułu i serii, aktualizuje wszystkie referencje. Eksport usuwa wyłącznie właściwy prefiks.
- Każdy plik ma id, origin (opis pochodzenia bez pobierania URL) i sha256 zapisany małym hex. Zarówno receive, jak i send wymagają mapy plików pod **zewnętrznymi** ID w obrębie jednej paczki. Dokładnie jeden obiekt na plik, od 1 bajtu do 16 MiB w profilu syntetycznym. Suma liczona z bajtów. Przed większymi materiałami potrzebny odczyt strumieniowy.
- Do 100 ścieżek audio lub subtitle. Każda wskazuje source.id i podaje language w ograniczonym formacie 2–3 małych liter oraz opcjonalnego regionu po łączniku (np. pl-PL). Kontrola składni bez słownika. bundle.files wymienia każdy plik raz, bundle.rights wskazuje rights.id. Okno praw od from włącznie do until wyłącznie, dni UTC YYYY-MM-DD, territory dwie wielkie litery.
- W obu kierunkach zachowujemy wszystkie uzgodnione pola i kolejność tablic. Nie przenosimy lokalnego numeru rewizji, autora, czasu zapisu ani formatowania JSON. Nieznane pola odrzucamy. Testy `tests/exchange.test.ts` porównują pełny dokument po eksporcie oraz differences po ponownym imporcie (oczekiwano pustej listy).
- reconcile porównuje ten sam tytuł i wydawcę. Zmiany poza prawami zwraca w editorial do ręcznej decyzji. Obowiązuje wyłącznie przecięcie praw access, null blokuje emisję. Wynik należy zastosować również podczas oczekiwania na redakcję. Funkcja nie publikuje ani nie utrwala decyzji. Zapis zdarzeń, obsługa powtórzeń i odbiór z partnerami pozostają w I.2–I.4.
