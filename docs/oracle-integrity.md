# Kontrola bajtów eksportu Oracle Free

W [lokalnej próbie odtworzenia](oracle-rehearsal.md) skrypt [oracle-rehearsal.sh](../scripts/oracle-rehearsal.sh) korzysta z [kontroli SHA-256](../scripts/oracle-integrity.sh). Wymaga programu `sha256sum` na hoście i wewnątrz obu jednorazowych kontenerów. Wymaga zaufanych, prywatnych katalogów i braku równoczesnego zapisu do pliku.

1. Po udanym eksporcie źródło sprawdza, czy plik jest niepusty, i wylicza jego SHA-256. Powłoka zachowuje wartość odniesienia niezależnie od kopii.
2. Przed przejściem do instancji docelowej host porównuje plik w pamięci współdzielonej z wartością źródłową. Powtarza sprawdzenie bezpośrednio przed przesłaniem.
3. Po zapisie cel oblicza SHA-256 lokalnej kopii. Dopiero po zgodnym wyniku skrypt wypisuje `drill_integrity=verified sha256=…` i uruchamia import. Pomiar `import_and_checks_seconds` nadal rozpoczyna się bezpośrednio przed importem.

Brak narzędzia, nieprawidłowy format sumy, błąd kopiowania, pusty plik albo różnica sum przerywają próbę. Nie pomijaj kontroli. Sprawdź dostępność narzędzi, błędy transportu i miejsce w pamięci współdzielonej. Dopiero po usunięciu przyczyny wykonaj nowy, pełny eksport na danych syntetycznych. Przy błędzie obowiązuje istniejące sprzątanie jednorazowych zasobów. Nie publikuj plików Data Pump ani danych dostępowych.

## Weryfikacja bez Oracle

W katalogu głównym repozytorium wykonaj poniższe polecenia.

```sh
bash tests/oracle-integrity.sh
shellcheck -x scripts/oracle-integrity.sh scripts/oracle-rehearsal.sh tests/oracle-integrity.sh
```

[Próba regresji](../tests/oracle-integrity.sh) zastępuje wywołania Dockera funkcją powłoki. Wykonuje polecenia zapisu i sumowania na plikach tymczasowych, a import zastępuje licznikiem wywołań. Dane zawierają bajt zerowy. Podmiana jednego bajtu zachowuje długość.

| Przypadek                                                                   | Miejsce zatrzymania             | Wywołania zastępczego importu |
| --------------------------------------------------------------------------- | ------------------------------- | ----------------------------- |
| Zgodność wszystkich kopii                                                   | Koniec próby, porównanie bajtów | 1                             |
| Puste źródło, zmiana podczas transferu lub błąd odczytu mimo pełnych danych | Przed zatwierdzeniem eksportu   | 0                             |
| Zmiana pliku tymczasowego po zatwierdzeniu eksportu                         | Przed wysłaniem do celu         | 0                             |
| Podmiana w celu, niedostępne narzędzie lub błędna odpowiedź narzędzia       | Po wysłaniu, przed importem     | 0                             |

Baza 7ba6c2a33ef00c478449bec528c87ccfbfa9e0b4 z poprawką lokalną. Przeszło osiem przypadków i ShellCheck. SHA-256 poprawnej próbki wynosi `b7a2f6334e3bc7be72690f7c2a38216d7e934ec6a924bf47420b519adb36b194`.

Pełna próba z dwoma jednorazowymi kontenerami Oracle Free w RAM potwierdziła zgodność SHA-256 źródła i kopii. Data Pump zakończył eksport i import. Import z kontrolami trwał 27 s. Wynik aplikacji `restored=1 spent_micro_pln=20000 retries=1 reserved_micro_pln=20000`. Zgodność bajtów nie dowodzi autentyczności pochodzenia, poprawności logicznej danych, odporności na podmianę po kontroli ani odtwarzalności kopii poza kontem. Zachowano kontrole aplikacyjne po imporcie.
