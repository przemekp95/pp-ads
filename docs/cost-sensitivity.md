# #83 · Budżet i wrażliwość kosztów AWS

## Zakres lokalny

Zakładamy jedno wydzielone konto testowe dla Frankfurtu i Irlandii. W [szablonie CDK](../infra/cdk/stack.mjs) Frankfurt definiuje jeden miesięczny budżet kosztów całego konta, bez filtra regionu. Obejmuje to również pozycje globalne. Frankfurt ma 28 zasobów, Irlandia 27. Taki układ wymaga ponownego projektu przy odrębnych kontach, współdzielonym koncie lub niezależnym uruchomieniu Irlandii.

Wymagane parametry to zatwierdzony limit w USD (`MonthlyLimitUsd`, minimum techniczne 0,01) oraz adres odbiorcy (`BudgetEmail`, NoEcho). Oba pozostają bez wartości domyślnej. Powiadomienia dotyczą kosztu rzeczywistego po przekroczeniu 70%, 90% i 100% limitu. Równość z progiem nie wystarcza. Alarm nie zatrzymuje wydatków. Usunięcie stosu we Frankfurcie usuwa również definicję budżetu.

## Arkusz miesięczny

Z katalogu repozytorium po [instalacji offline](cdk.md) wykonaj poniższe polecenia. Zapisz arkusz prywatnie, a przed ostatnim poleceniem uzupełnij dane. Nie zastępuj nieznanych kosztów zerami.

```sh
cd infra/cdk
env -i PATH="$PATH" HOME=/nonexistent node --test synth.test.mjs cost.test.mjs s3.test.mjs
env -i PATH="$PATH" HOME=/nonexistent node synth.mjs
node cost.mjs --template
node cost.mjs < ../../.local/approved-costs.json
```

- `currency` wymaga USD. W `source` wskaż identyfikator i datę kalkulacji, wersję konfiguracji, profil ruchu ×1 oraz założenia awarii. Zachowaj źródła stawek i ewentualnego przeliczenia walut przy kalkulacji. Program nie pobiera cen ani kursów.
- Uzupełnij niezależne miesięczne profile `normal` i `failover`. W drugim uwzględnij czas awarii Frankfurtu, dodatkową moc w Irlandii, odtworzenie i powrót oraz nadal należne koszty Frankfurtu.
- Przypisz każdy koszt dokładnie raz do `eu-central-1`, `eu-west-1` albo `shared`. Kategorie obejmują Fargate, RDS, MediaLive, MediaPackage, CloudFront, żądania, transfer między regionami, SSAI, support i pozostałe koszty. W ostatniej pozycji uwzględnij m.in. składowanie, kopie, sieć i monitoring. Wydziel żądania tylko wtedy, gdy nie są już zawarte w innej kategorii.
- Dla każdej pozycji podaj miesięczne koszty w całkowitych centach USD. Pole `fixed` obejmuje część niezależną od ruchu, a `traffic` część zależną od ruchu przy ×1. Zera wymagają uzasadnienia w źródle. Brakujące wartości, kwoty ujemne i dodatkowe pola przerywają obliczenia.

Dla każdego profilu i mnożnika ×0,5, ×1 i ×3 wynik to suma `fixed + mnożnik × traffic` w podziale na regiony i koszty wspólne. Wyniki w USD zachowują połowę centa. Model liniowy nie prognozuje progów taryfowych, rabatów ani skoków liczby instancji. Przy zmianie progu trzeba przeliczyć odpowiedni profil z aktualnej wyceny.

## Granice weryfikacji

Testy offline sprawdzają szablony, progi i arytmetykę na danych syntetycznych. Brakuje zaakceptowanego limitu, wycen, wdrożenia obu środowisk, próby dostarczenia alarmów, odtworzenia i cofnięcia zmian. Etap F pozostaje otwarty. Każde działanie w AWS wymaga osobnej zgody.
