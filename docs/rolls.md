# CSAI v1 w Chromium

Uruchom lokalny PP Stream i PP Ads z odizolowaną bazą testową i wygenerowanymi mediami. Przygotuj trzy aktywne kampanie ze spotem VP9 dla Orbity, po jednej dla pre-roll, mid-roll i post-roll. Zapewnij dostępny budżet i limit sesji.

W PP Stream otwórz `#rolls`, zaznacz „Symuluj utratę odpowiedzi” i rozpocznij seans. Film zatrzymuje się w połowie na czas przerwy. Skok za połowę pomija tę przerwę. Każda przerwa pobiera świeżą decyzję. Pierwsza klatka uruchamia potwierdzenie. Symulacja ignoruje pierwszy sukces i ponawia ten sam podpisany komunikat. Sprawdź trzy komunikaty o duplikacie i po jednym obciążeniu w raportach. Brak decyzji lub spotu nie blokuje dalszego seansu. Przed pierwszą klatką błąd spotu po uzyskaniu rezerwacji uruchamia zwolnienie. Przy utracie połączenia sprawdź wygasanie niepotwierdzonych rezerwacji w bazie.

- `node tests/rolls-unit.mjs` uruchamia izolowany komponent w Chromium z syntetycznym WebM i symulowanym HTTP. Wymaga wcześniejszego `npm run media`. Sprawdza też błąd pobrania spotu, awarię decyzji i powrót reklamy po filmie.
- `node tests/rolls.mjs` wymaga prawdziwego lokalnego środowiska na porcie 4322 i świeżych kampanii. Przyspiesza odtwarzanie i porównuje odpowiedzi księgowania oraz duplikatu. Zmienia saldo testowe. Sprawdzenie trwałości po restarcie wymaga oddzielnej próby.

Wariant wykorzystuje bezpośrednio API v1 i przerwę w połowie filmu. Obsługa VMAP, potwierdzenie rzeczywistej widoczności i odbiór urządzeń pozostają osobnymi wymaganiami.
