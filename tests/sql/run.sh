#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
docker_local=(env -u DOCKER_HOST -u DOCKER_CONTEXT -u DOCKER_TLS -u DOCKER_TLS_VERIFY -u DOCKER_CERT_PATH
  docker --host=unix:///var/run/docker.sock)
image=postgres@sha256:97fb53376be3e4fb1a8a61421daa69dcc3bf2fa39bda3259f5245f9a455af1a9
container=$("${docker_local[@]}" run -d --pull=never --network none -e POSTGRES_HOST_AUTH_METHOD=trust "$image")
scratch=$(mktemp -d)
trap '"${docker_local[@]}" rm -f -v "$container" >/dev/null; rm -rf -- "$scratch"' EXIT
for (( attempt=0; attempt<60; attempt++ )); do
  if "${docker_local[@]}" exec "$container" pg_isready -q -U postgres; then
    # Initialization briefly starts a temporary socket-only server.
    if "${docker_local[@]}" exec "$container" pg_isready -q -h 127.0.0.1 -U postgres; then break; fi
  fi
  sleep 1
done
psql_cmd=("${docker_local[@]}" exec -i "$container" psql -U postgres -X -v ON_ERROR_STOP=1)
"${psql_cmd[@]}" < "$root/tests/sql/billing-schema.sql"
for migration in "$root"/supabase/migrations/*.sql; do
  "${psql_cmd[@]}" < "$migration"
done
"${psql_cmd[@]}" < "$root/tests/sql/billing-regression.sql"

checkout() {
  "${psql_cmd[@]}" -Aqt -c "set role service_role; select public.record_employer_checkout('$1','Fixture','concurrent@example.invalid','single_job',1,null,false,false,false,'pi_concurrent',null,null,'stripe','fixture');"
}
checkout evt_a > "$scratch/checkout-a" &
first=$!
checkout evt_b > "$scratch/checkout-b" &
second=$!
wait "$first"
wait "$second"
diff -u <(printf 'created\nduplicate\n') <(sort "$scratch"/checkout-*)

submit() {
  "${psql_cmd[@]}" -Aqt -c "set role service_role; select public.submit_employer_job(
    'session-fixture','$1','{\"title\":\"Fixture Teacher\",\"slug\":\"teacher\"}') ->> 'status';"
}
first_key=10000000-0000-4000-8000-000000000001
second_key=10000000-0000-4000-8000-000000000002
submit "$first_key" > "$scratch/job-a" &
first=$!
submit "$second_key" > "$scratch/job-b" &
second=$!
wait "$first"
wait "$second"
diff -u <(printf 'created\nno_credit\n') <(sort "$scratch"/job-*)
winner=$first_key
if [[ $(cat "$scratch/job-b") == created ]]; then winner=$second_key; fi
test "$(submit "$winner")" = duplicate
test "$("${psql_cmd[@]}" -Aqt -c "select count(*) from public.jobs where status = 'pending';")" = 1
test "$("${psql_cmd[@]}" -Aqt -c "select count(*) from public.jobs_browse;")" = 0
test "$("${psql_cmd[@]}" -Aqt -c "select remaining_posts from public.employer_orders where employer_email = 'po@example.invalid';")" = 0
"${psql_cmd[@]}" < "$root/tests/sql/jobs-browse-regression.sql"
printf 'PostgreSQL billing, authorization, rollback, concurrent-write and browse visibility checks passed.\n'
