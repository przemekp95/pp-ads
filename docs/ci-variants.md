# Jenkins i GitLab CI · D15.4 (#87)

Obie definicje używają bramki base + npm z repozytorium (pochodzenie w README). Sprawdzają wersje narzędzi, wykonują `npm ci`, potem `./.codex/verify`. Zakres kontroli wynika z `.codex/check-project`. Dodatkowe próby Oracle i HTTP z GitHub Actions pozostają w tamtym workflow. Nie ma publikacji, wdrożeń ani płatności.

## Środowisko

Użyj wyłącznie izolowanego, jednorazowego agenta Linux z etykietą lub tagiem `pp-ads-local` i pełnym klonem Git. To wymagana konfiguracja, dostępność agenta pozostaje do sprawdzenia. W Jenkins skonfiguruj Pipeline from SCM lub Multibranch Pipeline z Jenkinsfile i wyłącz shallow clone. Workspace jest czyszczony przed checkoutem. W GitLab użyj dedykowanego runnera z tagiem, bez współdzielonych płatnych zasobów. Oba warianty zakładają 20 minut na zadanie.

Na obrazie agenta przygotuj Git, sh, Python 3, Node według .nvmrc, npm według packageManager, actionlint 1.7.11, Gitleaks 8.30.1, JDK 17 i Maven. Zapewnij odczyt zależności npm i Maven oraz obsługę npm audit. Nie udostępniaj danych produkcyjnych, poświadczeń wdrożeniowych ani gniazda Docker. Sprawdź, czy checkout i kod gałęzi wykonują się w odizolowanym środowisku bez dostępu do innych projektów.

## Dowody

- Lokalnie `node_modules/.bin/tsx --test tests/ci-variants.test.ts` sprawdza kolejność i propagację błędów. W tym teście polecenia z obu definicji uruchamiają kontrolowane programy zastępcze w katalogu tymczasowym. Pełny lokalny przebieg bramki wykonuje się osobno przez `./.codex/verify`.
- Przed odbiorem zweryfikuj składnię w Jenkins Declarative Linter i GitLab CI Lint właściwych instalacji. Sam parser Groovy lub YAML nie sprawdza konfiguracji wtyczek i runnerów.
- Do zamknięcia #87 wymagane są zielone przebiegi obu silników na tym samym SHA oraz czerwone przebiegi obu na tym samym osobnym SHA z celowo błędną asercją. Użyj izolowanej gałęzi testowej bez merge. Sprawdź w logach, że zawiodła wskazana asercja i oba silniki zablokowały wynik. Zachowaj identyfikatory czterech zadań, SHA z checkoutu, wersje narzędzi, przyczynę błędu i status. Nie przesyłaj sekretów ani pełnych logów.
