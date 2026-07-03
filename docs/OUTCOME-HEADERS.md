# Outcome headers — reference for Fastly WAF/NGWAF rules

Every abuse-prone use case in this store sets a single **origin response header** describing
exactly what happened, so a Fastly rule can key off the *outcome* instead of inferring it
from status codes or bodies. One convention throughout:

> **`X-<Domain>-Event: <domain>-<outcome>`** — one header per response, one value.

These are **response** headers set by the origin. Fastly's templated ATO / card-testing /
gift-card rules consume exactly this kind of origin signal; for the custom ones you can log
on them, raise a signal, or gate on them per your ruleset. Where a use case has no explicit
`*-attempt` value, **the attempt is the request itself** (i.e. the header being present at
all), matching how the templated LOGIN/CC-VAL/GC-VAL signals work.

## Master table

| Use case | Endpoint(s) | Header | Values | Fires on |
|---|---|---|---|---|
| **Login** | `POST /api/auth/login` | `X-Auth-Event` | `login-success` · `login-failure` | 200 / 401 |
| **Register** | `POST /api/auth/register` | `X-Auth-Event` | `register-success` · `register-failure` | 201 / 400·409 |
| **Password reset — request** | `POST /api/auth/forgot-password` | `X-Auth-Event` | `password-reset-attempt` | 200 (always) |
| **Password reset — submit** | `POST /api/auth/reset-password` | `X-Auth-Event` | `password-reset-success` · `password-reset-failure` | 200 / 400 |
| **Payment — start** | `POST /api/payments/intent` | `X-Payment-Event` | `payment-attempt` | 201·4xx |
| **Payment — confirm** | `POST /api/payments/{id}/confirm` | `X-Payment-Event` | `payment-success` · `payment-failure` | 200 / 402·400 |
| **Gift-card check** | `POST /api/gift-cards/check` | `X-Giftcard-Event` | `giftcard-check-success` · `giftcard-check-failure` | 200 / 404 |
| **Gift-card purchase** | `POST /api/gift-cards/purchase` | `X-Giftcard-Event` | `giftcard-purchase-success` · `giftcard-purchase-failure` | 201 / 400·402 |
| **Promo-code check** | `POST /api/checkout/promo` | `X-Promo-Event` | `promo-success` · `promo-failure` | 200 / 404·409 |
| **Checkout / order** | `POST /api/orders` | `X-Order-Event` | `order-created` · `order-failed` | 201 / 400·404 |
| **Add-to-cart** | `POST /api/cart/{cartId}/items` | `X-Cart-Event` | `add-success` · `add-failure` | 201 / 400·404 |
| **Newsletter signup** | `POST /api/newsletter` | `X-Newsletter-Event` | `subscribe-success` · `subscribe-failure` | 201 / 400·409 |
| **Product review** | `POST /api/products/{slug}/reviews` | `X-Review-Event` | `review-success` · `review-failure` | 201 / 400·401·404 |
| **Order tracking** | `GET /api/track/{orderId}` | `X-Track-Event` | `track-found` · `track-miss` | 200 / 404 |
| **Contact form** | `POST /api/contact` | `X-Contact-Event` | `contact-success` · `contact-failure` | 201 / 400 |
| **Honeypot** (marker, not an event) | `GET /api/special-offers` | `X-Trap` | `honeypot` | any hit |

The `*-failure` value is set on **every** non-success exit of that endpoint (validation,
auth, conflict, decline, not-found), so a rule counting failures per source IP captures the
full abuse signal, not just one error class.

## Which Fastly control each feeds

| Header | Fastly rule / signal | Abuse it detects |
|---|---|---|
| `X-Auth-Event` | NGWAF **ATO** templated (`LOGINATTEMPT/SUCCESS/FAILURE`, registration, reset) | Credential stuffing, account takeover, reset abuse |
| `X-Payment-Event` | NGWAF **CC-VAL** templated (`CC-VAL-ATTEMPT/FAILURE/SUCCESS`) | Card testing / carding |
| `X-Giftcard-Event` | NGWAF **GC-VAL** templated + fraud rules | Balance enumeration / carding (check) · buying gift cards with stolen cards (purchase) |
| `X-Promo-Event` | Custom signal / rate rule | Promo-code brute-forcing / guessing |
| `X-Review-Event` | WAF (XSS/SQLi) + custom velocity rule | Injection probes + content spam in review free-text |
| `X-Track-Event` | Custom rule (404 / miss velocity) | Order-ID enumeration / IDOR probing |
| `X-Contact-Event` | WAF (XSS/SQLi) + custom velocity rule | Injection probes + spam in contact free-text |
| `X-Order-Event` | Custom signal / rate rule | Checkout fraud, scalping |
| `X-Cart-Event` | Custom signal / rate rule | Inventory hoarding, scalping |
| `X-Newsletter-Event` | Custom signal / rate rule | Signup / form spam |
| `X-Trap` | Custom rule (near-zero false positive) | Any bot — no human reaches this path |

## Using them in a rule (shape)

A typical NGWAF rule: **when** the response header `X-Payment-Event` equals `payment-failure`
**and** the count from one source IP exceeds N over a window → flag/block. The origin has
already decided the outcome; the edge just counts it. The same shape applies to every row
above — swap the header name and the `-failure` (or `-success`, for the "a valid one was
found" alarm) value.

## Generating the traffic

The simulator drives each signal on demand (see [DEMO-PLAYBOOK.md](DEMO-PLAYBOOK.md) and the
`npm run simulate` flags): `--carding` (payment), `--giftcarding` (gift card), `--promo`
(promo code), `--reviews` (review spam / injection), `--enumerate` (order-ID enumeration),
`--contact` (contact-form injection/spam), and the default shopper/auth flows for
auth/order/cart/newsletter. Every value above can be produced without a browser.

## Adding a new use case

Follow the convention: add a one-line `X-<Domain>-Event` helper in the route, set
`<domain>-success` before the success response and `<domain>-failure` in a `catch` before
rethrowing, document the header in `server/src/openapi.ts` (and `npm run spec`), and add a
row here. Keep it to one header, one value per response.
