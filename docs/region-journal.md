# #66 · Odtworzenie po utracie procesu zapisu

Uruchom `node tests/region-oracle.mjs` z katalogu projektu po sprawdzeniu zasad współbieżności Oracle. Test tworzy tymczasową bazę Oracle i lokalny dziennik SQLite. Przerywa wyłącznie własny proces roboczy po zatwierdzeniu operacji, przed aktualizacją projekcji. Ślad zapisuje w prywatnym katalogu `.local/region-*/trace.json`.

Dla jednego syntetycznego konta z limitem 20 źródłem prawdy jest zatwierdzony dziennik. Numer kolejny identyfikuje operację, a para identyfikatora rezerwacji i rodzaju operacji wyklucza powtórzenie. Bieżące pokolenie i region muszą odpowiadać właścicielowi zapisu. W Oracle para regionu i numeru kolejnego identyfikuje kopię. Przed przyjęciem ruchu wymagamy zerowej różnicy. Odtwarzamy brakujący końcowy fragment w kolejności dziennika. Rozbieżność zawartości blokuje gotowość.

W trzech cyklach suma obciążeń wyniosła kolejno 5, 10 i 15. Każda projekcja zawierała trzy rezerwacje i trzy obciążenia. Test obejmuje jeden host i dwie projekcje w tej samej instancji Oracle. Zakłada zaufany identyfikator regionu i dostępność pojedynczego dziennika. Nie potwierdza odporności na utratę hosta, czasu odtworzenia ani przełączenia regionów pod ruchem.
