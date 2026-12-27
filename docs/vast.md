# A2.1 • profil XML dla syntetycznej Orbity

## Odczyt w Development

W profilu łączonym PP Stream i PP Ads mają ten sam origin. W profilu rozdzielonym VMAP należy do Stream, a VAST do Ads. Test playera używa profilu łączonego. Obie odpowiedzi XML mają typ `application/xml` oraz `Cache-Control: no-store`.

1. `GET /api/v1/stream/vmap` zwraca VMAP 1.0.1 (atrybut version 1.0). Orbita trwa 90 s, przerwy liniowe wypadają na początku, w 45. sekundzie i na końcu. Źródło reklamy wybiera player.
2. Pobierz podpisany kontekst przez `POST /api/v1/stream/break`, następnie [decyzję v1](decisions.md). Po pozytywnej decyzji prześlij ten sam podpisany JSON do `POST /api/v1/decisions/vast`. Odczyt nie rezerwuje ponownie ani nie księguje. Brak decyzji i no-fill dają 404, zły podpis 403, inny podpisany kontekst dla tego samego wystąpienia 409.
3. `parseVast(xml, location.origin, {occurrence, selected})` z [kontraktu](../packages/contracts/vast.ts) wymaga zgodności AdServingId z wystąpieniem, Ad z kampanią i Creative ze spotem w odpowiedzi selected. `parseVmap(xml, 90)` sprawdza plan. Parser odrzuca zbyt duże dokumenty, następnie wymaga ścisłej zgodności z serializacją PP przed przekazaniem tekstu do DOMParser. Dodatkowe znaczniki, odstępy i zmiany kolejności atrybutów również powodują odmowę. Po odmowie pomiń reklamę.
4. Adresy MediaFile i Impression w tym profilu wymagają POST z podpisanym kontekstem. Zwykłe GET nie wystarczy. Test pobiera spot, sprawdza jego sumę i dekoduje pierwszą klatkę. Nie wysyła Impression. Kliknięcie prowadzi do lokalnego `/#stream`. Adresy `/api/events/…` dla błędów, kliknięcia i pięciu zdarzeń odtwarzania są kontraktem XML. Ich obsługa oraz rozliczenie playera pozostają poza A2.1.

Do prób bez API służą `vastXml(origin, token)` i `parseVast(xml, origin)` dla stałego spotu demo oraz `vmapXml(45, 90)`. Podaj zaufany origin z konfiguracji. Walidacja dokumentu nie uwierzytelnia wystawcy.

## Odtworzenie i raport walidatora

27 grudnia 2026, D0 Development, baza kodu `b7b68100` z poprawką #28, Node 24.22.3, Chromium 161.0.8219.4, Oracle Free 23 w RAM, FFmpeg 8.0.1. Wyłącznie materiały syntetyczne.

| Próba | Wynik |
|---|---|
| `node --import tsx --test tests/vast.test.ts` | 3/3, identyfikatory i adresy v1, harmonogram, odmowa bez podpisu |
| `node tests/vast.mjs` | 3 poprawne dokumenty (VAST demo, VAST v1, VMAP), 29 odmów, 0 żądań podczas walidacji |
| Przykłady odmów w [teście](../tests/vast.mjs) | Wrapper, InteractiveCreativeFile, DTD, encja zewnętrzna, obce adresy, zmieniona kreacja lub kampania, niepełna decyzja, duplikaty, offset równy długości filmu |
| `node tests/decision-http.mjs --xml` | Zgody TECH, LEGAL i EDITOR, autoryzacja w M.3, zgodna suma spotu w v1 i Chromium, pierwsza klatka WebM 960×540, 10 s. Brak XML przed decyzją i przy no-fill. 12 równoległych decyzji dla jednego wystąpienia zwróciło ten sam wybór |

Dla ostatniej próby użyj nowej, jednorazowej instancji z [procedury M.3](editorial.md#odbiór-m3) po migracjach, przed testami ingestu. Uruchom `npm run media` i `npm run build`. Ustaw PP_PROOF=1, API na 4318 i jednorazową bazę na 1521. Test potrzebuje tych samych prywatnych danych środowiska co API, w tym ról mediów, autora i recenzenta oraz klucza wystawcy. Test nadaje i odbiera dostęp operatora, tworzy wersję i kampanię, następnie kończy kampanię. Przykłady z HTTP pozostają prywatne w `.local/vast.xml` i `.local/vmap.xml`.

## Niezależna kontrola struktury

Pobierz do `.local/schema` pliki [VAST_4.2_schema.xsd](https://raw.githubusercontent.com/InteractiveAdvertisingBureau/vast/3e53c3a1cf77791140497d66b5b545773a36acc1/VAST_4.2_schema.xsd) jako `4.2.xsd` i [vmap.xsd](https://raw.githubusercontent.com/InteractiveAdvertisingBureau/vmap/5412bbe033ba9573b517619b1b4fa2027987a0d3/xsd/vmap.xsd). W VMAP import brakującego vast3_draft.xsd dotyczy osadzonego VAST 3, którego ten profil nie dopuszcza. Lokalna deklaracja abstrakcyjna uniemożliwia użycie tego elementu. Dla dokumentów wygenerowanych w próbie wykonaj offline

```sh
cat >.local/schema/vast3_draft.xsd <<'XSD'
<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" targetNamespace="http://www.iab.net/videosuite/vast">
<xs:element name="VAST" abstract="true"/>
</xs:schema>
XSD
xmllint --nonet --noout --schema .local/schema/4.2.xsd .local/vast.xml
xmllint --nonet --noout --schema .local/schema/vmap.xsd .local/vmap.xml
```

Obie kontrole przeszły. [Specyfikacja 4.3](https://github.com/InteractiveAdvertisingBureau/vast/blob/3e53c3a1cf77791140497d66b5b545773a36acc1/VAST_4.3_spec.md) opisuje schemat, ale w tej rewizji IAB brak osobnego XSD 4.3. XSD 4.2 daje pomocniczą kontrolę struktury. Dodatkowa próba z XSD 4.4.1 odrzuciła 4.3 z powodu wymaganej stałej wartości 4.4. Wynik dotyczy ograniczonego profilu PP. Pełna zgodność IAB, certyfikacja, macierz 6 × 100 odtworzeń i uzgodnienie księgi A2 pozostają poza tym raportem.
