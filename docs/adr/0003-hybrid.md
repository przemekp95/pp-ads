# 0003. Niezależne wydania Ads, Stream i Media Integration Hub

Status: Accepted

## Context

D15 zmienia topologię z ADR 0002. Wspólne wydanie utrudnia sprawdzenie awarii reklam podczas seansu. Rozdzielanie księgi od rezerwacji zwiększyłoby ryzyko niespójnego salda.

## Decision

PP Ads zachowuje modułowy rdzeń i wyłączne prawo do zapisu budżetu, rezerwacji i rozliczenia w Oracle. PP Stream wystawia kontekst przerwy i zapewnia film także przy timeoutach. Hub w Java i Spring Boot przejmuje wymianę mediów. Monorepo utrzymuje testy konsumentów i dostawców. Dodatkowy magazyn i broker wymagają osobnego uzasadnienia.

## Consequences

1. Zachować wspólny profil regresji. Wydzielić procesy i sprawdzić odmowę obcych tras, ograniczenia wywołań, start bez drugiej usługi i restart.
2. Porównać obie implementacje A/B bez równoległego zapisu. Dopiero przy zgodności przełączyć pojedynczego właściciela webhooków z kontrolą kursora i identyfikatora zdarzenia.
3. Wersjonować obrazy niezależnie. Przed przełączeniem sprawdzić zgodność N i N−1, awarie i koszt dyżuru. Po rozbieżności zatrzymać konsumenta, uzgodnić outbox i salda, wrócić do poprzedniego obrazu i kursora, powtórzyć bez podwójnego zapisu. Zachować migracje rozszerzające do zakończenia okresu powrotu.

Decyzja dotyczy Development. Każdy etap wymaga dowodów. Brak zgody na produkcję.
