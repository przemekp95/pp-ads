# PP Ads, PP Stream i PP TV

Odtwórz film z reklamami, dołącz do kanału telewizyjnego i sprawdź w Oracle, ile emisji rozliczył system. Lokalny pokaz celowo gubi odpowiedź po zapisaniu opłaty. Odtwarzacz ponawia żądanie, a raport pozwala sprawdzić, czy za tę samą emisję naliczono opłatę tylko raz.

[Architektura i przebieg emisji (EN)](docs/service-architecture.md) · [Testy integracyjne](docs/ness.md) · [Uzgodnienie raportów](docs/ness-report.md) · [Plan projektu](PLAN.md)

![PP Stream — odtwarzacz filmu na żądanie](docs/images/stream.png)

## Uruchom pokaz

Na Linuksie przygotuj Node 24.22.3, npm 11.19.1, Docker, JDK 17, Maven 3.9 i FFmpeg. Obraz Oracle Free wskazany w [compose.yaml](compose.yaml) musi już być dostępny w lokalnym Dockerze. Sprawdź [wymagane narzędzia](docs/ness.md), dostępność polecenia `flock` i zwolnij porty 1521, 4321, 4322, 18093 i 18921.

```bash
npm run showcase
```

Przy pierwszym uruchomieniu skrypt może pobrać zależności i Chromium. Przygotowuje syntetyczne media, buduje aplikacje i uruchamia testy na osobnej, tymczasowej instancji Oracle Free. Poczekaj kilka minut na komunikat **Open**. Wszystkie kwoty są symulowane. Pokaz nie wymaga konta AWS.

