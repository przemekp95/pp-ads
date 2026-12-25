# F.3 • Próba odtworzenia Oracle Free

W katalogu repozytorium po instalacji z README uruchom `bash scripts/oracle-rehearsal.sh`. Wymagane są lokalny Docker z Compose, obraz z digestem z compose.yaml w lokalnym magazynie, OpenSSL i zasoby na jedną instancję Free i wolne miejsce w /dev/shm (tmpfs). Nie włączaj śledzenia powłoki. Skrypt tworzy jednorazowe kontenery na dynamicznych portach 127.0.0.1 z własnym użytkownikiem PP_DRILL. Nie uruchamia stosu Compose, nie czyta haseł demo i nie pobiera obrazu.

1. Na źródle kod aplikacji rezerwuje koszt i zatwierdza jedno wyświetlenie A. Test odrzuca odpowiedź po commit i zachowuje identyfikator rezerwacji.
2. Przy zatrzymanych zapisach próba dodaje opcjonalną kolumnę DRILL_NOTE. Data Pump eksportuje tabele CAMPAIGN i IMPRESSIONS. Skrypt zapisuje kopię w prywatnym pliku w /dev/shm, usuwa kontener źródłowy, uruchamia pustą bazę docelową w RAM i sprawdza ją przed importem. Obie instancje korzystają kolejno z tej samej rezerwacji. Po zakończeniu skrypt usuwa plik.
3. Po imporcie nowy proces sprawdza dane i rozszerzony schemat przed uruchomieniem migracji aplikacji. Dotychczasowy kod ponawia potwierdzenie, sprawdza raport, odmawia kolejnej emisji dla A, zapisuje rezerwację B i odmawia C z powodu wykorzystania budżetu.

Wymagaj kodu wyjścia 0 i wyniku `restored=1 spent_micro_pln=20000 retries=1 reserved_micro_pln=20000`. Zachowaj rewizję, digest obrazu, wynik i czas importu z kontrolami. Przy błędzie zatrzymaj odbiór i sprawdź kod Oracle lub asercję. Skrypt sprząta własne kontenery i wolumeny przy wyjściu. Po wymuszonym przerwaniu sprawdź zasoby przed ponowieniem. Nie usuwaj wolumenu demo.

Próba obejmuje kopię logiczną dwóch tabel demo, zgodność starszego kodu po dodaniu kolumny oraz utratę odpowiedzi na poziomie wywołania aplikacji. Nie obejmuje transportu HTTP, schematu v1, pełnej księgi ani płatności. Czas importu do gotowej instancji nie mierzy produkcyjnego RTO. W D0 Production pozostają do odbioru docelowa edycja i licencja, zgodność migracji, szyfrowane kopie poza kontem, PITR, uzgodnienie zapisów po punkcie kopii, awaria regionu i pomiary RPO/RTO pod obciążeniem.
