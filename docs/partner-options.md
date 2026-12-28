# I.4 · kandydaci i kontrola śladów bez połączenia z partnerem

Status #22 pozostaje otwarty. [D0](D0.md) nie wskazuje dwóch partnerów. W badanym procesie nie znaleziono nazw zmiennych dotyczących Cloudinary, ImageKit, PP_PROVIDER, PARTNER, MMS ani MediaHub. W katalogu .local tego drzewa nie było artefaktów nazwanych partner ani provider. Sprawdzenie nazw nie dowodzi braku kont poza tym środowiskiem. Nie sprawdzano wartości sekretów, nie zakładano kont i nie wysyłano plików.

## Kandydaci do rozmowy po autoryzacji

- Cloudinary Free obejmuje 25 kredytów miesięcznie bez karty. Admin API w tym planie ma limit 500 żądań na godzinę. Dokumentacja rozdziela je od Upload API, które obsługuje m.in. przesyłanie, nadpisanie i usuwanie zasobów. Do sprawdzenia na koncie pozostają dostęp do prywatnego oryginału, odczyt po zmianie wersji i unieważnienie kopii. [Plan](https://cloudinary.com/pricing), [zarządzanie i limity](https://cloudinary.com/documentation/asset_management), [Upload API](https://cloudinary.com/documentation/image_upload_api_reference).
- ImageKit Forever Free podaje stały limit i 500 jednostek wideo. API plików wymaga uwierzytelnienia. Ponowne przesłanie pod tą samą nazwą i w tym samym miejscu może tworzyć kolejną wersję. Trzeba ustalić dostępność wersjonowania w wybranym planie, obsługę starej rewizji, odczyt prywatnego oryginału oraz usunięcie wersji i kopii. [Plan](https://imagekit.io/plans/), [API i limity](https://imagekit.io/docs/api-overview), [wersje](https://imagekit.io/docs/dam/asset-versioning).

To potencjalne usługi do przechowywania mediów. Nie potwierdzono izolowanego sandboxu, prawa do bezkosztowych prób PP, mapowania praw i paczek ani możliwości uzyskania protokołu partnera. Przed próbą zastosuj [procedurę odbioru](provider-acceptance.md), potwierdź dostęp i koszty obu kierunków, w tym eksportu, oraz wybór dostawców przez PP.

## Kontrola lokalna

`node --import tsx --test tests/partner.test.ts tests/exchange.test.ts` sprawdza dane syntetyczne. Funkcja [verifyPartners](../apps/api/media/partner.ts) przyjmuje dwa znormalizowane protokoły A i B, z osobnymi identyfikatorami dostawcy i protokołu. Każdy zawiera cykle in i out. Kolektor ma powiązać identyfikatory źródłowe z lokalnymi, zachować oryginalny ślad prywatnie i dostarczyć migawki po obu stronach w [lokalnym formacie](exchange.md) z mapami bajtów. Wspólne pole at oznacza milisekundy UTC. Do identyfikatora cyklu dodaje się kolejno 1, 2, 2, 1, 3, 4 jako identyfikatory importu, aktualizacji, powtórki, spóźnionego importu, eksportu i usunięcia. Null po usunięciu oznacza potwierdzony brak w odczycie, nigdy timeout ani błąd uprawnień.

Wynik NO-GO oznacza brak lub niespójność danych. REVIEW_ONLY dopuszcza do ręcznego porównania z oryginałem i podpisanym protokołem. Kontrola ufa kolektorowi w zakresie tożsamości, czasu, potwierdzenia nieobecności i zgód. Nie wykonuje połączeń, nie weryfikuje podpisów dostawców i nie zastępuje testu rzeczywistych adapterów.
