# GitHub Actions dla prywatnego demo

Zadania verify, plan i report zachowują kroki szablonów, uprawnienia i progi. Każde wymaga kompletu etykiet self-hosted, linux, x64, pp-ads-ness. Nie ma awaryjnego przejścia na maszyny GitHuba. Cache zdalny Node i Go jest wyłączony. Nie dodawać publikacji artefaktów do profilu 0 zł. Bez runnera zadanie pozostanie w kolejce.

Runner obsługuje wyłącznie to repozytorium i jeden sprawdzony job. Przed rejestracją sprawdź źródło PR, wszystkie commity, workflow i kolejkę. Odrzuć nieznane zmiany. Etykieta nie zastępuje kontroli uprawnień. Dla każdej próby uruchom oddzielną nakładkę qcow2 na czystym Ubuntu 24.04 w QEMU/KVM, bez katalogów hosta, agenta SSH, profili chmurowych i gniazda Docker hosta. Używaj NAT z ograniczeniem ruchu do sieci prywatnych. Rejestruj przez GitHub JIT tylko dla tego repo. Dane rejestracji przesyłaj kanałem prywatnym. Nie zapisuj ich w repo, logach ani obrazach bazowych. Docker w gościu daje wysokie uprawnienia w tej maszynie.

Profil lokalny używa 6 vCPU, 12 GiB RAM i dysku wirtualnego 70 GiB. Ma własny Docker z Compose v2, przypięty obraz Oracle z compose.yaml, Git, curl, jq, unzip, Python 3, FFmpeg, k6, ShellCheck, JDK 17 i Maven 3.9.14. Narzędzia Node i Go są w lokalnym katalogu toolcache runnera. Użyj wersji Node i npm z projektu. Sprawdź sumę archiwum runnera z API GitHuba.

Po zakończeniu odbierz wynik z GitHuba, sprawdź usunięcie rejestracji, zatrzymaj VM i usuń jednorazową nakładkę. Nie uruchamiaj ponownie użytego dysku. Dla main oraz raportu czasu powtórz procedurę na nowych dyskach. Przy awarii pozostaw zadanie do poprawy i powtórzenia na własnej VM. Nie pomijaj kontroli ani nie zmieniaj ochrony gałęzi.
