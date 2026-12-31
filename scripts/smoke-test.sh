#!/usr/bin/env bash
# End-to-end smoke test of the main money flows against a running stack in demo mode.
# Usage: API=http://localhost:5000 ./scripts/smoke-test.sh
# Needs: curl, jq, and DEMO_MODE=true on the API.
set -euo pipefail

API="${API:-http://localhost:5000}"
DEMO_DIR="$(cd "$(dirname "$0")/../demo" && pwd)"
AUTH="Authorization: Bearer demo"
pass=0

fail() { echo "FAIL: $*" >&2; exit 1; }
ok() { pass=$((pass + 1)); echo "ok   $*"; }

call() { # method path [json]
  local method=$1 path=$2 body=${3:-}
  if [ -n "$body" ]; then
    curl -sS -X "$method" "$API/api/v1$path" -H "$AUTH" -H "Content-Type: application/json" -d "$body"
  else
    curl -sS -X "$method" "$API/api/v1$path" -H "$AUTH"
  fi
}
balance() { call GET /users/profile | jq -r ".data.profile.$1.balance | tonumber"; }
eq() { [ "$(jq -n "$1 == $2")" = "true" ] || fail "$3: expected $2, got $1"; }

health=$(curl -sS "$API/health")
[ "$(jq -r .status <<<"$health")" = "UP" ] || fail "health not UP: $health"
ok "health: all services UP"

call POST /users/sync '{"firstName":"x","lastName":"y","email":"demo@smartsave.local"}' >/dev/null
# The demo user is shared; start from a clean state so the run is repeatable.
call POST /demo/reset >/dev/null
w0=$(balance wallet); n0=$(balance normalSavings); s0=$(balance strictSavings)
ok "signed in as demo user (wallet $w0, savings $n0, strict $s0)"

# Add money, then move some into savings and strict savings
call POST /wallet/deposit '{"amount":500,"description":"Smoke test top-up"}' >/dev/null
eq "$(balance wallet)" "$w0 + 500" "deposit"
ok "add money to wallet"

call POST /savings/deposit '{"amount":100}' >/dev/null
eq "$(balance normalSavings)" "$n0 + 100" "normal savings deposit"
ok "add to normal savings"

call POST /strict-savings/deposit '{"amount":300}' >/dev/null
eq "$(balance strictSavings)" "$s0 + 300" "strict deposit"
eq "$(balance wallet)" "$w0 + 500 - 100 - 300" "wallet after deposits"
ok "lock money in strict savings"

# The same Idempotency-Key sent three times (also in parallel) moves the money once
key="smoke-$(date +%s)-$RANDOM"
w1=$(balance wallet); n1=$(balance normalSavings)
idem() { curl -sS -o /dev/null -w '%{http_code} %header{idempotent-replayed}\n' -X POST "$API/api/v1/savings/deposit" \
  -H "$AUTH" -H "Content-Type: application/json" -H "Idempotency-Key: $key" -d "{\"amount\":$1}"; }
codes=$( (idem 40 & idem 40 & idem 40 & wait) | sort | uniq -c | tr -s ' ' | paste -sd'|')
[ "$codes" = " 1 200 | 2 200 true" ] || fail "three parallel keyed deposits gave '$codes'"
again=$(idem 40)
[ "$again" = "200 true" ] || fail "keyed deposit sent again later gave '$again'"
eq "$(balance normalSavings)" "$n1 + 40" "keyed savings deposit applied once"
eq "$(balance wallet)" "$w1 - 40" "keyed savings deposit charged once"
other=$(idem 41)
[ "$other" = "409 " ] || fail "same key with another amount gave '$other'"
eq "$(balance normalSavings)" "$n1 + 40" "reused key with another amount moved money"
ok "Idempotency-Key: a repeated request moves money once; another amount is refused"

# The same Idempotency-Key on "start a strict withdrawal" (also in parallel) opens one request
key="smoke-strict-$(date +%s)-$RANDOM"
start() { curl -sS -X POST "$API/api/v1/strict-savings/withdraw" -H "$AUTH" -H "Content-Type: application/json" \
  -H "Idempotency-Key: $key" -d '{"amount":5}' | jq -r .data.requestId; }
ids=$( (start & start & start & wait) | sort -u)
[ "$(wc -l <<<"$ids")" = 1 ] && [ -n "$ids" ] && [ "$ids" != null ] || fail "three parallel keyed strict starts gave '$ids'"
[ "$(start)" = "$ids" ] || fail "keyed strict start sent again opened another request"
open=$(call GET /users/profile | jq "[.data.openWithdrawals[] | select(.id == \"$ids\")] | length")
[ "$open" = 1 ] || fail "keyed strict start: open request not listed ($open)"
call POST /strict-savings/decide "{\"requestId\":\"$ids\",\"status\":\"REJECTED\"}" >/dev/null
ok "Idempotency-Key: a repeated strict withdrawal start opens one request"

