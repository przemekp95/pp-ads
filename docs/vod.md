# PP Stream • lokalny katalog VOD

Profil Development obsługuje jednego syntetycznego widza w Polsce, do dwóch sesji w jednym procesie na pętli zwrotnej. Uruchom aplikację z `PP_PROFILE=local` bez trybu pod. Przygotuj [pakowanie i klucze](vod-keys.md), migracje z scripts/isolation.sh (w tym historię) i okładkę przez `npm run media`. Obowiązują [role i kontrola publikacji](publication.md). Wymagany jest odrębny syntetyczny WebM VP9 24 kl./s bez dźwięku, do 16 MiB. Nie używaj pliku udostępnianego już publicznie w demo.

1. Otwórz Media. Jako administrator nadaj dostęp operatorowi. Po zmianie tokenu prześlij film jako operator. Administrator uruchamia FFmpeg dla przyjętego źródła.
2. Jako redaktor wpisz ID, wersję bazową (0 dla nowego tytułu), nazwę, opcjonalną serię i numer odcinka oraz okno praw. Identyfikatory dopuszczają 1–64 znaki ASCII, litery, cyfry, podkreślenie i łącznik. Zachowaj szkic. Wersja docelowa jest o jeden większa od bazowej.
3. Zatwierdź wersję osobno tokenami redaktora, technika i osoby sprawdzającej prawa. Po zatwierdzeniu administrator publikuje. Zmiana nazwy lub serii wymaga nowej rewizji, odrębnej kontroli i przełączenia publikacji.
4. W drugim oknie otwórz `#vod`. Wyszukaj film po nazwie lub serii i wybierz odcinek. Dostępne są testowe tony dla języków polskiego i angielskiego oraz oznaczona ścieżka audiodeskrypcji. Napisy WebVTT opisują sygnał testowy w pierwszych dwóch sekundach. To próba wyboru ścieżek. Brakuje nagrań mowy, prawdziwej audiodeskrypcji i pomiaru synchronizacji na materiale wzorcowym.
5. Wycofaj bieżącą wersję w panelu administratora. Nowy start, odnowienie, licencja i kolejne segmenty mają zostać odrzucone. Odbierz operatorowi dostęp. Zmiana uprawnienia operatora dotyczy przesyłania filmów.

## Granice dostępu

Katalog obejmuje wyłącznie zatwierdzone publikacje PP o prawie `pp/<ID>/eme`, pochodzeniu synthetic i profilu PL/web/vod/AVOD. Okno UTC obejmuje początek i wyklucza koniec. Serwer wiąże podpisany identyfikator sesji z konkretnym kluczem publikacji i sumą źródła. Cookie HttpOnly, SameSite Strict jest ograniczone do ścieżki sesji. Odnowienie po minucie utrzymuje identyfikator, a serwer sprawdza termin do 120 sekund, najpóźniej do końca praw. Restart procesu zamyka wszystkie sesje. Odczyt ciphertext z wewnętrznego bufora nadal wymaga potwierdzenia aktualnej publikacji w Oracle. Trasa nie zwraca jawnego źródła ani klucza wydawcy. Cofnięcie dostępu nie usuwa już pobranych danych z urządzenia.

Test nie potwierdza weryfikacji geografii ani urządzenia na publicznym CDN, rozproszonego limitu sesji, komercyjnego DRM, licencji kodeków, odbioru na urządzeniach fizycznych ani zgody na dystrybucję. W tym profilu HLS pozostaje zamknięty dla widza do uruchomienia ochrony. Testy historii dotyczą odrębnego syntetycznego profilu, bez identyfikatorów reklamowych.

## Próba przeglądarkowa

Po npm ci, npm run media, npm run build i instalacji Chromium z Playwright przygotuj osobne źródło. Ustaw SHAKA_PACKAGER według instrukcji. Potrzebne są bwrap, FFmpeg i Docker z obrazem Oracle Free. Na NucBox obowiązuje współdzielona rezerwacja dla bazy testowej przez isolatedOracle.

```sh
ffmpeg -nostdin -f lavfi -i testsrc2=s=1920x1080:r=24:d=9 -an -c:v libvpx-vp9 -deadline realtime -cpu-used 6 -threads 3 -pix_fmt yuv420p -g 48 -crf 38 -b:v 0 -fflags +bitexact .local/u1.webm
node --import tsx tests/vod-u1.mjs .local/u1.webm
```

Skrypt zakłada świeże tabele w jednorazowym schemacie PP_DEMO i kieruje obie pule do niego. Sprawdza pętlę aplikacji bez starej migracji SYS i bez potwierdzania izolacji właścicieli. Zachowaj nagrania z .local prywatnie. Wielkość katalogu sprawdza również w transakcji z dodatkowymi wierszami testowymi, którą wycofuje przed odtwarzaniem.

## Wynik lokalny z 27 grudnia 2026

Na bazie 245cf50c z poprawkami S1 próbę wykonano w Chromium 161.0.8219.4 i Oracle Free 23 na syntetycznym materiale 1080p o długości 9 s. SHA-256 źródła wynosi `49693e2db578375634d1555a95d5970c3fa402b2bf95aec36a3c74cdaf8abac4`. Zadanie `40be48b6-3125-4be8-ae74-e6c3755f3fa5` zwróciło 360, 540, 720 i 1080p. Po trzech zatwierdzeniach i publikacji odtwarzacz uzyskał licencję i wyświetlił 12 klatek w pierwszej próbce. Pobrał segmenty wideo reprezentacji 0 i 3 oraz ścieżki 4, 5 i 6. Nie wymuszano zmiany przepustowości. Odnowienie i druga sesja otrzymały HTTP 201, trzecia 403. Po wycofaniu segment o rozmiarze 25 051 B, wcześniej dwukrotnie dostępny z kodem 200, oraz próba odnowienia otrzymały 403.

Zapytanie o serię wykonało po jednym SQL dla 1, 20 i 2 wyników (odpowiednio 2, 2 i 1 ms). Strony zawierały 92, 1505 i 171 B. Plan użył skanu zakresowego indeksu MEDIA_COPY i pojedynczych wyszukań po indeksach MEDIA_RELEASE, MEDIA_GATE i MEDIA_REVISION. Pobranie połączenia zajęło poniżej 1 ms w spoczynku. Serwer zwrócił 92 B bez kompresji zarówno przy identity, jak i gzip. Pomiary 105 oraz 5 ms obejmują różne warunki rozgrzania. Próba nie mierzy czasu pod obciążeniem ani działania rozproszonego CDN.
