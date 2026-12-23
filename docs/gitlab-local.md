# GitLab CE i GitLab Runner • lokalna próba #87

Próba 23.12.2026 na Linuksie. Kontroler i Runner 19.7.0. Użyto oficjalnego obrazu gitlab/gitlab-ce o skrócie sha256:ee679d1bf127f7494bf39b8028193b4fab2dc71705856c19fc6f78ef94fc3716 i programu gitlab-runner-linux-amd64 o SHA-256 b6136a264e6576c6ac9df727d1922d39988e85e6163f39009d8bc529d64e8aa1. Suma programu zgodna z listą wydawcy.

1. Przygotuj dwie gałęzie zgodnie z [procedurą Jenkins](jenkins-local.md). Utwórz przenośny git bundle z obu referencji. Z pakietu utwórz lokalny klon bare bez zewnętrznych adresów docelowych.
2. Uruchom jednorazowy GitLab CE w osobnej sieci Docker internal, na wolnej podsieci bez opublikowanych portów. Ustaw external_url na adres kontenera w tej sieci. W próbie zarezerwowano 4 CPU, 9 GiB RAM i 512 MiB shm. Wyłącz pocztę, raporty użycia, Auto DevOps i integracje. Sprawdź gotowość Rails oraz API. W tym profilu ścieżka /-/readiness z hosta zwracała 404, użyto sprawdzenia /users/sign_in i faktycznych operacji API.
3. Na jednorazowej instancji załóż prywatny projekt i dedykowany runner projektu z tagiem pp-ads-local, odrzuć zadania bez tagu. Użyj krótkotrwałego dostępu administratora tylko do konfiguracji i pobrania dowodów. Trzymaj go poza przestrzenią roboczą zadań. Przekaż obie gałęzie tylko do tej instancji. Sprawdź wynik POST /api/v4/projects/:id/ci/lint dla pliku .gitlab-ci.yml.
4. Uruchom kolejno oba zadania przez gitlab-runner run-single z wykonawcą shell, limitem dwóch zadań i pełnym klonowaniem. Zastosuj blokadę opisaną w procedurze Jenkinsa. Wykorzystano osobne katalogi robocze, Bubblewrap, izolację procesów i IPC, wyczyszczone środowisko, prywatny HOME, narzędzia tylko do odczytu i brak gniazda Docker. Runner korzystał z sieci hosta na potrzeby dostępu do lokalnego kontrolera i rejestrów pakietów. Shell jest przeznaczony tu wyłącznie do zaufanych rewizji, z możliwością dostępu do poświadczeń jednorazowego runnera.
5. Odczytaj statusy pipeline i jobs, pobierz archiwa przez API, sprawdź SHA i treść ci-report.txt. Porównaj z Jenkins. Zachowaj tylko oczyszczone raporty. Zatrzymaj i usuń własny kontener, wolumeny, sieć i jednorazowe poświadczenia.

| Pipeline | Job | Rewizja | Wynik |
|---|---|---|---|
| 2 | 1 | 5d81e805086b124b8ea7d2199d9fd345a8a70d2d | success, verify 0, 73 testy Node, 11 JVM, BUILD SUCCESS |
| 1 | 2 | de3360142fc01e92c366f40454e5ce901da02488 | failed, verify 1, AssertionError ci-intentional przed Mavenem |

Lint zwrócił valid. Raporty identyczne bajtowo z odpowiednimi artefaktami Jenkinsa #2. Instancja, sieć i runner były tymczasowe. Identyfikatory są lokalne. Nie mają odpowiedników w GitLab.com.
