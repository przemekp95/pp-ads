# #81 · Starsza wersja Ads po migracji Oracle

Próba lokalna wymaga dostępnego w Git obiektu `f3b8123bf34f4f609602586fd0c90d24d2e2a0a5` sprzed #141 oraz zależności zgodnych z jego `package-lock.json`. Nie zastępuje brakującego obiektu bieżącym kodem. Kompiluje historyczne API i kontrakty TypeScript w tymczasowym katalogu pod `.local`. Numerem porównawczym jest wersja #141 (`7b9c420`) z rozszerzeniem historii weryfikacji emisji.

Bez bazy można sprawdzić sam mechanizm zatrzymania oraz kompilację i import starej aplikacji.

```sh
node --test tests/oracle-compat.test.mjs
node tests/oracle-compat-build.mjs
```

Po świeżym `npm run build` uruchom `node tests/oracle-compat.mjs` w ramach wspólnej rezerwacji jednorazowego Oracle Free w RAM. Rezerwację i sprzątanie obsługuje `isolatedOracle()`. Zapisz identyfikator testowanej rewizji, środowisko i wynik obu faz. Dane logowania do bazy testowej i klucz podpisu są przekazywane procesom przez IPC.

1. Historyczny kod tworzy schemat. Po dodaniu syntetycznej kampanii bieżąca migracja tworzy tabelę `AD_REVIEW_EXCLUSION` i wyzwalacze `AD_REVIEW_ORIGINAL` oraz `AD_REVIEW_SEALED`. Kontrola wymaga ich nieobecności przed migracją i stanu VALID po migracji oraz ponownym wykonaniu inicjalizacji starszego kodu.
2. Poprzednia wersja Ads obsługuje na pętli lokalnej żądanie decyzji oraz podpisany bilet z testowym zdarzeniem pierwszej klatki. Po rezerwacji test włącza wyłącznie w procesie zapisującym blokadę powrotu z metody sterownika. Sterownik Thin kończy rzeczywisty COMMIT. Zanim aplikacja odczyta pokwitowanie, drugie połączenie potwierdza w Oracle jeden debet 20 000 mikro-PLN.
3. Proces nadrzędny kończy wyłącznie własny proces zapisujący przez SIGKILL. Przerywa to połączenia z bazą i klientem. Klient musi otrzymać błąd gniazda HTTP. Odpowiedź HTTP, nawet z błędem aplikacji, lub sam upływ limitu czasu nie spełniają warunku.
4. Kolejny proces poprzedniej wersji uruchamia nową pulę i ponownie obsługuje dokładnie ten sam bilet i zdarzenie. Oczekiwany wynik to HTTP 201, duplikat, uznana klatka i stan rozliczony. Przed przerwaniem, po awarii i po ponowieniu test sprawdza rezerwację, zdarzenie, rozliczenie, oba komunikaty o debecie i saldo.

Próba obejmuje utratę odpowiedzi HTTP po potwierdzeniu COMMIT przez Oracle. Nie symuluje utraty odpowiedzi samego sterownika na COMMIT ani awarii bazy lub regionu. Nie rozstrzyga licencji, kosztu, TLS, Multi-AZ ani porównania planów i opóźnień na dwóch skalach. Dane wejściowe są syntetyczne. Wynik nie stanowi odbioru produkcyjnego #81.

## Wynik lokalny

Na bazie kodu `db0c294` z próbą zgodności i historycznym klientem `f3b8123` (Node 24.22.3, Thin 26.1.0, Oracle Free w RAM) klient HTTP utracił odpowiedź z błędem `UND_ERR_SOCKET`. Drugie połączenie potwierdziło obciążenie 20 000 mikro-PLN przed zerwaniem. Ponowienie po uruchomieniu nowego procesu zwróciło `duplicate: true`, a obciążenie pozostało równe 20 000 mikro-PLN.
