# Oracle Free • uzgodnienie i plany

Po kompilacji i [próbie księgowania](ledger.md) na wydzielonym profilu lokalnym z PP_PROOF=1, PP_PROFILE=local i PP_DB_CONNECT=127.0.0.1:1521/FREEPDB1 uruchom z katalogu projektu:

```sh
node --env-file=.local/m16/env tests/plsql.mjs
```

Skrypt wymaga DB_PASS użytkownika PP_DEMO w prywatnym pliku profilu. Zakłada co najmniej jedną zaksięgowaną emisję. W transakcji READ ONLY anonimowy blok PL/SQL porównuje kwoty i stany AD_HOLD z AD_SETTLEMENT dla każdego wystąpienia. W drugiej projekcji SELECT podnosi każde obciążenie o jeden mikro-PLN, aby sprawdzić wykrywanie różnic bez zmiany danych. Błąd asercji kończy proces kodem niezerowym.

Osobno EXPLAIN PLAN zapisuje wyłącznie w tymczasowej tabeli sesji SYS.PLAN_TABLE$ po sprawdzeniu jej typu. DBMS_XPLAN.DISPLAY wypisuje plan, po czym następuje rollback. Brak trwałego DDL i zmian w tabelach aplikacji. PP_DEMO nie ma dostępu do V$SESSION i V$SQL_PLAN, dlatego to plany szacowane. Nie nadawaj dodatkowych uprawnień na potrzeby pokazu.

## Zaobserwowana próba

W jednej migawce było pięć rezerwacji i 60 000 mikro-PLN po obu stronach. Rozbieżności wyniosły zero, a kontrola negatywna wykryła trzy zmienione kwoty. Plan 3237281302 przewidywał pełny odczyt AD_HOLD, NESTED LOOPS OUTER i unikalny dostęp indeksowy po stronie AD_SETTLEMENT. Liczby będą się zmieniać wraz z kolejnymi testami.

Porównanie wariantów agregacji używa osobnych syntetycznych CTE z jednym wpisem rozliczenia na rezerwację. W obu wariantach połowa pozycji kosztuje po 20 000 mikro-PLN, reszta jest zwolniona. Asercje sprawdzają obie sumy. Przykładowy pojedynczy pomiar klienta obejmuje także komunikację i parsowanie.

| Wiersze | Podzapytanie skorelowane | LEFT JOIN | Suma mikro-PLN |
|---:|---:|---:|---:|
| 10 | 1,54 ms | 1,59 ms | 100 000 |
| 10 000 | 1393,82 ms | 5,08 ms | 100 000 000 |

Przy większej próbie złączenie miało plan HASH JOIN OUTER i krótszy czas. Przy dziesięciu wierszach różnica jest zbyt mała do oceny. Szacowany koszt obu wariantów wynosił 6 mimo różnicy czasu dla większej skali. Wyniki dotyczą generatora CTE. Pomiar wydajności API i ocena indeksów na reprezentatywnej historii kampanii wymagają osobnych prób.