# Bad input is rejected, nothing moves
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$API/api/v1/wallet/withdraw" -H "$AUTH" -H "Content-Type: application/json" -d '{"amount":-5}')
[ "$code" = 400 ] || fail "negative amount gave $code"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$API/api/v1/savings/withdraw" -H "$AUTH" -H "Content-Type: application/json" -d '{"amount":99999999}')
[ "$code" = 400 ] || [ "$code" = 409 ] || fail "huge withdrawal gave $code"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$API/api/v1/wallet/deposit" -H "$AUTH" -H "Content-Type: application/json" -d '{not json')
[ "$code" = 400 ] || fail "bad JSON gave $code"
code=$(curl -s -o /dev/null -w '%{http_code}' "$API/api/v1/wallet" -H "Authorization: Bearer someone-else")
[ "$code" = 401 ] || fail "bad token gave $code"
ok "bad input and bad tokens are rejected"

# Strict withdrawal with an essential bill -> approved, money moves
s1=$(balance strictSavings); w1=$(balance wallet)
rid=$(call POST /strict-savings/withdraw '{"amount":120}' | jq -r .data.requestId)
res=$(curl -sS -X POST "$API/api/v1/strict-savings/upload" -H "$AUTH" -F "requestId=$rid" -F "document=@$DEMO_DIR/hospital_bill.png.txt;type=text/plain")
[ "$(jq -r .data.decision <<<"$res")" = "APPROVED" ] || fail "hospital bill not approved: $res"
eq "$(balance strictSavings)" "$s1 - 120" "strict after approval"
eq "$(balance wallet)" "$w1 + 120" "wallet after approval"
ok "strict withdrawal with hospital bill: approved ($(jq -r .data.ai.category <<<"$res"))"

# Uploading again for the same request does nothing
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$API/api/v1/strict-savings/upload" -H "$AUTH" -F "requestId=$rid" -F "document=@$DEMO_DIR/hospital_bill.png.txt;type=text/plain")
[ "$code" = 409 ] || fail "second upload gave $code"
eq "$(balance strictSavings)" "$s1 - 120" "strict after second upload"
ok "second upload for the same request is refused, no double payout"

# The same bill cannot back a second withdrawal
rid=$(call POST /strict-savings/withdraw '{"amount":20}' | jq -r .data.requestId)
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$API/api/v1/strict-savings/upload" -H "$AUTH" -F "requestId=$rid" -F "document=@$DEMO_DIR/hospital_bill.png.txt;type=text/plain")
[ "$code" = 409 ] || fail "reused bill gave $code"
eq "$(balance strictSavings)" "$s1 - 120" "strict after reused bill"
ok "a bill that already paid for a withdrawal is refused"

# That request stays open, so it still claims $20: asking for the whole balance on top is refused.
left=$(balance strictSavings)
res=$(curl -sS -X POST "$API/api/v1/strict-savings/withdraw" -H "$AUTH" -H "Content-Type: application/json" -d "{\"amount\":$left}")
[ "$(jq -r .code <<<"$res")" = "OPEN_WITHDRAWALS_EXCEED_BALANCE" ] || fail "open requests over the balance were not refused: $res"
[ "$(call GET /users/profile | jq -r '.data.openWithdrawals[0].id')" = "$rid" ] || fail "open request not listed in profile"
st=$(call POST /strict-savings/decide "{\"requestId\":\"$rid\",\"status\":\"REJECTED\"}" | jq -r .data.request.status)
[ "$st" = "CANCELLED" ] || fail "cancel of the open request gave $st"
[ "$(call GET /users/profile | jq '.data.openWithdrawals | length')" = 0 ] || fail "cancelled request still listed"
ok "open requests cannot claim more than the strict balance; cancel frees it"

# A bill whose total is smaller than the amount is rejected (electricity bill is 145.20)
res=$(curl -sS -X POST "$API/api/v1/strict-savings/upload" -H "$AUTH" -F "requestId=$(call POST /strict-savings/withdraw '{"amount":160}' | jq -r .data.requestId)" -F "document=@$DEMO_DIR/electricity_bill.png.txt;type=text/plain")
[ "$(jq -r .data.decision <<<"$res")" = "REJECTED" ] || fail "small bill not rejected: $res"
eq "$(balance strictSavings)" "$s1 - 120" "strict after small bill"
ok "bill total smaller than the amount: rejected ($(jq -r .data.ai.reason <<<"$res"))"

