# Jenkins i GitLab CI · D15.4 (#87)

Obie definicje używają bramki base + npm z repozytorium (pochodzenie w README). Sprawdzają wersje narzędzi, wykonują `npm ci`, potem `./.codex/verify`. Zakres kontroli wynika z `.codex/check-project`. Dodatkowe próby Oracle i HTTP z GitHub Actions pozostają w tamtym workflow. Nie ma publikacji, wdrożeń ani płatności.

## Środowisko

Użyj wyłącznie izolowanego, jednorazowego agenta Linux z etykietą lub tagiem `pp-ads-local` i pełnym klonem Git. Do powtórzenia testu przygotuj ponownie środowisko jednorazowe. W Jenkins skonfiguruj Pipeline from SCM lub Multibranch Pipeline z Jenkinsfile i wyłącz shallow clone. Workspace jest czyszczony przed checkoutem. W GitLab użyj dedykowanego runnera z tagiem, bez współdzielonych płatnych zasobów. Oba warianty zakładają 20 minut na zadanie.

Na obrazie agenta przygotuj Git, sh, Python 3, Node według .nvmrc, npm według packageManager, actionlint 1.7.11, Gitleaks 8.30.1, JDK 17 i Maven. Zapewnij odczyt zależności npm i Maven oraz obsługę npm audit. Nie udostępniaj danych produkcyjnych, poświadczeń wdrożeniowych ani gniazda Docker. Sprawdź, czy checkout i kod gałęzi wykonują się w odizolowanym środowisku bez dostępu do innych projektów.

## Dowody

- Lokalnie `node_modules/.bin/tsx --test tests/ci-variants.test.ts` sprawdza kolejność i propagację błędów. W tym teście polecenia z obu definicji uruchamiają kontrolowane programy zastępcze w katalogu tymczasowym. Pełny lokalny przebieg bramki wykonuje się osobno przez `./.codex/verify`.
- Przed odbiorem zweryfikuj składnię w Jenkins Declarative Linter i GitLab CI Lint właściwych instalacji. Sam parser Groovy lub YAML nie sprawdza konfiguracji wtyczek i runnerów.
- Do zamknięcia #87 wymagane są zielone przebiegi obu silników na tym samym SHA oraz czerwone przebiegi obu na tym samym osobnym SHA z celowo błędną asercją. Użyj izolowanej gałęzi testowej bez merge. Sprawdź w logach, że zawiodła wskazana asercja i oba silniki zablokowały wynik. Zachowaj identyfikatory czterech zadań, SHA z checkoutu, wersje narzędzi, przyczynę błędu i status. Nie przesyłaj sekretów ani pełnych logów.

## Próba wspólnej bramki bez kontrolerów

Obie definicje uruchamiają `sh infra/ci/verify.sh`. Po wejściu do skryptu plik `ci-report.txt` zawiera SHA checkoutu, wersje Node i npm po kontroli narzędzi, ostatni etap i kod wyjścia. Skrypt zachowuje kod błędu. Jenkins używa `post / always`, a GitLab `artifacts / when: always` z retencją 7 dni. Przerwanie agenta, błąd checkoutu lub timeout mogą uniemożliwić zapis. Raport nie zawiera pełnych logów, zmiennych środowiska ani plików Surefire z właściwościami systemowymi.

W jednorazowym pełnym klonie lokalnym na bazie `13c2a94ca61c5b2baa41687366561546be99a7e8` z nałożonymi roboczymi zmianami CI sprawdzono Node 24.22.3, npm 11.19.1, JDK 17.0.19 i Maven 3.9.14. Pierwsze uruchomienie skryptu zakończyło się `step=verify exit=0`, Maven zwrócił BUILD SUCCESS. Po dodaniu wyłącznie w tym klonie pliku `tests/ci-intentional.test.ts` z testem wywołującym `assert.fail("ci-intentional")` powtórzenie zwróciło `step=verify exit=1` i błąd tej asercji. Testy Node zatrzymały wykonanie przed Mavenem. Nie utworzono dodatkowego commitu. SHA w tej próbie oznacza bazę, nie identyfikator zmienionych plików.

## Izolowany odbiór silników

23.12.2026 wykonano [Jenkins 2.580.3](jenkins-local.md) i [GitLab CE z Runnerem 19.7.0](gitlab-local.md). Obydwa przeszły na 5d81e80 oraz zatrzymały de33601 na ci-intentional. Pobrano i porównano raporty. Zakres dowodu obejmuje te dwie rewizje. Nowsze zmiany wymagają ponownego uruchomienia przy integracji.

1. W wydzielonej prywatnej sieci przygotuj kontroler Jenkins z Pipeline, Git oraz obsługą deklaratywną, a także lokalny GitLab z dedykowanym runnerem. Sam runner nie wystarcza do odbioru GitLab CI. Nie otwieraj portów hosta. Każde zadanie powinno mieć własny loopback z wolnym portem 18093 dla testu Huba.
2. Udostępnij identyczne rewizje wyłącznie w izolowanym środowisku testowym. Wyłącz mirroring, webhooki i wdrożenia. Sprawdź lint obu silników i uruchom macierz dwóch rewizji opisaną powyżej.
3. Dla każdej pary porównaj SHA artefaktów z zadaniem oraz potwierdź pobranie obu raportów. W próbie pozytywnej sprawdź obecność wyników testów Node, Maven i Huba w logach. W negatywnej zweryfikuj nazwę błędnej asercji oraz końcowy status failure w obu systemach. Awaria przygotowania agenta nie zalicza próby.
