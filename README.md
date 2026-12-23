# PP Ads i PP Stream

Prywatne monorepo PP Solutions P.S.A. dla platformy reklamowej, VOD i kanału OTT 24/7. Obecny etap obejmuje plan i backlog. Aplikacja czeka na implementację.

[Plan i warunki wydania](PLAN.md) · [Projekt](https://github.com/users/przemekp95/projects/3/views/1) · [Zadania](https://github.com/przemekp95/pp-ads/issues) · [Kamienie milowe](https://github.com/przemekp95/pp-ads/milestones)

Zacznij od [lokalnego środowiska](https://github.com/przemekp95/pp-ads/issues/1) oraz [decyzji produktowych](https://github.com/przemekp95/pp-ads/issues/5). Przed zamknięciem zadania dołącz wynik weryfikacji i dowody bez danych klientów. Wdrożenie i sprzedaż wymagają odrębnych autoryzacji.

## Uruchomienie lokalne

Wymagane Node 24.22.3, npm 11.19.1, Docker Compose v2 i FFmpeg. Uruchom `npm ci`, potem `npm run demo`. Otwórz http://127.0.0.1:4317. Test po uruchomieniu wykonuje `node tests/health.mjs`. Zatrzymaj API przez Ctrl+C i bazę przez `docker compose --env-file .local/db.env stop`. Zachowaj plik .local/db.env razem z wolumenem Oracle. Przy konflikcie sieci ustaw wolną podsieć w PP_ADS_SUBNET.

Szablony base i npm z przemekp95/pipeline-templates, rewizja 658b1f6. Pełna kontrola `./.codex/verify` wymaga Python 3 i actionlint.
