# PP Ads i PP Stream • pokaz techniczny

## Start od pustej bazy

W katalogu pp-ads na przygotowanym Linuksie potrzebne są Node i npm z repozytorium, Playwright Chromium, JDK 17, Maven 3.9, Docker z lokalnym obrazem Oracle z compose.yaml, Bash, ss, curl, OpenSSL, bwrap, prlimit, FFmpeg z libvpx i libx264, ffprobe, font DejaVu Sans oraz narzędzia repozytorium z README. Wymagane wolne porty 1521, 4321, 4322 i 18093. Lokalny profil 4317 może działać równolegle. Używaj tylko syntetycznych mediów. Przy braku obrazu skrypt przerywa próbę.

```bash
npm ci
npm run media
./.codex/check quick
./.codex/verify
bash scripts/ness.sh --show
```

Przygotuj pokaz kilka minut wcześniej. Poczekaj na końcowy komunikat Open. Bez flagi --show próba automatycznie kończy procesy i usuwa tylko własny kontener z wolumenem testowym. W trybie pokazu zakończ Ctrl+C. Katalog .local/ness.* zawiera prywatne logi. Nie pokazuj plików środowiska, ruchu z podpisami ani nagłówków autoryzacji.

## Przebieg rozmowy

1. **Architektura, 1 minuta.** Pokaż /api/health na 127.0.0.1 na portach 4321 i 4322. Ads odpowiada za kampanie i saldo, Stream za film. Java na 18093 sprawdza odwzorowanie dwóch syntetycznych formatów. W wynikach startu wskaż Stream → Hub A i B. Podgląd nie zapisuje importu u dostawcy.
2. **CSAI, 2 minuty.** Otwórz http://127.0.0.1:4322/#rolls w Chromium. Zaznacz symulację utraty odpowiedzi, rozpocznij seans. Oddzielny element wideo pokazuje spot na początku, przy połowie 90-sekundowego filmu i po nim. Pierwsza klatka uruchamia potwierdzenie. Przy powtórzeniu widzisz duplikat bez dopłaty.
3. **SSAI, 1 minuta.** Otwórz http://127.0.0.1:4322/#hls i wybierz Odtwórz. W Network filtruj po .ts, bez otwierania nagłówków. FFmpeg tworzy segmenty na podstawie wybranych kreacji. Jeden strumień HLS ma 12 sekund filmu i trzy spoty po 10 sekund. Widoczne przerwy zaczynają się w sekundzie 0, 16 i 32. Pobranie pliku nie obciąża kampanii.
4. **Odporność, 1 minuta.** Pokaż wyniki automatycznej próby. Bez działającego Ads HLS zachowuje 6 segmentów filmu, z Ads ma ich 21. Druga próba przerywa odpowiedź HTTP po zapisie, zatrzymuje proces Ads w trakcie CSAI i przywraca go przed końcem. Mid-roll pominięty, post-roll wraca. Powtórzenie nie nalicza kolejnej opłaty.
5. **Oracle, 1 minuta.** Przed ręcznym pokazem test sprawdza 12 unikatowych obciążeń po 20 000 mikro-PLN i jedno zwolnienie za zero. 4 pre, 3 mid i 4 post oraz 1 osobna próba księgi. Suma testowa 0,24 zł. PL/SQL wykrywa celową rozbieżność w obliczeniu kontrolnym. Kolejne ręczne seanse zmieniają saldo. Brak rzeczywistych płatności.

## Dodatkowe dowody

Osobne uruchomienie `PP_MEASURE=1 bash scripts/ness.sh` po zatrzymaniu pokazu dokłada 21 zwolnień do pomiaru raportu po sprawdzeniu salda. Potrzebne lokalne obrazy z infra/observability/verify.sh. Prometheus i Grafana sprawdzają próbki z trzech usług w osobnej sieci. To kontrola zapytań i liczników, bez ciągłego monitorowania. W trakcie --show można uruchomić `bash tests/load/d15/run.sh` po przygotowaniu JMeter według docs/load-d15.md.

## Granice pokazu

- Zgoda D0 Development obejmuje tylko lokalny pokaz. Pozostają testy wycofania trzech niezależnych wersji, rzeczywistego klastra, dwóch integracji partnerów, federacji i silników CI.
- SSAI ma jeden wariant H.264 bez audio i 12 sekund syntetycznego filmu. Segmenty żyją w pamięci jednego procesu. Pauza przekraczająca ważność podpisu wymaga nowej decyzji. Ochrona treści, ABR, DASH, DRM i obsługa urządzeń wymagają dalszych prac.
- Pokaz mierzy pierwszą klatkę i deduplikację. Podpisany kontekst nie stanowi niezależnego dowodu odtworzenia. Brakuje produkcyjnej autoryzacji raportu, pełnych zdarzeń, kliknięć, korekt i rozrachunku. Profil XML testowany osobno. Odbiór U5 pozostaje otwarty.
- Jenkinsfile oraz GitLab CI wymagają przebiegów na właściwych silnikach. Synteza CDK jest lokalna. Bez autoryzacji nie uruchamiać AWS, sprzedaży ani produkcji.
