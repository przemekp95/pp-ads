# Kubernetes lokalnie • D0 Development

Opcjonalny profil jednorazowy. NestJS, statyczny panel, syntetyczny film i spot oraz Oracle Free współdzielą sieć jednego poda. API nasłuchuje na 127.0.0.1. Brak Service, Ingress, AWS, wolumenów trwałych i płatności. Oracle przechowuje dane w RAM w wolumenie emptyDir o pojemności 6 GiB. Dane przetrwają restart kontenera, ale usunięcie poda je kasuje. Do prób odtworzenia użyj oddzielnego środowiska. Profil wymaga lokalnych tokenów demo, bez SSO.

## Weryfikacja bez klastra

Z katalogu repozytorium wykonaj `bash scripts/kube-check.sh` (kubectl z Kustomize, Python 3 z PyYAML, Bash). Test renderuje zasoby, sprawdza izolację, referencje do sekretów i przygotowanie SQL. Nie sprawdza działania bazy, CNI ani uprawnień konkretnego klastra.

## Próba na istniejącym klastrze deweloperskim

Tylko prywatny, jednowęzłowy klaster lokalny z działającą obsługą NetworkPolicy i wolnym portem 4317 na komputerze. Zaplanuj co najmniej 12 GiB dostępnej pamięci i 3 CPU. Pod rezerwuje 9 GiB na Oracle wraz z danymi. Wymagany jest wyłączony swap na węźle lub limit memory.swap.max równy 0 dla obu kontenerów Oracle. Te same wymagania dotyczą profilu D15. Użyj wyłącznie dedykowanego kubeconfig z kontekstem pp-local prowadzącym bezpośrednio na loopback. Zweryfikuj tożsamość maszyny, uprawnienia i brak tuneli do innych środowisk. Przy braku tych warunków zakończ na kontroli offline.

Buduj z zatwierdzonej rewizji zawierającej profil i obsługę PP_DB_CONNECT. Użyj lokalnego silnika Docker. Przygotowanie obrazu wymaga bezpłatnych źródeł pakietów lub własnego cache. Zapisz SHA rewizji, ID obrazu i wersję klastra. Pakiety systemowe mogą zmienić się między budowami. Nie publikuj obrazu.

```bash
set -euo pipefail
git archive HEAD apps packages package.json package-lock.json tsconfig.json \
  scripts/media.sh tests/health.mjs infra/kubernetes/Dockerfile |
  docker build -f infra/kubernetes/Dockerfile -t pp-ads:local -
```

Zaimportuj obraz oraz dokładny obraz Oracle z compose.yaml do lokalnego magazynu węzła procedurą swojego środowiska. Dla containerd w lokalnym klastrze użyj importu do przestrzeni k8s.io. Sprawdź dostępność pełnego odwołania z digestem Oracle. Pod nigdy nie pobiera obrazów. Brak obrazu kończy się ErrImageNeverPull.

W świeżej sesji Bash bez śledzenia poleceń, po ręcznej weryfikacji kubeconfig, wykonaj poniższe polecenia. Istniejąca przestrzeń pp-demo powinna zatrzymać próbę. Nie usuwaj cudzych zasobów.

```bash
set -euo pipefail
set +x
umask 077
k=(kubectl --kubeconfig "$PWD/.local/pp-local.yaml" --context pp-local)
server=$("${k[@]}" config view --minify -o jsonpath='{.clusters[0].cluster.server}')
[[ $server =~ ^https://127\.0\.0\.1:[0-9]+$ ]] || exit 1
"${k[@]}" create namespace pp-demo
k+=(-n pp-demo)
keys=$(mktemp .local/kube.XXXXXX)
{
  db=$(openssl rand -hex 14)
  printf 'DB_PASS=P%s\n' "$db"
  stream=$(openssl rand -hex 14)
  printf 'STREAM_PASS=S%s\n' "$stream"
  oracle=$(openssl rand -hex 14)
  printf 'ORACLE_PASSWORD=O%s\n' "$oracle"
  for name in AUTHOR_TOKEN REVIEWER_TOKEN ISSUER_KEY; do
    token=$(openssl rand -hex 32)
    printf '%s=%s\n' "$name" "$token"
  done
} >"$keys"
unset db stream oracle token
"${k[@]}" create secret generic pp-local --from-env-file="$keys"
"${k[@]}" create configmap pp-bootstrap --from-file=infra/kubernetes/init.sh \
  --from-file=bootstrap.txt=scripts/stream-bootstrap.sh
"${k[@]}" create -k infra/kubernetes
"${k[@]}" wait --for=condition=Ready pod/pp-demo --timeout=10m
"${k[@]}" port-forward --address 127.0.0.1 pod/pp-demo 4317:4317
```

