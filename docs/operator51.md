# C2.1 · Karta kwalifikacji operatora (#51)

**Wynik na 28 grudnia 2026 r.** Kandydatem z [planu](../PLAN.md) pozostaje
Stripe Checkout z przekierowaniem. Potwierdzono lokalne zachowanie symulatora.
Odbiór integracji z operatorem pozostaje otwarty. Limit wydatków wynosi 0 zł.

W procesie testowym liczba nazw zmiennych z prefiksami `STRIPE_`, `PAYU_`
i `P24_` wynosiła zero. Sprawdzono nazwy bez odczytu wartości.
W śledzonym kodzie płatności występuje adapter `sim`. Nie sprawdzano prywatnych
kont, nie rejestrowano firmy ani nie wysyłano operacji do operatorów.
Ten wynik nie rozstrzyga, czy PP ma dostęp poza środowiskiem próby.

## Ustalenia z dokumentacji operatorów

- [Stripe Sandboxes](https://docs.stripe.com/sandboxes) pozwalają symulować
  płatności bez przepływu pieniędzy. Potrzebny jest dostęp do właściwego
  środowiska. Brakuje potwierdzenia warunków bezkosztowego użycia przez PP.
- [Stripe Checkout](https://docs.stripe.com/payments/checkout) obsługuje
  formularz na stronie Stripe. [BLIK](https://docs.stripe.com/payments/blik)
  pozwala płacić w PLN z potwierdzeniem w aplikacji banku.
  [Macierz dostępności](https://docs.stripe.com/payments/payment-methods/payment-method-support)
  obejmuje Polskę. Dla kart trzeba przetestować także wyzwanie 3D Secure
  i odmowę zgodnie z [instrukcją testowania](https://docs.stripe.com/testing).
  PP nie powinno zbierać numerów kart, CVC ani kodów BLIK. Zakres PCI dla
  faktycznej integracji pozostaje do potwierdzenia zgodnie z
  [wytycznymi Stripe](https://docs.stripe.com/security/guide).
- **Przelewy24 przez Stripe pozostaje poza proponowaną próbą.**
  [Ograniczenia P24](https://docs.stripe.com/payments/p24) wykluczają
  m.in. agencje reklamowe i usługi marketingowe. Obsługa PLN nie przesądza
  kwalifikacji sprzedaży emisji PP. Brakuje potwierdzenia klasyfikacji PP.
- W dniu przeglądu [polski cennik Stripe](https://stripe.com/pl/pricing)
  wskazywał 1,5% + 1 zł dla standardowej karty EOG, a
  [cennik metod lokalnych](https://stripe.com/pl/pricing/local-payment-methods)
  1,6% + 1 zł dla BLIK. Są to przykłady stawek publicznych. Stawki PP,
  opłaty dodatkowe i warunki zwrotów pozostają do sprawdzenia.
- [Raport uzgodnienia wypłat](https://docs.stripe.com/reports/payout-reconciliation)
  służy powiązaniu przelewów z operacjami i dotyczy wypłat automatycznych.
  Sprawdzić walutę konta, [harmonogram wypłat](https://docs.stripe.com/payouts),
  terminy dostępności środków i daty wpływu. Raport symulowany nie potwierdza
  rzeczywistej wypłaty w C4.
- Alternatywą do oceny jest [PayU Sandbox](https://developers.payu.com/europe/pl/docs/testing/sandbox/)
  z publicznym testowym POS dla PLN. [PayU opisuje](https://developers.payu.com/europe/docs/testing/)
  własne konto Sandbox jako wymagane do sprawdzenia pełnego API ze zwrotami.
  Publiczny punkt testowy produkcji jest poza zakresem. [Host sandboxa](https://developers.payu.com/europe/pl/docs/payment-flows/auth-and-order/)
  to `secure.snd.payu.com`. [Raporty](https://developers.payu.com/europe/pl/docs/reporting/statements/)
  przez API wymagają konfiguracji firmy. Nie potwierdzono dostępu PP,
  kosztów ani warunków przyjęcia PP przez PayU.

## Kryteria podłączenia po uzyskaniu dostępu

1. Dla Stripe przypisać niezależne [klucze](https://docs.stripe.com/keys),
   adres odbioru webhooków, sekret podpisu i księgę do konkretnego środowiska
   oraz konta. Odrzucać zdarzenia live w sandboxie. Brak uprawnień lub
   niepotwierdzony koszt zatrzymuje próbę.
2. Tworzyć sesję po stronie serwera z zaakceptowanej kwoty brutto. Powiązać
   [sesję](https://docs.stripe.com/api/checkout/sessions/object) z trwałym
   zamówieniem przez `client_reference_id` oraz zachować ID sesji i płatności.
   W Stripe API v1 [klucz idempotencji](https://docs.stripe.com/api/idempotent_requests)
   może zostać usunięty po co najmniej 24 godzinach. Po utracie odpowiedzi
   uzgodnić istniejącą sesję i wpływ, zanim powstanie kolejna próba.
   Samo pole referencji nie gwarantuje unikalności. Niejednoznaczny wynik
   powinien pozostawać w oczekiwaniu.
3. [Powrót z Checkout](https://docs.stripe.com/payments/checkout/how-checkout-works?payment-ui=stripe-hosted)
   pozostawia oczekiwanie. Zweryfikować [podpis webhooka](https://docs.stripe.com/webhooks),
   zapisać dostawę i porównać u operatora status, konto, zamówienie, PLN
   i kwotę. Dopiero zgodność pozwala zaksięgować jeden wpływ.
4. Uzyskać oczyszczony przebieg odmowy, opóźnienia, utraty odpowiedzi,
   powtórzeń i restartu, porównać z raportem operatora. Zachować identyfikatory
   testowe i wyniki kontroli bez kluczy, kodów, pełnych URL sesji i danych klientów.

## Oczyszczony przebieg lokalny

Baza `bd601ac` z testami z gałęzi `test/accept146`, Linux, Node 24.22.3.
[Checkout](../tests/c2-checkout.test.ts) i [transport HTTP](../tests/c2-http.test.ts)
sprawdzono bez Oracle. Polecenie z katalogu projektu po instalacji zależności:

```bash
node --import tsx --test tests/c2-checkout.test.ts tests/c2-http.test.ts
```

- Przeszło 9 testów. HTTP odrzuciło dodatkowe pola, w tym kwotę, pole karty
  i pola kodów (400). Parametr w URL dał 403. Przed poprawnym żądaniem
  symulator nie miał transakcji.
- Serwer wyznaczył 12 300 groszy z zamówienia. Utrata odpowiedzi po zapisie
  dała 503 bez treści. Ponowienie zwróciło 201 i to samo ID jednej transakcji.
  Osobna próba po wygaśnięciu lokalnego klucza i restarcie symulatora
  dała jedno ID w 100 równoległych ponowieniach.
- Zmieniony tryb, operator, konto, status, identyfikatory, kwota albo waluta
  odpowiedzi adaptera spowodowały odmowę. Obcy URL nie został przekazany.
  Przeglądarka nie otwierała adresu `sim.invalid`. Próba narzucenia statusu
  przez powrót dała 400. Poprawny powrót po symulowanym sukcesie nadal
  zwrócił `pending`.
- Użyto tekstowych znaczników zamiast danych płatniczych. Znacznik
  `synthetic-field-must-not-leak` nie wystąpił w połączonym stdout i stderr
  tego uruchomienia. Nie badano logów operatora ani infrastruktury produkcyjnej.

[Pozostałe próby C2](c2.md) obejmują trwałą księgę i odbiór powiadomień.
Wyników symulatora nie należy przypisywać Stripe ani PayU.
