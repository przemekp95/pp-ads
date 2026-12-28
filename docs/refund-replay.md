# Ponowienie zwrotu i rozstrzygnięcia sporu

Lokalna próba części [#57](https://github.com/przemekp95/pp-ads/issues/57) i [#58](https://github.com/przemekp95/pp-ads/issues/58). Dla syntetycznej wpłaty 123 zł dwa niezależne procesy Node ubiegają się o zwrot tej samej kwoty, każdy pod innym identyfikatorem żądania. Używają jednej korekty na 100 zł netto i 23 zł podatku.

## Powtórzenie

W katalogu repozytorium po instalacji zależności wykonaj

```sh
node --import tsx --test tests/c3-{claims,refund-replay,documents,settlement,payouts}.test.ts
```

Baza `f3b8123` z lokalnymi zmianami w gałęzi `test/accept142`, Linux, Node 24.22.3. Przeszły 22 testy, w tym 6 [prób trwałości](../tests/c3-refund-replay.test.ts). Testy tworzą i usuwają prywatne katalogi tymczasowe. Nie łączą się z operatorem płatności ani z Oracle.

| Próba                                                                                                                    | Zaobserwowany wynik                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| [Dwa procesy](../tests/c3-refund-worker.mjs) otwierają osobne połączenia, zgłaszają gotowość i otrzymują sygnał startu   | Jeden wniosek przyjęty, drugi odrzucony. Połączenie otwarte przed próbą widzi 123 zł blokady, 0 zł dostępne i zatrzymaną emisję. |
| Ponowienie wniosku i zgoda drugiej roli, następnie nowy proces zatwierdza wynik i kończy się bez odesłania potwierdzenia | Ponowne otwarcie ujawnia 123 zł zwrotu. Powtórzenie tego samego wyniku pozostawia jeden wpis. Sprzeczny wynik został odrzucony.  |
| Błąd zapisu blokady lub wyniku zwrotu                                                                                    | Niedokończona blokada nie zmniejsza salda. Po błędzie zapisu sukcesu kwota pozostaje zablokowana do udanego ponowienia.          |
| Nieudany zwrot                                                                                                           | Po ponownym otwarciu widoczny jest alarm finansów oraz 123 zł blokady.                                                           |
| Dwa osobne spory po 123 zł, jeden wygrany i jeden przegrany                                                              | Termin i blokada przetrwały ponowne otwarcie. Każdy wynik i opłata 1 zł zaksięgowane raz. Tylko wygrana pozwala wznowić emisję.  |

## Zasada działania i ograniczenia

[Claims](../apps/api/c1/claims.ts) przyjmuje opcjonalny czwarty argument `{ dir, key }`. Sterownik testu generuje `key` przez `randomBytes(32)` i przekazuje go zaufanym procesom przez IPC. Każdy korzysta z tego samego prywatnego katalogu i sprawdza aktualny dostęp w swoim katalogu tożsamości. Inny klucz, przypisanie transakcji do innego zamówienia, zmiana firmy lub kwoty są odrzucane. Klucz służy wyłącznie powiązaniu procesu z danymi próby. Plik wymaga niezależnej ochrony systemowej.

[Dziennik SQLite](../apps/api/c1/refund-log.ts) uzyskuje blokadę zapisu przez `BEGIN IMMEDIATE` przed odczytem ostatniego stanu. Po sprawdzeniu roli i warunków zapisuje pełny zmieniony stan wraz z wpisami księgi w jednej transakcji. Powtórzenie bez zmiany stanu nie dodaje wiersza. Kolejna operacja zawsze czyta zatwierdzony stan. To rozwiązanie dla ograniczonej próby. Koszt zapisu rośnie wraz z historią zamówienia.

Dotychczasowy sterownik C3 bez czwartego argumentu pozostaje w pamięci. Wyniki obejmują zakończenie procesu aplikacji i ponowne otwarcie pliku na jednym hoście. Nie obejmują utraty dysku, wspólnej tożsamości między hostami, awarii zasilania ani potwierdzenia rzeczywistej metody zwrotu. Powtórzenie lokalnego potwierdzenia nie dowodzi jednokrotnego przelewu u operatora.
