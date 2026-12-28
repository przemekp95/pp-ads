# #66 · Utrata połączenia z lokalnym dziennikiem

Na bazie `7b9c420` z lokalnymi zmianami w `test/accept144`, Linux, Node 24.22.3. Powtórzenie z katalogu projektu wymaga tylko Node.

```sh
node --test tests/region-{journal,transport}.test.mjs
```

[Próba](../tests/region-transport.test.mjs) używa dwóch prywatnych [gniazd uniksowych](../tests/region-transport.mjs), dwóch połączeń z jednym [dziennikiem SQLite](../tests/region-journal.mjs) i dwóch projekcji w pamięci. Region przypisany jest do gniazda. Polecenia zmiany lidera i porównania projekcji wykonuje sterownik bezpośrednio. Dziennik pozostaje dostępny.

1. Przed awarią klient otrzymuje potwierdzenie rezerwacji i obciążenia 5 z 20 jednostek testowych.
2. W każdym cyklu klient zamyka strumień przed wysłaniem całej rezerwacji. Nie ma odpowiedzi ani nowego wpisu. Przy kolejnej próbie serwer zamyka gniazdo po zatwierdzeniu rezerwacji, zanim wyśle odpowiedź. Dla klienta oba wyniki są niepewne.
3. Sterownik zatrzymuje kompletne żądanie zwolnienia rezerwacji odebrane na wschodzie. Po wyborze zachodu dziennik odrzuca tę zaległą operację. Nie dopuszcza też zapisu na wschodzie z nowym numerem pokolenia ani obciążenia na zachodzie przed uzgodnieniem.
4. Niepełna projekcja nie wystarcza do wznowienia. Zachód sprawdza istniejący prefiks i odtwarza brakujące wpisy. Ponowienie rezerwacji zwraca duplikat. Próba ponownego zajęcia całego budżetu zostaje odrzucona.
5. Zachód zatwierdza obciążenie i zrywa połączenie przed odpowiedzią. Po powrocie na wschód poprzednie pokolenia tracą prawo zapisu. Ponowienie obciążenia dopiero po uzgodnieniu zwraca duplikat. Zwolnienie rozliczonej rezerwacji jest niedozwolone.

## Wynik lokalny

Trzy testy przeszły. We wszystkich trzech cyklach porównano pełną kolejność, identyfikatory, rodzaje i kwoty wpisów z oczekiwanym przebiegiem. Dodatkowe połączenie odczytało osiem zgodnych wpisów. Utracono zero potwierdzonych obciążeń. Każde z trzech obciążeń bez odpowiedzi zapisano raz.

| Cykl | Pokolenia wschód → zachód → wschód | Wpisy | Obciążenia narastająco | Do zachodu (ms) | Powrót (ms) |
| --- | --- | ---: | ---: | ---: | ---: |
| 1 | 1 → 2 → 3 | 4 | 10 | 6,79 | 3,00 |
| 2 | 3 → 4 → 5 | 6 | 15 | 3,60 | 2,48 |
| 3 | 5 → 6 → 7 | 8 | 20 | 3,45 | 3,39 |

Czasy obejmują kroki 2–4 i krok 5 wraz z kontrolami w jednym procesie. Próba uzupełnia [odtworzenie projekcji Oracle](region-journal.md). Nie mierzy regionalnego RTO ani RPO. Nie przerywa wewnętrznej transakcji SQLite, nie sprawdza utraty hosta, replikacji między regionami ani przełączenia pod obciążeniem. Do odbioru #66 pozostają próby regionalne obejmujące CDN, ingest, sesje, kanał, VOD, Ads i panel.
