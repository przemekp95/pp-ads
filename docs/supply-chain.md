# Lokalny SBOM i podpisy obrazów PP

Próba #63 na Linux amd64, Node 24.22.3, jose 6.3.1 i Trivy 0.71.1. Kod próby na bazie `7b9c4205ee1aed4b0b8f619feafc2fa1d16f3d78`. Sprawdzono dwa starsze obrazy techniczne z próby K92 oznaczone `71dc43b`. Nie ustalono tożsamości wydawcy ani zgodności obrazów z bieżącym kodem. Klucz Ed25519 powstał w pamięci na potrzeby jednej próby. Podpisy są lokalnymi plikami JWS poza rejestrem.

## Odtworzenie

Potrzebne są zależności projektu, Docker z lokalnym gniazdem `/var/run/docker.sock`, wskazane niżej obrazy, lokalne narzędzie Trivy z przygotowaną pamięcią podręczną i miejsce tymczasowe w `/dev/shm`. Uruchom w katalogu projektu. Narzędzie czyta wyłącznie dwa wskazane obrazy. Blokuje rejestr zdalny jako źródło, aktualizacje baz i telemetrię Trivy. Nie uruchamia kontenerów ani nie zapisuje archiwów obrazów jako dowodów.

```sh
node --test infra/supply-chain/proof.test.mjs
node infra/supply-chain/proof.mjs create
```

Po PASS zapisz osobno ścieżkę prywatnego katalogu i odcisk SHA-256 klucza publicznego w formacie DER SPKI. Dla każdej nowej próby powstaje nowy klucz. Do weryfikacji istniejącej próby użyj wcześniej zachowanego odcisku. Nie przyjmuj go z niezweryfikowanego zestawu plików. Polecenie zastosowane do poniższej próby to

```sh
node infra/supply-chain/proof.mjs verify .local/supply-jCLUIK 08242e9bd2d14a8ac1e66ac25c9f507dcf36c9650d53ddfd3d53dbd67bbb3e02
```

Każdy podpis obejmuje cel próby, repozytorium obrazu, tag, skrót indeksu OCI, platformę i SHA-256 dokładnych bajtów SBOM. Weryfikator porównuje lokalny tag i ID z przypiętym skrótem, sprawdza odcisk i podpis, ponownie skanuje obraz po skrócie i wymaga identycznego wyniku po normalizacji. Sukces wymaga PASS oraz kodu 0 dla obu obrazów. Przy rozbieżności wstrzymaj odbiór i sprawdź wersje narzędzi, skrót obrazu oraz źródło klucza. Zachowaj pierwotny dowód.

## Wynik

| Obraz              | SHA-256 indeksu OCI                                                | Unikalne pakiety                   | SHA-256 pliku CycloneDX                                            |
| ------------------ | ------------------------------------------------------------------ | ---------------------------------- | ------------------------------------------------------------------ |
| pp-ads:k92-71dc43b | `7ddb9b91da8246cc8218363c74e3fe698b3e255310f12304b4b6e27efe1502f5` | 579 (288 Debian, 288 npm, 3 Cargo) | `df32f76122d701a3284cd771b69a6f92a8a4d3897b75bd7d8dfb6d465c52ccf9` |
| pp-hub:k92-71dc43b | `cd6e616ca25d77f55d30c47972126d552a3206b854bb9cfa2dfdd129b9d9e798` | 248 (88 Debian, 146 npm, 14 Maven) | `7e966184447016888d8dee338de47bf14d3e2ddf4a9e54fe1a0df5857c17f9d7` |

Trzy testy obejmują odmowy dla podmienionego obrazu, skrótu, repozytorium, klucza, podpisu i SBOM. Kontrolują obecność pakietów systemowych oraz oracledb lub media-hub i odrzucają brakujące dane identyfikacyjne. Uruchomienie weryfikatora z błędnym odciskiem zakończyło się kodem 1.

Zminimalizowany CycloneDX 1.7 zawiera nazwy, wersje i PURL pakietów po usunięciu kwalifikatorów i podścieżek. Wspólne współrzędne liczą się raz. Pominięto obiekty grupujące, graf, ścieżki, zmienne środowiskowe, opisy i adresy źródeł. Wynik zależy od danych rozpoznanych przez Trivy. Nie potwierdza pełnego spisu każdego pliku, zgodności licencji, braku podatności, autentyczności wcześniejszego procesu budowania ani kontroli przy wdrożeniu. Odbiór produkcyjny wymaga osobnego podpisania kandydata zaufanym kluczem wydawcy oraz niezależnej kontroli bezpieczeństwa.
