# Jenkins • lokalna próba #87

## Zakres izolacji

Jednorazowy kontroler z [oficjalnego pliku WAR](https://www.jenkins.io/doc/book/installing/war-file/) 2.580.3. Plik i 53 wtyczki sprawdzono według SHA-256 z [katalogu LTS](https://updates.jenkins.io/stable/update-center.actual.json). Git 5.11.1, Pipeline Model Definition 2.2296.vdf475b_647b_d8, Workflow CPS 4410.vb_cd9345ec5d5, Workflow Job 1624.ve973eb_34e031.

1. W prywatnym katalogu utwórz jednorazowy klon bez współdzielenia obiektów z oryginałem. Ustaw gałąź positive na wybranym SHA. Tylko w tym klonie na gałęzi negative dodaj plik tests/ci-intentional.test.ts z pojedynczym testem Node o nazwie ci-intentional, który wywołuje `assert.fail("ci-intentional")`. Oba silniki powinny dostać te same dwie rewizje.
2. Przygotuj oddzielne HOME, JENKINS_HOME, cache i workspace. Zablokuj współbieżne użycie portu 18093 przez flock na .local/pp-ness-ci-18093.lock. Przed startem potwierdź dostępność portów 18093 i 18677. Uruchom kontroler na JDK 21 z adresem 127.0.0.1:18677 i pustym środowiskiem uzupełnionym o ścieżki narzędzi. Bez kont użytkowników i bez anonimowego odczytu. Do budowania użyj JDK 17 i Maven 3.9.14.
3. [Skrypt inicjalizacji](https://www.jenkins.io/doc/book/managing/groovy-hook-scripts/) ustawia jeden executor z etykietą pp-ads-local i dwa zadania typu Pipeline from SCM. Każde czyta Jenkinsfile z właściwej gałęzi klonu. Dostęp wtyczki Git do ścieżki lokalnej włącz tylko na czas tej próby w procesie izolowanego kontrolera. Używaj wyłącznie sprawdzonych rewizji. Executor na kontrolerze współdzieli uprawnienia użytkownika systemowego. Nie jest to izolacja dla niezaufanych PR.
4. Porównaj checkout, kod zakończenia i wynik zapisany przez Jenkins. Sprawdź archiwum obu zadań pod jobs/<nazwa>/builds/<numer>/archive/ci-report.txt. Zatrzymaj kontroler, sprawdź zwolnienie portów i zachowaj wyłącznie zredagowane dowody. Pliki prywatne pozostają poza Git.

## Dowód wykonania • 23 grudnia 2026

Rzeczywisty Jenkins na Linux, Node v24.22.3 i npm 11.19.1. Zachowano oryginalny Jenkinsfile i skrypt bramki. W obu gałęziach zadanie wykonało checkout z pełną historią i uruchomiło weryfikację. W obu przypadkach potwierdzono `completed=true`, końcowy status w logu i odczytano raport z archiwum.

| Zadanie | Rewizja | Wynik | Dowód |
| --- | --- | --- | --- |
| positive #2 | `5d81e805086b124b8ea7d2199d9fd345a8a70d2d` | SUCCESS, verify, kod 0 | Testy Node, Maven BUILD SUCCESS i dokończenie bramki |
| negative #2 | `de3360142fc01e92c366f40454e5ce901da02488` | FAILURE, verify, kod 1 | AssertionError [ERR_ASSERTION] ci-intentional, przerwanie przed Mavenem |

Pierwsze pary konfiguracji wtyczki Git wymagały poprawki konstruktora. Potem przy próbie #1 nadzorca pomylił wstępny wynik z ukończeniem zadania. Jenkins wznowił oba zadania po restarcie i zwrócił te same wyniki co w nieprzerwanym przebiegu #2. Samo wystąpienie elementu result w build.xml nie dowodzi ukończenia zadania.

Wszystkie cztery archiwa skopiowano do prywatnego katalogu `.local/jenkins/evidence/<zadanie>/<numer>/ci-report.txt`. SHA-256 drugiej pary to `000247a1b5743956e036364f2fbb6d1ffeaf580fc272ede28026ab517e214c7f` dla positive i `33b114de671fd888737648b3b677e672ed077a699ef0b6ee89b8a30e25ee7d80` dla negative. Kontroler zakończył pracę o 17:11:50 UTC. Próba dotyczy tylko Jenkinsa, nie potwierdza wykonania GitLab CI.
