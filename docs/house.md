# Kampanie własne PP Ads • A1.1

[OpenAPI 3.1](openapi.json) opisuje lokalne API pod `/api/v1/campaigns`. Używaj materiałów syntetycznych. Zapis parametrów kampanii nie stanowi dowodu emisji ani naliczenia.

W każdym żądaniu, również przy pobieraniu spotu, podaj `Authorization: Bearer <token>`. Serwer rozpoznaje rolę po lokalnym tokenie. W panelu wklej go na czas pracy i przechowuj tylko w pamięci. Nie umieszczaj go w adresie, logach ani zgłoszeniach. Do diagnostyki zapisz czas, operację, status HTTP i zwrócony przez serwer `X-Request-Id` (nowy UUID dla żądania). Ten identyfikator nie chroni przed powtórzeniem zapisu.

## Przebieg

Autor tworzy szkic przez `POST` na adres kolekcji. Przykładowe kompletne ciało `application/json` dla utworzenia i edycji:

```json
{
  "name": "Kampania testowa",
  "publisher": "PP Stream",
  "placement": "pre-roll",
  "category": "sport",
  "content": "film",
  "start": "2030-01-01T00:00:00.000Z",
  "end": "2030-02-01T00:00:00.000Z",
  "priority": 10,
  "cpm": 2000,
  "budget": 1000000,
  "daily": 40000,
  "pace": "even",
  "cap": 1,
  "url": "https://pp.example/spot"
}
```

Podaj początek wcześniejszy niż koniec, w UTC z milisekundami. Adres w domenie `pp.example` jest lokalnym przykładem. CPM 2000 groszy oznacza 20 zł za tysiąc emisji. Jedna kosztuje 20 000 mikroPLN. Limit dzienny musi pokryć co najmniej jedną i mieścić się w budżecie całkowitym. Oba limity wpisuj w mikroPLN. Wybierz tempo równomierne (`even`) lub szybkie (`fast`).

Każdy udany POST zwraca 201 i zapisany obiekt. Do kolejnych zmian używaj adresu `/{id}/operacja` względem kolekcji oraz nagłówka `If-Match: "1"`, podstawiając bieżące pole `version` w podwójnych cudzysłowach. Po każdej zmianie pobierz numer z odpowiedzi. Poza edycją i przesłaniem spotu operacje na istniejącej kampanii nie wymagają ciała.

| POST    | Rola                     | Stan wejściowy            | Wynik                                                |
| ------- | ------------------------ | ------------------------- | ---------------------------------------------------- |
| edit    | autor                    | draft, paused             | draft, ponowna akceptacja po pauzie, zastąpienie pól z zachowaniem spotu           |
| spot    | autor                    | draft                     | draft, surowe ciało video/webm, VP9, 10 s, do 10 MiB |
| approve | recenzent inny niż autor | draft ze spotem           | approved                                             |
| start   | autor                    | approved, paused          | running, również dla przyszłego terminu              |
| pause   | autor                    | running                   | paused                                               |
| end     | autor                    | approved, running, paused | ended, stan końcowy                                  |

GET kolekcji zwraca tablicę od najnowszych kampanii. GET `/{id}` zwraca bieżący stan, GET `/{id}/spot` plik WebM, a GET `/{id}/history` tablicę wersji od najnowszej. Porównaj `author` (twórca), `actor` (wykonawca zmiany), `updated` i `version`. Obie listy przyjmują `?offset=0&limit=20` (wartości domyślne, maksymalnie 50 rekordów). Przy równoległych zmianach strony wyznaczane przez offset mogą się przesunąć. Panel przekazuje w `after` identyfikator ostatniej kampanii lub numer ostatniej wersji dla historii. Przy zmianie filtrów zacznij od pierwszej strony. Nie łącz kursora z niezerowym offsetem.

## Błędy i ponowienia

- 400 — popraw pola, parametry lub brakujący albo niepoprawny If-Match.
- 401 — sprawdź token. Przy 403 sprawdź rolę i rozdzielenie autorstwa od zatwierdzania.
- 404 — sprawdź identyfikator i dostępność spotu. Przy 413 zmniejsz plik.
- 409 — odczytaj aktualny stan i historię. Porównaj zmiany przed świadomym ponowieniem z aktualną wersją.
- Przy 5xx lub utracie odpowiedzi ponów GET z rosnącym odstępem, maksymalnie dwa razy. Nie ponawiaj POST automatycznie. Brak klucza idempotencji w A1.1. Po niepewnym utworzeniu sprawdź listę, po innych operacjach stan i historię. Jeśli wynik pozostaje niejasny, przerwij zapis i zgłoś problem.

## Wycofywanie wersji

W v1 dodawaj tylko zgodne rozszerzenia. Klient powinien tolerować nowe opcjonalne pola odpowiedzi. Zmiany niezgodne kieruj do v2. Proponowany okres równoległego wsparcia wynosi co najmniej 90 dni od publikacji następcy i instrukcji migracji. Oznacz wycofywane operacje jako `deprecated` w OpenAPI, podaj datę wyłączenia i sprawdź migrację panelu oraz pozostałych odbiorców przed usunięciem v1.

W profilu demonstracyjnym użyj pojedynczej ścieżki WebM VP9, 960 × 540, 240 klatek, 10 s. Limit offset wynosi 999999. Historia nieznanego UUID daje 404, a strona poza zakresem istniejącej kampanii daje pustą listę. Parametry dat zapisuj w UTC z milisekundami. Adres https://pp.example/ jest przeznaczony do prób lokalnych, właściwa domena wymaga potwierdzenia. Stan running oznacza włączenie w zadanym oknie. Po edycji w pauzie odśwież akceptację i ponownie uruchom kampanię. Zmiana CPM dotyczy nowych decyzji. Obniżenie budżetu lub dziennego limitu poniżej wykorzystania z rezerwacjami zwraca 409.
