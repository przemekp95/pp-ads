# 0001. Lokalny przekrój PP Ads i PP Stream

Status: Accepted

## Context

Odbiór D wymaga odtwarzania i księgowania bez usług klientów. PP Stream musi pozostać konsumentem kontraktu reklamowego.

## Decision

Jedno repozytorium i jeden proces NestJS udostępniają API i zbudowany panel React. Player pobiera VAST Inline z decyzji HTTP i potwierdza pierwszą klatkę metodą POST. W pilocie lokalnym obsługujemy jedną kampanię własną. Oracle Free w Dockerze przechowuje rezerwacje i potwierdzenia, a blokada wiersza kampanii szereguje decyzje i obciążenia. Budżet wyrażamy w mikro-PLN, CPM w groszach. Jedna płatna emisja kosztuje CPM w groszach razy 10 mikro-PLN. Identyfikator emisji jest unikalny.

## Consequences

Brak oddzielnych usług i opłat dostawców. Jeden gorący wiersz ogranicza przepustowość. Token i lokalny POST służą wyłącznie temu odtwarzaczowi. Nie deklarujemy kompleksowej zgodności VAST. Profil demonstracyjny pozwala wyczyścić wpisy. Wersja produkcyjna wymaga osobnego trwałego dziennika finansowego, migracji, uprawnień, izolacji firm i dowodów z PLAN.md. Oracle Free pozostaje lokalne.