# Strict withdrawal with a non-essential receipt -> rejected, nothing moves
rid=$(call POST /strict-savings/withdraw '{"amount":50}' | jq -r .data.requestId)
res=$(curl -sS -X POST "$API/api/v1/strict-savings/upload" -H "$AUTH" -F "requestId=$rid" -F "document=@$DEMO_DIR/gaming_invoice.png.txt;type=text/plain")
[ "$(jq -r .data.decision <<<"$res")" = "REJECTED" ] || fail "gaming invoice not rejected: $res"
eq "$(balance strictSavings)" "$s1 - 120" "strict after rejection"
ok "strict withdrawal with gaming invoice: rejected"

# Real OCR: a photographed pharmacy receipt (PNG, total 20.20) is read and approved
s2=$(balance strictSavings)
rid=$(call POST /strict-savings/withdraw '{"amount":20}' | jq -r .data.requestId)
res=$(curl -sS -X POST "$API/api/v1/strict-savings/upload" -H "$AUTH" -F "requestId=$rid" -F "document=@$DEMO_DIR/pharmacy_receipt.png;type=image/png")
[ "$(jq -r .data.decision <<<"$res")" = "APPROVED" ] || fail "pharmacy PNG not approved: $res"
[ "$(jq -r .data.ocr.method <<<"$res")" = "ocr" ] || fail "PNG was not OCR'd: $res"
eq "$(balance strictSavings)" "$s2 - 20" "strict after PNG approval"
ok "PNG receipt read by Tesseract (confidence $(jq -r .data.ocr.confidence <<<"$res")): approved"

# Real OCR: a scanned PDF with no text layer (concert tickets, 194.50) is read and rejected
rid=$(call POST /strict-savings/withdraw '{"amount":150}' | jq -r .data.requestId)
res=$(curl -sS -X POST "$API/api/v1/strict-savings/upload" -H "$AUTH" -F "requestId=$rid" -F "document=@$DEMO_DIR/concert_ticket_scan.pdf;type=application/pdf")
[ "$(jq -r .data.decision <<<"$res")" = "REJECTED" ] || fail "concert PDF not rejected: $res"
[ "$(jq -r .data.ocr.fields.amount <<<"$res")" = "194.50" ] || fail "scanned PDF total not read: $res"
eq "$(balance strictSavings)" "$s2 - 20" "strict after PDF rejection"
ok "scanned PDF read by Tesseract: $(jq -r .data.ai.category <<<"$res"), rejected"

# The client cannot approve its own request
rid=$(call POST /strict-savings/withdraw '{"amount":10}' | jq -r .data.requestId)
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$API/api/v1/strict-savings/decide" -H "$AUTH" -H "Content-Type: application/json" -d "{\"requestId\":\"$rid\",\"status\":\"APPROVED\"}")
[ "$code" = 400 ] || fail "client approval gave $code"
st=$(call POST /strict-savings/decide "{\"requestId\":\"$rid\",\"status\":\"REJECTED\"}" | jq -r .data.request.status)
[ "$st" = "CANCELLED" ] || fail "cancel gave $st"
ok "client cannot approve; cancel works"

# Over-withdrawing strict savings is refused up front
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$API/api/v1/strict-savings/withdraw" -H "$AUTH" -H "Content-Type: application/json" -d '{"amount":1000000}')
[ "$code" = 409 ] || fail "over-withdraw gave $code"
ok "cannot request more than the strict balance"

# History and notifications
n=$(call GET "/transactions?limit=50" | jq '.data.transactions | length')
[ "$n" -gt 0 ] || fail "no transactions"
blocked=$(call GET "/transactions?walletType=STRICT" | jq '[.data.transactions[] | select(.status=="FAILED")] | length')
[ "$blocked" -gt 0 ] || fail "blocked withdrawal not in history"
m=$(call GET /notifications | jq '.data.notifications | length')
[ "$m" -gt 0 ] || fail "no notifications"
call POST /notifications/read-all >/dev/null
unread=$(call GET /notifications | jq '[.data.notifications[] | select(.read==false)] | length')
[ "$unread" = 0 ] || fail "notifications still unread"
ok "history ($n rows) and notifications ($m) load; mark all read works"

# Many moves at once (more than the wallet service's 10 database connections):
# every one succeeds or is refused for lack of money, and the totals add up.
w1=$(balance wallet); n1=$(balance normalSavings)
tmp=$(mktemp -d)
for i in $(seq 1 30); do
  curl -sS -o "$tmp/$i" -w '%{http_code}\n' -X POST "$API/api/v1/savings/deposit" -H "$AUTH" \
    -H "Content-Type: application/json" -d '{"amount":1}' >"$tmp/$i.code" &
done
wait
codes=$(cat "$tmp"/*.code | sort | uniq -c | xargs)
rm -rf "$tmp"
[ "$codes" = "30 200" ] || fail "parallel deposits gave status codes: $codes"
eq "$(balance normalSavings)" "$n1 + 30" "parallel deposits"
eq "$(balance wallet)" "$w1 - 30" "parallel deposits"
ok "30 parallel savings deposits: all succeed, balances add up"

echo "All $pass checks passed."
