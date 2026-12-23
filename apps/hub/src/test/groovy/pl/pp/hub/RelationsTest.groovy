package pl.pp.hub

import spock.lang.Specification

class RelationsTest extends Specification {
    def "reject #reason in synthetic manifest"() {
        given:
        def body = getClass().getResource('/A-input.json').getText('UTF-8')
        def input = new ByteArrayInputStream(body.replace(before, after).getBytes('UTF-8'))

        expect:
        new Preview().preview('A', 'pp', input).statusCode.value() == 400

        where:
        reason                  | before              | after
        'duplicate asset'       | 'pp/film/cover'     | 'pp/film/master'
        'duplicate rights'      | 'pp/film/license'   | 'pp/film/p1'
        'non-synthetic origin'  | 'synthetic'         | 'external'
        'publisher mismatch'    | '"publisher": "pp"' | '"publisher": "other"'
    }
}
