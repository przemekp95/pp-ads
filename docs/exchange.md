# I.1 · Lokalne kontrakty wymiany mediów

Dwa syntetyczne profile o wspólnym formacie. Propozycja do prób, bez deklaracji zgodności z dostawcami. Moduł `apps/api/media/exchange.ts` przetwarza JSON i mapę bajtów. Ścieżki HTTP i lokalizacje plików poniżej opisują proponowany transport. Lokalny Hub udostępnia wyłącznie podgląd tych mapowań pod adresem `POST /v1/preview/{provider}/{publisher}`. Nie łączy się w tej próbie z dostawcami.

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
- W obu kierunkach zachowujemy wszystkie uzgodnione pola i kolejność tablic. Nie przenosimy lokalnego numeru rewizji, autora, czasu zapisu ani formatowania JSON. Nieznane i powtórzone pola odrzucamy, także gdy druga nazwa klucza zawiera równoważne sekwencje Unicode. Maksymalna głębokość obiektów i tablic wynosi 4 (manifest → data → tracks → ścieżka). Testy `tests/exchange.test.ts` porównują pełny dokument po eksporcie oraz differences po ponownym imporcie (oczekiwano pustej listy).
- reconcile porównuje ten sam tytuł i wydawcę. Zmiany poza prawami zwraca w editorial do ręcznej decyzji. Obowiązuje wyłącznie przecięcie praw access, null blokuje emisję. Wynik należy zastosować również podczas oczekiwania na redakcję. Funkcja nie publikuje ani nie utrwala decyzji. Zapis zdarzeń, obsługa powtórzeń i odbiór z partnerami pozostają w I.2–I.4.

## Odtworzenie odbioru I.1

Po `npm ci` uruchom `node_modules/.bin/tsx --test tests/exchange.test.ts`, następnie `./.codex/verify` z wolnym portem 18093. Bramka buduje lokalny Hub i uruchamia [test HTTP](../tests/hub-live.mjs). Dla każdego profilu test porównuje wynik importu ze wzorcem, wszystkie pola eksportu z wejściem, a ponowny import przez Hub z pierwszą wersją. Pliki syntetyczne podlegają kontroli sum w TypeScript. Do podglądu Java trafia sam manifest.

| Kontrakt | Wejście i wzorzec importu | Oczekiwany klucz | Różnice po eksporcie i ponownym imporcie |
| --- | --- | --- | --- |
| A/1 | [wejście A](../apps/hub/src/test/resources/A-input.json) · [wzorzec A](../apps/hub/src/test/resources/A-expected.json) | pp/A_film | `[]` |
| B/1 | [wejście B](../apps/hub/src/test/resources/B-input.json) · [wzorzec B](../apps/hub/src/test/resources/B-expected.json) | pp/B_film | `[]` |

Próba obejmuje kontrakty I.1. Osobno pozostają obsługa zdarzeń i ponowień, próba po 10 tys. komunikatów z błędami na adapter, uzgodnienie po replay oraz protokoły rzeczywistych dostawców z eksportem (I.2–I.4).
