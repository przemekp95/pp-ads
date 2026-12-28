# #90 · lokalna synteza AWS CDK

Wariant D15.7 do oceny architektury. Lokalna aplikacja działa bez AWS. Brak zgody na provisioning, wdrożenie i wydatki. Do wykonania syntezy wystarczy biblioteka CDK v2, bez CLI AWS, profilu, konta ani zapytań o środowisko.

## Powtórzenie

Wersje Node i npm są takie jak w repozytorium. Pakiet w `infra/cdk` ma oddzielną blokadę zależności. Instalacja offline wymaga już wypełnionej pamięci npm. W pustym środowisku zatrzymaj próbę przy braku paczek.

```sh
cd infra/cdk
npm ci --offline --ignore-scripts --no-audit --no-fund
env -i PATH="$PATH" HOME=/nonexistent node --test synth.test.mjs
env -i PATH="$PATH" HOME=/nonexistent node synth.mjs
```

Powstają ignorowane pliki `cdk.out/PP-eu-central-1.template.json` i `cdk.out/PP-eu-west-1.template.json`. Frankfurt ma 28 zasobów, a Irlandia 27. Uwzględniono [prywatny origin i kolejki](cdk-origin.md). [Budżet i scenariusze kosztów](cost-sensitivity.md) obejmują oba regiony. Walidacja domyślnych reguł CDK traktuje ostrzeżenia jako błędy. Testy korzystają z odrębnego katalogu tymczasowego. Kontrola celowo uszkadza kopie w pamięci, wyłączając blokadę polityki publicznej oraz dodając anonimowy odczyt. Oba warianty muszą zostać odrzucone w każdym regionie.

## Założenia do weryfikacji

- Trzy usługi Fargate, każda po dwie repliki bez publicznego IP. Osobne grupy zabezpieczeń i role zaufania ECS. Ads bez uprawnień S3, Stream czyta wyłącznie `published/*`, Hub zapisuje do `incoming/*`. Brak wdrożonego przepływu promocji materiału między prefiksami.
- S3 z blokadą dostępu publicznego, odmową HTTP, szyfrowaniem SSE-S3, wersjonowaniem i zachowaniem zasobnika po usunięciu stosu. Wersjonowanie nie wystarcza do odtworzenia po utracie regionu.
- Prywatny szyfrowany RDS Oracle SE2 Multi-AZ ze stale zarządzanym hasłem głównym, automatycznymi kopiami przez 14 dni oraz migawką przy usuwaniu. Port 1521 tylko z grup Ads i Stream. Okres retencji, pojemność i licencja są hipotezami. Klasę instancji pozostawiono jako wymagany parametr po ostrzeżeniu walidatora dla wstępnej klasy. Dostępność i warunki licencyjne wymagają osobnego sprawdzenia.
- Alarm CPU dla każdej usługi przy przekroczeniu 80% przez trzy okresy po 60 s. Docelowy ARN tematu alarmowego, VPC, prywatne podsieci w różnych strefach, klasa Oracle i obrazy przypięte przez SHA-256 pozostają parametrami bez wartości domyślnych.

## Granice dowodu

Synteza sprawdza strukturę regionalnych szablonów. Nie potwierdza dostępności usług, przepustowości, cen, migracji ani skuteczności alarmów.  Bramka repozytorium wykonuje instalację z lockfile i oba lokalne zestawy testów.

Przed dalszą oceną #83 potrzebne są projekt komunikacji i ograniczeń egress, prywatne punkty dostępu, role wykonawcze do obrazów, bezpieczna konfiguracja procesów i kont bazodanowych, równoważenie ruchu, CDN, logi i test alarmów. Dwie definicje regionalne nie zapewniają replikacji ani failover. Oddzielnej zgody i prób wymagają kopie między regionami, przywracanie danych, pomiar RTO/RPO, test utraty regionu i szacunek kosztów.

## Lokalna próba S3 dla Ness

Oracle Free nadal obsługuje trwałe transakcje. SDK JavaScript v3 w wersji przypiętej w tym pakiecie służy wyłącznie do testów. Wysyła zserializowane polecenia do własnego transportu w pamięci, z fikcyjnymi danymi uwierzytelniającymi. Kod nie ładuje profilu AWS. Rejestracja próby otwarcia gniazda TCP oblewa test. Dodatkowy profil Linux odcina sieć osobną przestrzenią nazw. Żadne z tych poleceń nie wywołuje deploy.

Z katalogu repozytorium, po przygotowaniu lokalnej pamięci npm:

```bash
npm --prefix infra/cdk ci --offline --ignore-scripts --no-audit --no-fund
bash scripts/verify-aws.sh --isolated
```

Dla obu regionów próba odczytuje z szablonu ściśle określone reguły Allow. Hub zapisuje do incoming, Stream czyta z published, Ads nie ma uprawnień. Testy obejmują nieistniejący klucz, odmowę, zły prefiks, usunięcie polityki, warunkowy zapis i utratę odpowiedzi po zapisie. Dane w published umieszcza jawna fikstura. Dopasowanie treści po błędzie 412 weryfikuje wyłącznie kod testowy mający dostęp do obu buforów. Nie daje to Hubowi uprawnień do odczytu. Przed prawdziwym wdrożeniem wymagane jest uzgodnienie operacji z trwałym rejestrem i właściwym identyfikatorem wersji.

To model wybranych operacji S3. Nie emuluje całego IAM, wersjonowania, szyfrowania, CDN, RDS, ECS ani zachowania AWS podczas awarii. Pozostałe zasoby sprawdzamy strukturalnie w testach CDK. Nie wykonano testów na koncie AWS.
