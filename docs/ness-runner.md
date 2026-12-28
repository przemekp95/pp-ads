# GitHub Actions dla prywatnego demo

## Granica zaufania

Lokalne VM obsługują wyłącznie prywatne repozytorium o ID 1508699508 i właścicielu 33417144. CI dopuszcza push na main oraz PR właściciela z tego samego repozytorium do main. Raport czasu wymaga zakończenia CI dla push na main. Ponowienie przez innego użytkownika jest niedozwolone. Pominięte zadanie nie daje dowodu odbioru.

Warunek w YAML nie zabezpiecza przed zmienionym workflow z forka. Kontroler na hoście musi niezależnie potwierdzić prywatność, właściciela, rewizję i kolejkę przed startem VM i rejestracją JIT. Nie podłączaj stałego runnera. Przy zmianie widoczności należy wstrzymać rejestracje, sprawdzić brak aktywnych maszyn, runnerów i oczekujących zadań oraz wyłączyć Actions przed otwarciem repozytorium. Po publikacji lokalne zadania pozostają wyłączone. Zewnętrzny PR wymaga osobnego przeglądu i izolowanej weryfikacji bez dostępu do hosta.

## Uruchomienie

Zadania verify, plan i report zachowują kroki szablonów, uprawnienia i progi. Każde wymaga kompletu etykiet self-hosted, linux, x64, pp-ads-ness. Nie ma awaryjnego przejścia na maszyny GitHuba. Cache zdalny Node i Go jest wyłączony. Nie dodawać publikacji artefaktów do profilu 0 zł. Bez runnera zadanie pozostanie w kolejce.

Runner obsługuje wyłącznie to repozytorium i jeden sprawdzony job. Przed rejestracją sprawdź źródło PR, wszystkie commity, workflow i kolejkę. Odrzuć nieznane zmiany. Etykieta nie zastępuje kontroli uprawnień. Dla każdej próby uruchom oddzielną nakładkę qcow2 na czystym Ubuntu 24.04 w QEMU/KVM, bez katalogów hosta, agenta SSH, profili chmurowych i gniazda Docker hosta. Używaj NAT z ograniczeniem ruchu do sieci prywatnych. Rejestruj przez GitHub JIT tylko dla tego repo. Dane rejestracji przesyłaj kanałem prywatnym. Nie zapisuj ich w repo, logach ani obrazach bazowych. Docker w gościu daje wysokie uprawnienia w tej maszynie.

Profil lokalny używa 6 vCPU, 12 GiB RAM i dysku wirtualnego 70 GiB. Ma własny Docker z Compose v2, przypięty obraz Oracle z compose.yaml, Git, curl, jq, unzip, Python 3, FFmpeg, k6, ShellCheck, JDK 17 i Maven 3.9.14. Narzędzia Node i Go są w lokalnym katalogu toolcache runnera. Użyj wersji Node i npm z projektu. Sprawdź sumę archiwum runnera z API GitHuba.

Po zakończeniu odbierz wynik z GitHuba, sprawdź usunięcie rejestracji, zatrzymaj VM i usuń jednorazową nakładkę. Nie uruchamiaj ponownie użytego dysku. Dla main oraz raportu czasu powtórz procedurę na nowych dyskach. Przy awarii pozostaw zadanie do poprawy i powtórzenia na własnej VM. Nie pomijaj kontroli ani nie zmieniaj ochrony gałęzi.

## Równoległy pokaz HLS na NucBoxie

Na przygotowanym hoście użyj prywatnego pomocnika `.local/runner.eSfO/run-parallel` przez Bash z ID zakolejkowanego przebiegu i pełnym sprawdzonym SHA. Obowiązują te same reguły JIT, izolacji i kontroli kolejki. Pamięć dostępna przed startem musi wynosić co najmniej 48 GiB, a wolne miejsce w /dev/shm co najmniej 24 GiB. To warunki dla tej konfiguracji demonstracyjnej. Nie stosować na małym hoście ani do niezaufanego kodu.

Jedyna zmiana względem run-reviewed dotyczy położenia nakładki zapisu. Utwórz prywatny katalog przez mktemp -d w /dev/shm na tmpfs. Skieruj tam argument wyjściowy qemu-img create z niezmienionym obrazem bazowym i uruchom VM przez dowiązanie do tej nakładki. Po wyrejestrowaniu runnera i zakończeniu QEMU usuń dowiązanie, własny plik nakładki i pusty katalog. Po przerwaniu sprawdź stan maszyny przed sprzątaniem. Nie używaj ponownie nakładki. Pamięć tmpfs jest współdzielona i może podlegać wymianie. Nie przenoś tam bazy demonstracyjnej, której trwałość sprawdza test.

Po starcie zadania verify uruchom PP_FAST=1 bash scripts/ness.sh na hoście. Oddzielny dysk zapisu VM ogranicza konkurencję z Oracle o NVMe. Obie ścieżki wykonują rzeczywiste operacje Oracle. Wiersze CSAI pokazują pozycję, etap, status i czas do nagłówków lub błędu, bez tokenów. Status 0 oznacza błąd transportu. Przy braku zasobów rozdziel przebiegi i oznacz wynik jako sekwencyjny.