Wersja angielska działa pod adresami [PP Ads](http://127.0.0.1:4321/?lang=en#ads), [PP Stream](http://127.0.0.1:4322/?lang=en#lab) i [PP TV](http://127.0.0.1:18921/?lang=en). Język możesz też zmienić w każdej aplikacji.

| Co sprawdzić | Gdzie |
| --- | --- |
| Porównaj przełączenie odtwarzacza na reklamę z wstawieniem spotu do playlisty przez serwer. | [PP Stream · CSAI](http://127.0.0.1:4322/#lab) i [HLS · SSAI](http://127.0.0.1:4322/#lab-hls) |
| Otwórz kanał w dwóch kartach. W obu wybierz **Oglądaj na żywo** i porównaj program oraz przerwę reklamową. | [PP TV](http://127.0.0.1:18921/) |
| Porównaj raport kampanii z wynikiem automatycznej kontroli **Panel = REST = Oracle** w terminalu. Panel wymaga roli recenzenta. | [PP Ads](http://127.0.0.1:4321/#campaigns) · [Instrukcja raportu](docs/ness-report.md) |

![PP TV — kanał na żywo z przewodnikiem po programie](docs/images/tv.png)

W terminalu odszukaj wynik **Campaign panel → CSAI → Oracle → signed CSV**. [Test dodatkowej kampanii](tests/demo-campaign.mjs) oczekuje jednego obciążenia w wysokości 0,02 zł, weryfikuje sumę i podpis raportu CSV oraz sprawdza, czy poprzednie rezerwacje pozostały bez zmian.

Co 10 sekund terminal pokazuje stan usług. Liczniki są kumulacyjne od startu danego procesu. Podczas kontrolowanego wyłączenia Ads w testach wstępnych Stream może zarejestrować odpowiedzi 5xx. Po komunikacie **Open** sprawdź, czy licznik nadal rośnie. Zakończ pokaz przez **Ctrl+C**. Skrypt zatrzyma usługi i usunie tymczasową bazę pokazu. Do jednorazowej próby z automatycznym zakończeniem użyj `npm run showcase -- --check`. Ten wariant również uruchamia bazę i testy.

[Skrypt pokazu](scripts/showcase.sh) · [Monitor usług](scripts/showcase-monitor.mjs) · [Zakres demonstracji i ograniczenia](docs/D0.md)

## Weryfikacja zmian

[Public CI](.github/workflows/public.yml) uruchamia `./.codex/verify` na maszynie GitHub z Ubuntu 24.04 dla PR do `main` i zmian na tej gałęzi w publicznym repozytorium. Obejmuje analizę statyczną, kontrolę zależności, testy i budowanie. Przed zatwierdzeniem przebiegu PR z forka sprawdź zmiany w workflow i wywoływanych skryptach. Testy integracyjne Oracle i Chromium wymagają osobnego środowiska. Nie podłączaj lokalnego runnera do publicznego repozytorium.

## Osobne demo na porcie 4317 z trwałą bazą

**Przed aktualizacją istniejącej bazy** przeczytaj [procedurę migracji Oracle](docs/oracle-normalization.md). Pierwszy start Ads zmienia schemat rewizji. Wymaga kopii i zatrzymania starszych procesów.

Wymagane są Node 24.22.3, npm 11.19.1, Docker Compose v2 i FFmpeg. Uruchom `npm ci`, potem `npm run demo`. Otwórz http://127.0.0.1:4317. Test po uruchomieniu wykonuje `node tests/health.mjs`. Zatrzymaj API przez Ctrl+C i bazę przez `docker compose --env-file .local/db.env stop`. Zachowaj plik `.local/db.env` razem z wolumenem Oracle. Przy konflikcie sieci ustaw wolną podsieć w PP_ADS_SUBNET.

Pełna kontrola `./.codex/verify` wymaga Python 3 i actionlint.

FFmpeg musi obsługiwać drawtext i libvpx-vp9. Zainstaluj font DejaVu Sans. Pierwsze uruchomienie pobiera obraz Oracle Free, generuje losowe dane użytkownika lokalnego, tworzy tabele i renderuje dwa nieme materiały syntetyczne. Kolejne uruchomienia używają lokalnych plików. Używaj dokładnie adresu 127.0.0.1, bez proxy. Nie wystawiaj portów publicznie.

### Kontrola lokalnej kampanii

Przy CPM 20 zł i budżecie 0,04 zł dostępne są dwie emisje po 0,02 zł. Limit sesji blokuje ponowną emisję dla A. Po emisji dla B sesja C przechodzi od razu do filmu. Powtórzenie potwierdzenia nie zwiększa wydatków. Reset usuwa historię lokalnej kampanii.

### Testy

Przy uruchomionym demo wykonaj w drugim terminalu `npx playwright install chromium`, `bash tests/media.sh` oraz `npm run e2e`. Testy E2E resetują lokalną kampanię. Nie używaj panelu równolegle. Nagrania są w .local/form, .local/play i .local/proof. Pliki .local/ad.xml, .local/trace.json i .local/media/SHA256SUMS służą do kontroli przebiegu. Pełny test Oracle i Chromium działa lokalnie. Podstawowa bramka CI uruchamia testy jednostkowe bez instancji Oracle.

Profil lokalny używa sesji A, B i C, jednego spotu i lokalnego adresu VAST. Kwoty to symulacja rozliczenia kampanii własnej. Ten profil na 4317 nie obsługuje płatności ani SSAI. Lokalny pokaz SSAI działa w oddzielnym profilu na 4322. Zobacz [ADR 0001](docs/adr/0001-local-demo.md).

### Dwa widoki demo

[PP Ads](http://127.0.0.1:4317/#ads) pokazuje podgląd, formularz, rozliczenie i narzędzia testowe. [PP Stream](http://127.0.0.1:4317/#stream) udostępnia film w ciemnym widoku. Użyj nawigacji na górze, aby zmienić widok bez restartu odtwarzacza. Odświeżenie strony pobiera zapisane ustawienia. Wersja demonstracyjna ma jeden film i trzy sesje. Test `node tests/views.mjs` sprawdza widoki bez zmiany salda.

### Projekt i licencje

- [Number Ticker w 21st.dev](https://21st.dev/@dillionverma/components/number-ticker) Dilliona Vermy. Wersja lokalna na podstawie [kodu Magic UI](https://github.com/magicuidesign/magicui/blob/9a682744230f85cda16d61bce15ba7c4d99248ec/apps/www/registry/magicui/number-ticker.tsx), [MIT](apps/admin/public/MagicUI-LICENSE.txt). Adaptacja dla polskich liczników, ograniczenia ruchu i czytników ekranu. Kwoty pochodzą bezpośrednio z API i pozostają statyczne.
- Instrument Sans, plik dostarczony z Taste Skill, [SIL Open Font License](apps/admin/public/OFL.txt). Ikony lucide-react i animacje Motion z pakietów npm. Okładka Orbity to własna grafika SVG. Brak zdalnych fontów i skryptów w czasie odtwarzania.
- Wskazówki projektowe z Impeccable, Frontend Design i Taste Skill. W repozytorium pozostają implementacja i opis produktu, bez zależności wykonawczej od skilli.

## Kontrola modułów F.2

Użyj Gitleaks 8.30.1 z oficjalnego wydania. Weryfikacja obejmuje historię HEAD, indeks Git, kontrakty obu klientów i negatywne przykłady importów. Przed zatwierdzeniem dodaj sprawdzone pliki do indeksu i wykonaj `./.codex/verify`. Próbę izolacji na nowej bazie wykonaj lokalnie.

Po aktualizacji wykonaj `npm run db && npm run build && npm run isolation` przed `npm start`. Pełne `npm run demo` uwzględnia te kroki. Zachowaj również prywatny plik .local/stream.env razem z wolumenem. Próba izolacji wymaga dwóch odczytów właścicieli i dwóch odmów ORA-00942. Szczegóły w [ADR 0002](docs/adr/0002-module-boundaries.md).

## Kampanie własne

Po uruchomieniu demo przejdź do [Kampanii](http://127.0.0.1:4317/#campaigns). Pierwszy start generuje prywatny plik `.local/roles.env` z wartościami AUTHOR_TOKEN i REVIEWER_TOKEN. Wklej w panelu samą wartość odpowiedniej roli. Po zapisaniu szkicu prześlij syntetyczny plik `.local/media/spot.webm`, rozłącz sesję i użyj roli recenzenta. Po akceptacji wróć do roli autora. Dwa lokalne tokeny umożliwiają test rozdzielenia ról. To samo konto systemowe może odczytać oba, więc nie jest to dowód autoryzacji przez dwie osoby na produkcji.

[REST v1](docs/house.md) ma osobne tabele. Reset starego demo nie usuwa kampanii v1. Testy `npm run house:http` i `npm run house:ui` wymagają działającej aplikacji i zachowują syntetyczne kampanie z historią. Test `npm run house:store` wymaga buildu i Oracle, usuwa tylko własne rekordy. Przy cofnięciu buildu zachowaj schemat i prywatne pliki.

## PP Stream z kampaniami v1

[Podgląd AVOD](http://127.0.0.1:4317/#avod) wybiera aktywny spot z panelu. Nowe formularze domyślnie wskazują syntetyczną Orbitę. [Macierz decyzji, podpis, ograniczenia i testy](docs/decisions.md). Po aktualizacji uruchom ponownie npm run demo, aby wygenerować lokalny klucz wystawcy. Nie używaj tego trybu do rozliczeń.

## D0 Development • praca bez AWS

Wersjonowane założenia lokalne i ograniczenia produkcyjne opisuje [D0](docs/D0.md). Próbę eksportu i importu na dwóch pustych instancjach opisuje [Oracle Free](docs/oracle-rehearsal.md). Do testowego logowania uruchom `bash scripts/sso.sh start`, a w zakładce Kampanie wybierz Keycloak. Szczegóły, testy i ograniczenia w [instrukcji OIDC](docs/keycloak.md). Używaj tylko syntetycznych kont. Nie przesyłaj plików z .local.

## Lokalne próby D0 Development

[Oracle](docs/oracle-rehearsal.md) · [Keycloak](docs/keycloak.md) · [Kubernetes i k6](docs/kubernetes.md)

## Lokalne media i wymiana

[Panel mediów](http://127.0.0.1:4317/#media) · [Ingest](docs/probe.md) · [Kontrole redakcyjne](docs/editorial.md) · [Webhooki](docs/webhook.md) · [Ponowienia i porównania](docs/delivery.md)

[Publikowanie i wycofywanie całych wersji](docs/publication.md)
