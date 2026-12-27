# Lokalna kontrola źródła M.2

Na hoście Linux z aktywnymi przestrzeniami nazw użytkownika używamy
`/usr/bin/bwrap` (sprawdzone 0.11.1), `/usr/bin/prlimit` i
`/usr/bin/ffprobe` (8.0.1). Wymagany układ bibliotek /usr/lib i /usr/lib64.
Po wygenerowaniu źródeł przez `npm run media` uruchom w katalogu repozytorium:

```sh
node --import tsx --test tests/probe-batch.ts
node --permission --allow-fs-read=. tests/probe-denied.mjs
```

Seria mierzy wynik funkcji probe dla 100 różnych sum SHA-256. Używa dwóch
syntetycznych nagrań z 80 wariantami komentarza, 10 obciętych plików
i 10 uszkodzonych segmentów. Osobno sprawdza przeciążenie i brak zgody
Node na proces potomny. Odbiór HTTP oraz zapis w bazie wymagają oddzielnej próby.

Profil D0 odpowiada nagłówkowi WebM z scripts/media.sh, ze znaną długością
segmentu, jedną niemą ścieżką VP9 24 kl./s do 1920 × 1080, 120 s i 16 MiB.
Inny poprawny wariant WebM może zostać odrzucony. Sonda porównuje liczbę
zdekodowanych klatek z czasem zadeklarowanym w kontenerze. OK nie jest zgodą na publikację.

Proces sondy ma izolowaną sieć i PID, pusty system plików poza bibliotekami,
prlimit i ffprobe tylko do odczytu. Wejście wyłącznie przez stdin z wymuszonym
demultiplekserem Matroska i protokołem pipe. Limit przestrzeni adresowej
768 MiB, 4 s CPU, 8 s czasu rzeczywistego, 32 deskryptory, wyłączone zrzuty
pamięci, limit odpowiedzi 16 KiB na strumień. Dwie sondy jednocześnie na proces API.
Brak izolacji, timeout, przeciążenie lub nierozpoznany błąd narzędzia zwracają
PROBE_UNAVAILABLE. Sprawdź najpierw narzędzia i próbę ze spotem, potem ponów.
INVALID_MEDIA wymaga sprawdzenia źródła i profilu. W obu przypadkach blokuj
dalsze przetwarzanie. Nie uruchamiaj sondy poza izolacją.

## Panel i zapis

`npm run demo` przygotowuje profil Docker Compose i lokalne klucze w prywatnym pliku .local/media.env. Na hoście otwórz http://127.0.0.1:4317/#media. Administrator korzysta z MEDIA_ADMIN_TOKEN, operator z MEDIA_OPERATOR_TOKEN. Uprawnienie dotyczy jednego operatora testowego. W środowisku testowym nie podłączamy tych kluczy do rzeczywistej tożsamości. Przed sondą sprawdzamy uprawnienie, a przy zapisie w transakcji blokujemy wiersz i ponownie kontrolujemy jego wersję. Cofnięcie i ponowne nadanie również zmieniają wersję.

POST /api/v1/media/role z polem enabled zmienia rolę i zapisuje audyt. POST /api/v1/media/ingest przyjmuje video/webm i x-content-sha256. Oracle przechowuje źródło wraz z wynikiem pod kluczem wyliczonym z roli, sumy pliku i zadeklarowanej sumy. Identyczny plik i deklaracja dla tej samej roli zwracają poprzedni identyfikator, także po utracie odpowiedzi. Walidacja jest powtarzana. Przekroczenie limitu wejścia zwraca 413, brak sondy 503. Kwarantanna nie jest dostępna do publikacji. Skrypt ingest.sql zwiększa wyłącznie pierwotny lokalny limit 2 MiB schematu PP_STREAM do 256 MiB na potrzeby BLOB. To limit testowy bez automatycznej retencji. Przywracając poprzednią wersję, zachowaj wolumen i klucze. Nie uruchamiaj testów zmieniających rolę na współdzielonej bazie.

## Rejestr odbioru M.2

Na osobnej, świeżej instancji z [profilu odbiorowego](publication.md#powtórzenie-prób)
przygotuj migracje, API i tokeny zgodnie z tą instrukcją. Uruchom w katalogu
repozytorium z tym samym środowiskiem co API. Nie używaj bazy współdzielonej.

```sh
set -eu
umask 077
dir=$(mktemp -d .local/m2-run.XXXXXXXX)
git rev-parse HEAD > "$dir/version.txt"
node tests/ingest-http.mjs > "$dir/registry.json"
node tests/ingest-ui.mjs
node tests/ingest-replay.mjs
node tests/ingest-revoke.mjs
```

Po udanym teście HTTP plik prywatny `registry.json` zawiera identyfikatory
100 paczek, sumy zadeklarowane i obliczone, wynik, przyczynę, długość nagrania
oraz rewizję uprawnienia. Test porównuje wynik HTTP z rekordem Oracle i sumą
BLOB. Oczekujemy 80 nagrań po 10 s i 20 wpisów kwarantanny. W 10 przypadkach
CHECKSUM nie wywołujemy sondy. Pozostałe 10 to INVALID_MEDIA. Rejestr obejmuje
też trzy zmiany roli w tej serii oraz HTTP 403 dla ponowienia pierwszej paczki
po cofnięciu uprawnienia. Osobne próby sprawdzają panel Chromium, ponowienie
przez administratora i zmianę roli w trakcie przesyłania. Wynik nie potwierdza
praw do publikacji ani odtwarzania po zmianie wersji.
