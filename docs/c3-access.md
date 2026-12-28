# C3 · Dostęp do raportów w próbie lokalnej

Raport kampanii `Moderation.report` opisuje stan moderacji. Raport plików `CompanyResources.report` pokazuje rozmiary obiektów. Kwoty zwraca osobny adapter `BillingReport.download(session, orderId)` na podstawie zaakceptowanej oferty i salda `Settlement.summary()`. Wymaga sesji z uprawnieniem finansowym, aktywnej firmy i dedykowanego połączenia do księgi. Firma pochodzi z bieżącej sesji. Adapter sprawdza właściciela zamówienia przed odczytem i ponownie kontroluje dostęp po odczycie. Porównuje firmę, zamówienie, netto, podatek, stawkę i CPM. Wynik w groszach nie zawiera identyfikatora transakcji.

## Próby

- `node_modules/.bin/tsx --test tests/c3-access.test.ts` sprawdza drugą firmę, usunięcie pracownika i ponowne zaproszenie. Obejmuje stan kampanii, plik testowy, stary link, dokument zaliczkowy, korektę i ich historię w SQLite. Kolizja identyfikatorów kampanii pozostawia odrębne wyniki. Test adaptera podstawia odpowiedź księgi, aby wymusić rozbieżności i odebranie uprawnień w trakcie odczytu. Przykład 1000 emisji to wejście funkcji obliczeniowej.
- Po kompilacji, w ramach rezerwacji dla jednorazowego Oracle, `node tests/c3-access.mjs` zapisuje syntetyczną wpłatę C2 i jedną opłatę C3. Sprawdza odczyt 2 gr netto przy CPM 20 zł, odmowy dla drugiej firmy, czytelnika i usuniętego pracownika oraz zgodność salda po ponownym zaproszeniu.

Dowód dotyczy lokalnych klas aplikacji. Osobnego odbioru wymagają pobrania przez przeglądarkę, odtworzenie spotu, trwałe zdarzenia U5, sandbox operatora i podpis księgowości.
