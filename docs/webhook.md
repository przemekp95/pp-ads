# I.2 • Powiadomienia o wersjach mediów

Lokalny kontrakt syntetycznych źródeł A i B dla jednego wydawcy. Informacja o zmianie wersji nie przyznaje praw do publikacji. Odbiorca pobierający pakiet w kolejnym kroku musi odrębnie sprawdzić dane i pliki przez adapter wymiany. Kontrakt nie obejmuje płatności ani integracji produkcyjnej.

## Nadawca

POST /api/v1/hooks/A lub /api/v1/hooks/B z Content-Type application/json, UTF-8 bez kompresji, do 4096 bajtów. Przykład treści `{"id":"evt_71","resource":"film_9","version":2}`. Oba identyfikatory mają 1–64 znaki ASCII z zakresu liter, cyfr, łącznika i podkreślenia. Wersja jest dodatnią bezpieczną liczbą całkowitą JS. Nie dodawać innych pól.

Każde źródło ma własny losowy sekret HOOK_A_KEY lub HOOK_B_KEY o długości co najmniej 32 bajtów UTF-8. Nie umieszczać sekretów w repo ani logach. Nagłówek x-hook-time zawiera czas Unix w sekundach, tolerancja wynosi ±300 s. Nagłówek x-hook-signature zawiera HMAC-SHA256 w postaci 64 małych znaków hex. Podpis obejmuje kolejno literę źródła, kropkę, tekst nagłówka czasu, kropkę i dokładne bajty ciała.

Po utracie odpowiedzi ponowić te same bajty i ID, odświeżając czas oraz podpis. Błąd uwierzytelnienia daje 401, błąd schematu 400, inne bajty pod istniejącym ID tego źródła 409. Nie ponawiać ich automatycznie. Awaria zapisu wymaga bezpiecznej ponownej próby z tym samym ID.

## Potwierdzenie i trwałość

HTTP 200 zwraca źródło, pola zdarzenia i outcome. Wartość applied oznacza zatwierdzenie w jednej transakcji PP_STREAM wpisu hook_inbox, nowszej wersji w hook_resource oraz powiadomienia w hook_outbox. Wartość stale oznacza zatwierdzony wpis w inbox dla starszej lub równej wersji, bez nowej publikacji. Wartość duplicate odwołuje się do już zatwierdzonego zdarzenia. Klucz zdarzenia składa się ze źródła oraz ID, a klucz wersji ze źródła oraz zasobu. Zachować inbox przez cały okres możliwych ponowień.

## Próba utraty odpowiedzi

Po przygotowaniu schematu scripts/webhook.sql i kompilacji uruchomić lokalne API na 127.0.0.1:4318 z oboma sekretami i dostępem PP_STREAM. Dla testu przekazać te same ustawienia oraz świeży HOOK_RUN, np. UUID. Wykonać `node --env-file=.local/stream.env tests/webhook-oracle.mjs before`. Klient wstrzymuje odczyt, potwierdza widoczność transakcji z drugiego połączenia i zamyka gniazdo bez odczytu odpowiedzi. Zrestartować API z zachowaniem bazy i uruchomić ten sam test z argumentem after oraz tym samym HOOK_RUN. Zachować wyniki obu faz i dowód restartu. Test symuluje utratę potwierdzenia po stronie klienta. Sam nie zatrzymuje procesu serwera między commit a wysłaniem odpowiedzi.

Dodatkowa próba awarii procesu wymaga wyłącznie wydzielonej instancji, PP_PROOF=1, PP_PROFILE=local i PP_DB_CONNECT=127.0.0.1:1521/FREEPDB1. W środowisku testowym ustaw identyczny unikalny HOOK_RUN klienta i API. W pierwszej fazie uruchom API przez `node --import ./tests/webhook-crash.mjs dist/apps/api/main.js` z załadowanymi lokalnymi sekretami. Skrypt testowy kończy ten proces z kodem 86 po rzeczywistym commit wpisu outbox, zanim sterowanie wróci do kontrolera. Uruchom API bez preload i wykonaj fazę after. Zwykła ścieżka startu nie importuje tego skryptu.