Przed startem API kontener czeka na wpis Orbita w katalogu Oracle (120 przerw po 3 s, dodatkowo czas zapytań). W drugim terminalu wykonaj `node tests/health.mjs`, potem `node tests/views.mjs` z lokalnym Chromium. Sprawdź pokaz z README, odtworzenie i saldo. Do panelu używaj tylko wartości AUTHOR_TOKEN i REVIEWER_TOKEN z prywatnego pliku wskazanego przez zmienną keys. Nie publikuj logów ani pliku. Zapisz wynik testów, czas gotowości i liczbę restartów. Gdy próba się nie powiedzie, sprawdź zdarzenia poda i stan obu kontenerów. Nie wyłączaj polityki sieciowej.

Zatrzymaj przekierowanie przez Ctrl+C. Po potwierdzeniu, że w przestrzeni są wyłącznie zasoby tej próby, w tej samej sesji usuń ją przez `"${k[@]}" delete namespace pp-demo` oraz usuń wyłącznie utworzony plik przez `rm -- "$keys"`. Cofnięcie polega na powtórzeniu próby z zachowanym lokalnym obrazem poprzedniej rewizji i świeżą bazą.

## Próba lokalna i odtworzenie działania API

W jednorazowej maszynie K3s (4 vCPU, 8 GiB) konfiguracja tylko z IPv6 zakończyła się błędem Oracle ORA-00600. Do powtórki użyj prywatnego IPv4 węzła i podów. Jeżeli po imporcie z opcją --digests containerd widzi tylko tag Oracle, porównaj digest manifestu z compose.yaml. Wyłącznie przy identycznym wyniku dodaj w k8s.io alias pełnej nazwy repozytorium z @sha256 i tym digestem. Sprawdź nazwę w magazynie przed startem.

Na świeżej bazie przez lokalne przekierowanie wykonaj
`k6 run -q --no-usage-report tests/load/decisions.js`.
Domyślnie przez 10 s startują dwie iteracje na sekundę. Każda pobiera kontekst przerwy i decyzję. Wymagane są zero błędów HTTP, zero pominiętych iteracji i 100% poprawnych odpowiedzi z logicznym polem fill. Brak reklamy jest prawidłowy. Próba nie potwierdza emisji, rozliczeń ani wydajności produkcyjnej.

W próbie IPv4 oba kontenery były gotowe po ok. 33 s bez restartów. Katalog, raport i kontrola zdrowia odpowiedziały. k6 uzyskał 20/20 decyzji bez reklamy, p95 HTTP 9,86 ms. W odizolowanym klastrze bez pobierania obrazów wymuszono awarię i przywrócono zachowany obraz.

```bash
"${k[@]}" set image pod/pp-demo api=pp-ads:missing-drill
# Potwierdź ErrImageNeverPull i gotowość 1/2 przed cofnięciem.
"${k[@]}" get pod pp-demo
"${k[@]}" set image pod/pp-demo api=pp-ads:local
"${k[@]}" wait --for=condition=Ready pod/pp-demo --timeout=10m
```

Po cofnięciu odnowiono przekierowanie i powtórzono kontrolę. Wynik to 2/2, jeden restart API, 21/21 decyzji, 0 błędów na 42 żądania, zero pominiętych iteracji i p95 HTTP 91,91 ms. Test dotyczy procesu API w jednym podzie. Awaria regionu i odtworzenie trwałych danych wymagają osobnych prób.
