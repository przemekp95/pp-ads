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

## Dodatkowe dowody

Osobne uruchomienie `PP_MEASURE=1 bash scripts/ness.sh` po zatrzymaniu pokazu dokłada 21 zwolnień do pomiaru raportu po sprawdzeniu salda. Potrzebne lokalne obrazy z infra/observability/verify.sh. Prometheus i Grafana monitorują trzy lokalne usługi przez czas próby w osobnej sieci. Wiersze READY, DOWN i RECOVERED mają pokazać kolejno 0, 1 i 0 aktywnych alarmów. Program sprawdza również 100 niezależnych śladów HTTP. W trakcie --show można uruchomić `bash tests/load/d15/run.sh` po przygotowaniu JMeter według docs/load-d15.md.

## Granice pokazu

- Zgoda D0 Development obejmuje tylko lokalny pokaz. K3s przeszedł skalowanie trzech usług i cofnięcie konfiguracji tego samego obrazu. Pozostają testy wycofania różnych wersji, dwóch integracji partnerów, federacji w panelu i silników CI.
- SSAI ma jeden wariant H.264 bez audio i 12 sekund syntetycznego filmu. Segmenty żyją w pamięci jednego procesu. Pauza przekraczająca ważność podpisu wymaga nowej decyzji. Ochrona treści, ABR, DASH, DRM i obsługa urządzeń wymagają dalszych prac.
- Pokaz mierzy pierwszą klatkę i deduplikację. Podpisany kontekst nie stanowi niezależnego dowodu odtworzenia. Brakuje produkcyjnej autoryzacji raportu, pełnych zdarzeń, kliknięć, korekt i rozrachunku. Profil XML testowany osobno. Odbiór U5 pozostaje otwarty.
- Jenkinsfile oraz GitLab CI wymagają przebiegów na właściwych silnikach. Synteza CDK jest lokalna. Bez autoryzacji nie uruchamiać AWS, sprzedaży ani produkcji.


