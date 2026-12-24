# PP Stream • przełączenie paczki M.4

Profil lokalny zakłada własny WebM VP9 z syntetyczną okładką .local/media/cover.jpg. Tylko PL, web, vod i AVOD. Ten wycinek nie publikuje dodatkowych ścieżek, nie używa CDN ani DRM. Próbę rozpocznij od [ingestu](probe.md) i [kontroli redakcyjnej](editorial.md). Klucze dostępu są prywatne. Nie umieszczaj ich w URL, zgłoszeniach ani logach.

## POST /api/v1/media

| Operacja | Dane i odbiór |
|---|---|
| publish | ADMIN podaje title, version, territory, device, mode, avod. Serwer blokuje wersję, sprawdza aktualność i prawa, kopiuje BLOB i okładkę do MEDIA_COPY, czyta obie kopie i porównuje SHA-256. Po ponownej kontroli zmienia wskaźnik i zapisuje audyt w tej samej transakcji |
| current | ADMIN podaje title. Tylko aktywna wersja z ważnymi prawami zwraca numer, sumę i losowy klucz bieżącej publikacji. Jest to prywatny podgląd pojedynczego tytułu, bez publicznego katalogu |
| asset | Prześlij title, key i part o wartości video lub cover. Zapytanie wymaga zgodności aktywnego klucza, akceptacji i okna UTC. Obie części pochodzą z jednej kopii. Serwer wymusza no-store. To nie cofa pliku już pobranego przez klienta |
| withdraw | ADMIN przesyła title, version i key bieżącej publikacji. Próba użycia poprzedniego klucza tej samej wersji zwraca 409. Cofnięcie dowolnej zgody także wycofuje aktywną pozycję. Ponowne zatwierdzenie samo nie przywraca dostępu |

Nowy szkic nie zastępuje wcześniejszej publikacji. Błąd przed commit pozostawia poprzedni wskaźnik bez zmiany. Po utracie odpowiedzi najpierw sprawdź current. Kolejna publikacja tej samej wersji wydaje nowy klucz. Aby wrócić do starszej treści, utwórz nową rewizję na bazie aktualnej z identyfikatorem i sumą poprzedniego źródła. Powtórz wszystkie kontrole i publikację. Brak ręcznego przepinania wskaźnika z pominięciem praw.

## Powtórzenie prób

Wyłącznie na oddzielnej instancji Oracle Free z PP_DB_CONNECT=127.0.0.1:1521/FREEPDB1 i API PP_PROOF=1, PP_PROFILE=local na porcie 4318. Użyj świeżego schematu PP_STREAM po bootstrapie i migracjach z scripts/isolation.sh. Skrypt isolation.sh sam celuje w zwykły Docker Compose na porcie 15317, więc na instancji odbiorowej wykonaj jego migracje pojedynczo w FREEPDB1. Ustaw lokalne tokeny testowe i hasła dla obu procesów bez wyświetlania. Wcześniej zbuduj projekt, przygotuj syntetyczne media oraz Chromium.

1. Uruchom node tests/ingest-ui.mjs i node tests/ingest-replay.mjs, potem node tests/ingest-http.mjs. Test zmienia uprawnienie operatora i na końcu je odbiera. Nie kieruj go na współdzielone środowisko.
2. Uruchom node tests/editorial.mjs i node tests/publication.mjs. Pierwsze oraz osiemdziesiąte wywołanie bramki kontroluje dwa wywołania SQL. Próba po zmianie wskaźnika, przed commit, odczytuje poprzednią wersję z innego połączenia i wycofuje transakcję. Chromium sprawdza początek odtwarzania i sumę każdej z 80 wersji. Weryfikowane są odmowy po wycofaniu, przywrócenie jako rewizja 81 i 85 wpisów audytu.
3. Testy pozostawiają historię w osobnej bazie. Przy wycofaniu aplikacji zachowaj schemat i kopie. Przed zatrzymaniem odbierz aktywne publikacje. Po przywróceniu sprawdź current oraz odrzucenie starego klucza. Wdrożenie produkcyjne wymaga osobnego testu tokenów sesyjnych, urządzeń i cache CDN.
