#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
java_home=${CAS_JAVA_HOME:-/usr/lib/jvm/java-21-openjdk-amd64}
version=7.3.10
checksum=08575911cf548325d8634295aebe1b96722917633f0a086039388da4fe94766bf4d60896e52f7d607ca2b276e7159fd0052d7459abea5d4d9ec40b01d81661fa
mkdir -p .cas
if [[ ! -s .cas/cas.war ]]; then
  curl -fsS --max-time 90 "https://repo.maven.apache.org/maven2/org/apereo/cas/cas-server-webapp-tomcat/$version/cas-server-webapp-tomcat-$version.war" -o .cas/cas.war
fi
echo "$checksum  .cas/cas.war" | sha512sum -c -
if [[ ! -s .cas/registry.jar ]]; then
  curl -fsS --max-time 30 "https://repo.maven.apache.org/maven2/org/apereo/cas/cas-server-support-json-service-registry/$version/cas-server-support-json-service-registry-$version.jar" -o .cas/registry.jar
fi
echo '87e3a1bb74fc82ccf168c205e63b95c1bf21dc99fbf5d8ce31cce98421cd691d0755e7dfe8a7a61d566ea696c21271e1a7ab2b77d49f718418e3a0b32d9c39b2  .cas/registry.jar' | sha512sum -c -
root="$PWD"
work=$(mktemp -d "$root/.cas/proof.XXXXXXXX")
cd "$work"
cleanup(){
  if [[ -n ${pid:-} ]] && kill -TERM "$pid" 2>/dev/null; then
    for ((i=0;i<50;i++)); do
      kill -0 "$pid" 2>/dev/null || break
      sleep 0.1
    done
    kill -KILL "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  fi
  rm -r -- "$work"
}
trap cleanup EXIT
unzip -q "$root/.cas/cas.war"
cp "$root/.cas/registry.jar" WEB-INF/lib/
mkdir services
echo '{"@class":"org.apereo.cas.services.CasRegisteredService","serviceId":"^https://127[.]0[.]0[.]1:19444/(callback|other)([?]state=[a-f0-9]{64})?$","name":"PP synthetic","id":123}' > services/PP-123.json
export SERVER_SSL_KEY_STORE_PASSWORD=$(openssl rand -hex 16)
export SERVER_SSL_KEY_PASSWORD="$SERVER_SSL_KEY_STORE_PASSWORD" SERVER_SSL_KEY_STORE="file:$PWD/test.p12"
export CAS_AUTHN_ACCEPT_USERS="alice::$(openssl rand -hex 16),bob::$(openssl rand -hex 16)"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=PP isolated CAS test CA' -keyout ca.key -out ca.pem 2>/dev/null
openssl req -new -newkey rsa:2048 -nodes -subj '/CN=127.0.0.1' -keyout test.key -out test.csr 2>/dev/null
printf 'subjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth\n' > server.ext
openssl x509 -req -days 1 -in test.csr -CA ca.pem -CAkey ca.key -CAcreateserial -out test.pem -extfile server.ext
openssl pkcs12 -export -out test.p12 -inkey test.key -in test.pem -certfile ca.pem -passout env:SERVER_SSL_KEY_STORE_PASSWORD
for store in "$PWD/browser/.pki/nssdb" "$PWD/browser/.local/share/pki/nssdb"; do
  mkdir -p "$store"
  certutil -N --empty-password -d "sql:$store"
  certutil -A -d "sql:$store" -t "C,," -n PP-test -i ca.pem
done
"$java_home/bin/java" -Xmx600m -XX:ActiveProcessorCount=2 -DbaseDir="$PWD/logs" -Duser.home="$PWD" -cp 'WEB-INF/classes:WEB-INF/lib/*' org.apereo.cas.web.CasWebApplication --cas.service-registry.json.watcher-enabled=false --cas.service-registry.json.location="file:$PWD/services" --cas.ticket.st.time-to-kill-in-seconds=PT3S --server.port=19443 --server.address=127.0.0.1 --cas.server.name=https://127.0.0.1:19443 --cas.server.prefix=https://127.0.0.1:19443/cas > startup.log 2>&1 &
pid=$!
for ((i=0;i<80;i++)); do
  kill -0 "$pid" || break
  if grep -q "Started CasWebApplication" startup.log && curl --noproxy '*' -fs --max-time 2 --cacert ca.pem https://127.0.0.1:19443/cas/login >/dev/null; then
    node --test "$root/cas-login.test.mjs"
    exit 0
  fi
  sleep 1
done
echo 'CAS failed to start' >&2
exit 1
