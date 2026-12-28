# Trwała akceptacja oferty w lokalnej próbie C1

Dla [#49](https://github.com/przemekp95/pp-ads/issues/49) użyj prywatnego katalogu prób i syntetycznych danych. Domyślna konstrukcja `Quotes` pozostaje w pamięci. Zapis włącza wyłącznie jawne przekazanie [OrderStore](../apps/api/c1/order-store.ts).

```ts
const store = new OrderStore(directory, dir);
try {
  const quotes = new Quotes(directory, Date.now, 2300, undefined, store);
  const order = quotes.accept(financeSession, request);
} finally {
  store.close();
}
```

[Quotes](../apps/api/c1/quotes.ts) sprawdza aktualny dostęp finansowy, wersję, czas i firmę. W tym samym zapisie SQLite sprawdza wersję cennika oraz utrwala klucz ponowienia, ofertę z warunkami i kwotami, akceptującego, numer członkostwa oraz terminy. Odpowiedź następuje po zatwierdzeniu zapisu. Brak zapisu blokuje również dodanie do pamięci. Unikalność identyfikatora oferty i pary firma–klucz ogranicza zapis do jednego zamówienia. Wyzwalacze chronią przed zwykłą aktualizacją i usunięciem. Zmiana ceny przez operatora zachowuje historię zaakceptowanych ofert.

Po utracie odpowiedzi zamknij magazyn i odtwórz oba obiekty z tym samym katalogiem tożsamości i plikiem. Powtórz `accept` z oryginalnym kluczem, ID oferty, wersją i tym samym członkostwem. Po terminie oferty nadal można odzyskać potwierdzenie. Nowa akceptacja wygasłej oferty jest zabroniona. Odczyt zapisanego zamówienia wymaga uprawnienia finansowego tej firmy.

## Wynik i ograniczenia

Baza `f3b8123` z lokalnymi zmianami w gałęzi `test/accept141`, Linux, Node 24.22.3. W próbie przeszło 21 testów, w tym 7 [prób magazynu](../tests/c1-orders.test.ts).

```sh
node --import tsx --test tests/c1-orders.test.ts tests/c1-quotes.test.ts tests/c2-checkout.test.ts
```

Przy CPM 27 zł po zmianie ceny na 29 zł zachowano oryginalne zamówienie. Sprawdzono utratę odpowiedzi po zatwierdzeniu, wymuszony błąd zapisu, równoległe połączenia, cofnięcie roli, izolację firm i odrzucenie wymyślonej akceptacji. Osobny proces otworzył plik tylko do odczytu i porównał zapis z oryginałem.

Plik jest powiązany z konkretną instancją katalogu tożsamości. Nowy katalog z identycznymi nazwami i numerem członkostwa nie otworzy go przez adapter. Pełny restart aplikacji wymaga trwałej tożsamości i kontrolowanego odzyskania powiązania. Bez tego dostęp pozostaje zablokowany. Zapis nie obejmuje nieprzyjętych ofert, sesji ani pokrycia. Odczyt potwierdzenia po ponownym otwarciu nie przyznaje ponownie limitu ani nie wznawia płatności. Bezpośredni dostęp do pliku wymaga ochrony poza aplikacją. Próba nie obejmuje rzeczywistej sprzedaży, uzgodnienia podatków ani akceptacji zależności #48.
