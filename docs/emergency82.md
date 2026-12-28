# Odebranie dostępu w sytuacji awaryjnej

Lokalne ćwiczenie [#82](https://github.com/przemekp95/pp-ads/issues/82) sprawdza krok 3 [procedury dostępu awaryjnego](access82.md#procedura-awaryjna-do-przećwiczenia) i część kontroli po odebraniu uprawnień. Dwie firmy testowe mają pracowników o identycznych nazwach i pliki o tym samym identyfikatorze. Wszystkie dane są syntetyczne.

## Procedura

1. Zaufany sterownik łączy [sprawę](../apps/api/c1/emergency.ts) z aktywną sesją wskazanego pracownika. Katalog określa firmę, identyfikator użytkownika i wersję członkostwa. Uprawnienie obejmuje tylko usunięcie tego członkostwa. Właściciel i personel PP nie mogą być celem tej procedury.
2. Operator PP po lokalnym MFA składa wniosek przez `request`. Od tej chwili biegnie pięciominutowy limit przyjęty na potrzeby ćwiczenia. Do innej sesji tego samego operatora nie można przenieść zgody.
3. Właściciel tej firmy sprawdza w `audit` sprawę, cel, operatora i termin. Może zatwierdzić przez `approve` albo zamknąć sprawę przez `revoke`. Operator nie może sam zatwierdzić wniosku. Zatwierdzenie nie przedłuża terminu.
4. Operator wywołuje `execute`. Sterownik ponownie sprawdza sesje, uprawnienia, czas i tożsamość członkostwa. Używa istniejącego `CompanyDirectory.remove` w ramach zgody właściciela. Operator nie dostaje sesji właściciela ani roli administratora. Uprawnienie wygasa po jednym użyciu. Ponowienie wymaga nowej sprawy. Przy błędnym lub cofniętym czasie sterownik zamyka sprawę.
5. Sprawdź odmowę ponownego użycia, obu sesji usuniętego pracownika, logowania na podstawie dawnego członkostwa, odczytu z pamięci podręcznej, linku i zadania w kolejce. Potwierdź działanie konta odczytu w tej samej firmie oraz niezależnej kolejki w drugiej firmie.

## Wynik

W [czterech testach](../tests/c1-emergency.test.ts) potwierdzono powyższe kontrole, jednostronne cofnięcie zgody, odmowę po wylogowaniu właściciela lub operatora i po odebraniu roli PP. Usunięcie i ponowne zaproszenie pracownika z tym samym identyfikatorem nie przeniosło upoważnienia. Wniosek zatwierdzony w 299 999 ms odrzucono przy próbie wykonania w 300 000 ms.

Historia sprawy zawiera kolejno wniosek operatora, zatwierdzenie przez właściciela, wykonanie przez operatora i automatyczne cofnięcie upoważnienia. Osobno sprawdzono odmowy i pojedynczy wpis usunięcia członkostwa w katalogu. Zdarzenia zawierają czas, termin, identyfikator sprawy, firmę, cel, wersję członkostwa, wykonawcę i wynik. Przy nierozpoznanej lub obcej sesji wykonawca pozostaje pusty. Historia nie zawiera linku do pliku ani sekretów MFA.

Baza `b35f122366550dc423cbb4b102943812dc43f373` z lokalnymi zmianami w `test/accept145`. Linux, Node 24.22.3. Po instalacji zależności wykonaj w katalogu projektu poniższe polecenie. Łącznie z kontrolami członkostwa, zasobów i federacji przeszły 32 testy.

```sh
node --import tsx --test tests/c1-company.test.ts tests/c1-emergency.test.ts tests/c1-resources.test.ts tests/federation-oidc.mjs
```

| Plik                       | SHA-256                                                          |
| -------------------------- | ---------------------------------------------------------------- |
| apps/api/c1/emergency.ts   | 74a957a1bbff29b0b12c56a0c3df0461a7a9d5d00a818183aef6833dd918d041 |
| tests/c1-emergency.test.ts | c85fb0cc5f1787e5e2043fb52fbda6043b443cfe54971f687ff3f0d57b51a89e |

## Granice próby

Sterownik działa w jednym procesie i potrzebuje aktywnej sesji docelowej oraz dostępnego właściciela. Sprawa i historia istnieją w pamięci. Przekroczenie terminu jest wykrywane przy kolejnej uprawnionej próbie. W teście użyto kontrolowanego zegara i symulacji MFA. Nie sprawdzono odwołania konta u dostawcy, chmurowego IAM, trwałego dziennika po restarcie ani współbieżności wielu replik. Ćwiczenie nie rozstrzyga pozostałych kryteriów #82.
