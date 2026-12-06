// Hand-maintained OpenAPI 3.0 spec served at /api/docs and /api/openapi.json.

const errorResponse = (description: string) => ({
  description,
  content: {
    'application/json': {
      schema: { $ref: '#/components/schemas/Error' },
    },
  },
});

const json = (schema: object) => ({ content: { 'application/json': { schema } } });

// Origin-set header the Fastly NGWAF ATO templated rules key off (login /
// registration / password-reset attempt|success|failure).
const authEventHeader = {
  'X-Auth-Event': {
    description: 'Auth outcome signal consumed by Fastly NGWAF templated rules',
    schema: {
      type: 'string',
      enum: [
        'login-success',
        'login-failure',
        'register-success',
        'register-failure',
        'password-reset-attempt',
        'password-reset-success',
        'password-reset-failure',
      ],
    },
  },
};

// Origin-set header the Fastly NGWAF card-testing (CC-VAL) templated rules key
// off: attempt on payment-intent, success/failure on confirmation.
const paymentEventHeader = {
  'X-Payment-Event': {
    description: 'Payment outcome signal consumed by Fastly NGWAF card-testing rules',
    schema: { type: 'string', enum: ['payment-attempt', 'payment-success', 'payment-failure'] },
  },
};

// Origin-set header the Fastly NGWAF gift-card (GC-VAL) templated rules key off:
// the outcome of a gift-card balance check.
const giftcardEventHeader = {
  'X-Giftcard-Event': {
    description: 'Gift-card outcome signal (balance check + purchase) for Fastly NGWAF GC-VAL / fraud rules',
    schema: {
      type: 'string',
      enum: [
        'giftcard-check-success',
        'giftcard-check-failure',
        'giftcard-purchase-success',
        'giftcard-purchase-failure',
      ],
    },
  },
};

// Origin-set header for Fastly promo-abuse rules: the outcome of a promo-code
// validation. A velocity of promo-failure from one source is the brute-force tell.
const promoEventHeader = {
  'X-Promo-Event': {
    description: 'Promo-code validation outcome signal for Fastly promo-abuse/velocity rules',
    schema: { type: 'string', enum: ['promo-success', 'promo-failure'] },
  },
};

// Outcome signals for the remaining public abuse-prone actions — one header per
// use case for Fastly WAF/bot rules, following the X-<Domain>-Event convention.
const orderEventHeader = {
  'X-Order-Event': {
    description: 'Order-creation outcome signal (checkout) for Fastly order-fraud/scalping rules',
    schema: { type: 'string', enum: ['order-created', 'order-failed'] },
  },
};
const cartEventHeader = {
  'X-Cart-Event': {
    description: 'Add-to-cart outcome signal for Fastly inventory-hoarding/scalping rules',
    schema: { type: 'string', enum: ['add-success', 'add-failure'] },
  },
};
const newsletterEventHeader = {
  'X-Newsletter-Event': {
    description: 'Newsletter-signup outcome signal for Fastly signup-spam rules',
    schema: { type: 'string', enum: ['subscribe-success', 'subscribe-failure'] },
  },
};
const reviewEventHeader = {
  'X-Review-Event': {
    description: 'Review-post outcome signal for Fastly review-spam / injection-velocity rules',
    schema: { type: 'string', enum: ['review-success', 'review-failure'] },
  },
};
const trackEventHeader = {
  'X-Track-Event': {
    description: 'Order-tracking lookup outcome for Fastly enumeration / 404-velocity rules',
    schema: { type: 'string', enum: ['track-found', 'track-miss'] },
  },
};
const contactEventHeader = {
  'X-Contact-Event': {
    description: 'Contact-form outcome signal for Fastly WAF-injection / form-spam rules',
    schema: { type: 'string', enum: ['contact-success', 'contact-failure'] },
  },
};

const productSchema = {
  type: 'object',
  properties: {
    id: { type: 'integer' },
    sku: { type: 'string', example: 'PF-HE-001' },
    slug: { type: 'string', example: '1992-monza-podium-replica-helmet' },
    name: { type: 'string' },
    description: { type: 'string' },
    priceCents: { type: 'integer', example: 28900 },
    compareAtCents: { type: 'integer', nullable: true },
    category: { type: 'object', properties: { slug: { type: 'string' }, name: { type: 'string' } } },
    stock: { type: 'integer' },
    rating: { type: 'number' },
    ratingCount: { type: 'integer' },
    badge: { type: 'string', nullable: true },
    image: { type: 'string', example: '/api/images/products/1992-monza-podium-replica-helmet.svg' },
    featured: { type: 'boolean' },
    active: { type: 'boolean' },
  },
};

const orderSchema = {
  type: 'object',
  properties: {
    id: { type: 'string', example: 'PF-1A7F2K' },
    status: { type: 'string', enum: ['pending_payment', 'paid', 'shipped', 'delivered', 'cancelled'] },
    subtotalCents: { type: 'integer' },
    shippingCents: { type: 'integer' },
    taxCents: { type: 'integer' },
    totalCents: { type: 'integer' },
    shipping: { type: 'object' },
    items: { type: 'array', items: { type: 'object' } },
    createdAt: { type: 'string' },
  },
};

export const openapiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'Parc Fermé Store API',
    version: '1.0.0',
    description:
      'REST API for the Parc Fermé demo motorsport-memorabilia store. All responses include an `X-Request-Id` header for tracing. ' +
      'Errors use a consistent envelope: `{ "error": { "code", "message", "details?", "requestId" } }`. ' +
      '**Demo accounts** — admin: `admin@parcferme.dev` / `Admin123!`, customer: `ava@demo.dev` / `Customer123!`. ' +
      '**Test cards** — `4242424242424242` succeeds, `4000000000000002` declines, `4000000000009995` insufficient funds.',
  },
  servers: [{ url: '/', description: 'This host' }],
  tags: [
    { name: 'Health' },
    { name: 'Auth' },
    { name: 'Catalog' },
    { name: 'Cart' },
    { name: 'Orders' },
    { name: 'Payments' },
    { name: 'Admin' },
    { name: 'Marketing' },
    { name: 'Promotions' },
    { name: 'Reviews' },
    { name: 'Support' },
    { name: 'Content' },
  ],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    },
    schemas: {
      Error: {
        type: 'object',
        properties: {
          error: {
            type: 'object',
            properties: {
              code: { type: 'string', example: 'VALIDATION_ERROR' },
              message: { type: 'string' },
              details: {},
              requestId: { type: 'string', format: 'uuid' },
            },
          },
        },
      },
      Product: productSchema,
      Order: orderSchema,
      AuthResponse: {
        type: 'object',
        properties: {
          token: { type: 'string' },
          user: {
            type: 'object',
            properties: {
              id: { type: 'integer' },
              email: { type: 'string' },
              name: { type: 'string' },
              role: { type: 'string', enum: ['customer', 'admin'] },
            },
          },
        },
      },
      Cart: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          items: { type: 'array', items: { type: 'object' } },
          itemCount: { type: 'integer' },
          subtotalCents: { type: 'integer' },
        },
      },
    },
  },
  paths: {
    '/api/health': {
      get: {
        tags: ['Health'],
        summary: 'Service health check',
        responses: { '200': { description: 'Service status', ...json({ type: 'object' }) } },
      },
    },
    '/api/auth/register': {
      post: {
        tags: ['Auth'],
        summary: 'Register a customer account',
        requestBody: {
          required: true,
          ...json({
            type: 'object',
            required: ['name', 'email', 'password'],
            properties: {
              name: { type: 'string', example: 'Ava Chen' },
              email: { type: 'string', example: 'new@demo.dev' },
              password: { type: 'string', example: 'Password123!' },
            },
          }),
        },
        responses: {
          '201': { description: 'Account created (X-Auth-Event: register-success)', headers: authEventHeader, ...json({ $ref: '#/components/schemas/AuthResponse' }) },
          '400': errorResponse('Validation error (X-Auth-Event: register-failure)'),
          '409': errorResponse('Email already registered (X-Auth-Event: register-failure)'),
        },
      },
    },
    '/api/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Log in and receive a JWT',
        requestBody: {
          required: true,
          ...json({
            type: 'object',
            required: ['email', 'password'],
            properties: {
              email: { type: 'string', example: 'ava@demo.dev' },
              password: { type: 'string', example: 'Customer123!' },
            },
          }),
        },
        responses: {
          '200': { description: 'Authenticated (X-Auth-Event: login-success)', headers: authEventHeader, ...json({ $ref: '#/components/schemas/AuthResponse' }) },
          '401': errorResponse('Invalid credentials (X-Auth-Event: login-failure)'),
        },
      },
    },
    '/api/auth/forgot-password': {
      post: {
        tags: ['Auth'],
        summary: 'Request a password reset link',
        description:
          'Always returns 200 with an identical body (anti-enumeration). Sets response header `X-Auth-Event: password-reset-attempt`. No email is sent in this demo; the reset link is logged server-side.',
        requestBody: {
          required: true,
          ...json({
            type: 'object',
            required: ['email'],
            properties: { email: { type: 'string', example: 'ava@demo.dev' } },
          }),
        },
        responses: {
          '200': {
            description: 'Reset requested (X-Auth-Event: password-reset-attempt)',
            headers: authEventHeader,
            ...json({ type: 'object', properties: { message: { type: 'string' } } }),
          },
          '400': errorResponse('Validation error (X-Auth-Event: password-reset-failure)'),
        },
      },
    },
    '/api/auth/reset-password': {
      post: {
        tags: ['Auth'],
        summary: 'Reset a password using a reset token',
        description:
          'Sets `X-Auth-Event: password-reset-success` on success, or `password-reset-failure` on any bad/expired/used token or invalid new password.',
        requestBody: {
          required: true,
          ...json({
            type: 'object',
            required: ['token', 'password'],
            properties: {
              token: { type: 'string', example: 'a1b2c3…' },
              password: { type: 'string', example: 'NewPassword123!' },
            },
          }),
        },
        responses: {
          '200': {
            description: 'Password reset (X-Auth-Event: password-reset-success)',
            headers: authEventHeader,
            ...json({ type: 'object', properties: { message: { type: 'string' } } }),
          },
          '400': errorResponse('Invalid/expired token or weak password (X-Auth-Event: password-reset-failure)'),
        },
      },
    },
    '/api/auth/me': {
      get: {
        tags: ['Auth'],
        summary: 'Get the current user',
        security: [{ bearerAuth: [] }],
        responses: { '200': { description: 'Current user' }, '401': errorResponse('Missing/invalid token') },
      },
    },
    '/api/categories': {
      get: { tags: ['Catalog'], summary: 'List categories with product counts', responses: { '200': { description: 'Categories' } } },
    },
    '/api/products': {
      get: {
        tags: ['Catalog'],
        summary: 'List/search products (paginated)',
        parameters: [
          { name: 'search', in: 'query', schema: { type: 'string' } },
          { name: 'category', in: 'query', schema: { type: 'string', example: 'helmets' } },
          { name: 'minPrice', in: 'query', schema: { type: 'number', description: 'Dollars' } },
          { name: 'maxPrice', in: 'query', schema: { type: 'number', description: 'Dollars' } },
          { name: 'sort', in: 'query', schema: { type: 'string', enum: ['featured', 'price_asc', 'price_desc', 'newest', 'rating'] } },
          { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', default: 12, maximum: 48 } },
        ],
        responses: {
          '200': { description: 'Paginated products', ...json({ type: 'object', properties: { items: { type: 'array', items: { $ref: '#/components/schemas/Product' } }, total: { type: 'integer' }, page: { type: 'integer' }, totalPages: { type: 'integer' } } }) },
          '400': errorResponse('Invalid query parameters'),
        },
      },
    },
    '/api/products/featured': {
      get: { tags: ['Catalog'], summary: 'Featured products', responses: { '200': { description: 'Featured products' } } },
    },
    '/api/drops': {
      get: { tags: ['Catalog'], summary: 'Limited drops (upcoming + live) — each product carries a drop {at, perCustomer, live}', responses: { '200': { description: 'Drops, soonest first' } } },
    },
    '/api/products/{slug}': {
      get: {
        tags: ['Catalog'],
        summary: 'Product detail with related products',
        parameters: [{ name: 'slug', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Product detail' }, '404': errorResponse('Product not found') },
      },
    },
    '/api/search/suggest': {
      get: {
        tags: ['Catalog'],
        summary: 'Search typeahead suggestions (highest-volume endpoint)',
        description:
          'Lightweight catalogue typeahead — fires per keystroke from the header search, so it is the natural target for edge rate-limiting / request-velocity detection. Returns matching categories + products (max `limit`, default 6). Queries under 2 chars return an empty set. No outcome header — the signal is request volume, not a verdict.',
        parameters: [
          { name: 'q', in: 'query', schema: { type: 'string', maxLength: 100 }, example: 'hel' },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 10, default: 6 } },
        ],
        responses: {
          '200': {
            description: 'Suggestions (categories first, then products)',
            ...json({
              type: 'object',
              properties: {
                query: { type: 'string' },
                suggestions: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      type: { type: 'string', enum: ['category', 'product'] },
                      slug: { type: 'string' },
                      name: { type: 'string' },
                      priceCents: { type: 'integer' },
                      image: { type: 'string' },
                    },
                  },
                },
              },
            }),
          },
        },
      },
    },
    '/api/products/{slug}/reviews': {
      get: {
        tags: ['Reviews'],
        summary: 'List reviews for a product (public)',
        description: 'Newest first (max 100), with a summary { count, average }. User-generated free text — a realistic WAF XSS/SQLi target. Output is escaped by the client and queries are parameterised.',
        parameters: [{ name: 'slug', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': {
            description: 'Reviews + summary',
            ...json({
              type: 'object',
              properties: {
                items: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      id: { type: 'integer' },
                      author: { type: 'string' },
                      rating: { type: 'integer' },
                      title: { type: 'string' },
                      body: { type: 'string' },
                      createdAt: { type: 'string' },
                    },
                  },
                },
                summary: { type: 'object', properties: { count: { type: 'integer' }, average: { type: 'number' } } },
              },
            }),
          },
          '404': errorResponse('Product not found'),
        },
      },
      post: {
        tags: ['Reviews'],
        summary: 'Post a review (auth required — injection / spam demo target)',
        description: 'Free-text title/body: the natural landing spot for XSS/SQLi probes and content spam. Sets X-Review-Event (review-success|review-failure) for Fastly review-spam / injection-velocity rules.',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'slug', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          ...json({
            type: 'object',
            required: ['rating', 'body'],
            properties: {
              rating: { type: 'integer', minimum: 1, maximum: 5, example: 5 },
              title: { type: 'string', example: 'Museum quality' },
              body: { type: 'string', example: 'Arrived faster than a Red Bull pit stop.' },
            },
          }),
        },
        responses: {
          '201': { description: 'Review created (X-Review-Event: review-success)', headers: reviewEventHeader },
          '400': errorResponse('Invalid review (X-Review-Event: review-failure)'),
          '401': errorResponse('Auth required (X-Review-Event: review-failure)'),
          '404': errorResponse('Product not found (X-Review-Event: review-failure)'),
        },
      },
    },
    '/api/images/products/{seed}.svg': {
      get: {
        tags: ['Catalog'],
        summary: 'Deterministic product artwork (cacheable, max-age=86400)',
        parameters: [{ name: 'seed', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'SVG image' } },
      },
    },
    '/api/images/champions/{slug}.jpg': {
      get: {
        tags: ['Catalog'],
        summary: 'World Champion headshot (cacheable, max-age=86400)',
        parameters: [{ name: 'slug', in: 'path', required: true, schema: { type: 'string', example: 'ayrton-senna' } }],
        responses: { '200': { description: 'JPEG image' }, '404': { description: 'No photo for this driver (client falls back to the generated SVG avatar)' } },
      },
    },
    '/api/images/champions/{slug}.svg': {
      get: {
        tags: ['Catalog'],
        summary: 'Deterministic driver avatar fallback (cacheable, max-age=86400)',
        parameters: [{ name: 'slug', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'SVG image' } },
      },
    },
    '/api/cart': {
      post: { tags: ['Cart'], summary: 'Create an anonymous cart', responses: { '201': { description: 'New cart', ...json({ type: 'object', properties: { cart: { $ref: '#/components/schemas/Cart' } } }) } } },
    },
    '/api/cart/{cartId}': {
      get: {
        tags: ['Cart'], summary: 'Get cart contents',
        parameters: [{ name: 'cartId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { '200': { description: 'Cart' }, '404': errorResponse('Cart not found') },
      },
      delete: {
        tags: ['Cart'], summary: 'Empty the cart',
        parameters: [{ name: 'cartId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { '200': { description: 'Emptied cart' }, '404': errorResponse('Cart not found') },
      },
    },
    '/api/cart/{cartId}/items': {
      post: {
        tags: ['Cart'], summary: 'Add a product to the cart',
        parameters: [{ name: 'cartId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        requestBody: { required: true, ...json({ type: 'object', required: ['productId', 'qty'], properties: { productId: { type: 'integer' }, qty: { type: 'integer', minimum: 1, maximum: 100 } } }) },
        responses: { '201': { description: 'Updated cart (X-Cart-Event: add-success)', headers: cartEventHeader }, '400': errorResponse('Insufficient stock / validation (X-Cart-Event: add-failure)'), '404': errorResponse('Cart or product not found (X-Cart-Event: add-failure)') },
      },
    },
    '/api/cart/{cartId}/items/{itemId}': {
      patch: {
        tags: ['Cart'], summary: 'Change item quantity',
        parameters: [
          { name: 'cartId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          { name: 'itemId', in: 'path', required: true, schema: { type: 'integer' } },
        ],
        requestBody: { required: true, ...json({ type: 'object', required: ['qty'], properties: { qty: { type: 'integer', minimum: 1, maximum: 100 } } }) },
        responses: { '200': { description: 'Updated cart' }, '404': errorResponse('Item not found') },
      },
      delete: {
        tags: ['Cart'], summary: 'Remove an item',
        parameters: [
          { name: 'cartId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          { name: 'itemId', in: 'path', required: true, schema: { type: 'integer' } },
        ],
        responses: { '200': { description: 'Updated cart' }, '404': errorResponse('Item not found') },
      },
    },
    '/api/orders': {
      post: {
        tags: ['Orders'], summary: 'Create an order from a cart (requires auth)',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          ...json({
            type: 'object',
            required: ['cartId', 'shipping'],
            properties: {
              cartId: { type: 'string', format: 'uuid' },
              shipping: {
                type: 'object',
                required: ['name', 'line1', 'city', 'postalCode', 'country'],
                properties: {
                  name: { type: 'string' }, line1: { type: 'string' }, line2: { type: 'string' },
                  city: { type: 'string' }, postalCode: { type: 'string' }, country: { type: 'string' },
                },
              },
            },
          }),
        },
        responses: { '201': { description: 'Order created (pending_payment) (X-Order-Event: order-created)', headers: orderEventHeader, ...json({ type: 'object', properties: { order: { $ref: '#/components/schemas/Order' } } }) }, '400': errorResponse('Empty cart / stock issue (X-Order-Event: order-failed)'), '401': errorResponse('Auth required') },
      },
      get: {
        tags: ['Orders'], summary: 'List my orders (paginated, newest first)', security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } },
        ],
        responses: {
          '200': {
            description: 'One page of order history',
            ...json({
              type: 'object',
              properties: {
                orders: { type: 'array', items: { $ref: '#/components/schemas/Order' } },
                page: { type: 'integer' },
                pageSize: { type: 'integer' },
                total: { type: 'integer', description: 'All orders on the account' },
                totalPages: { type: 'integer' },
              },
            }),
          },
          '400': errorResponse('Invalid page or pageSize'),
          '401': errorResponse('Auth required'),
        },
      },
    },
    '/api/orders/{id}': {
      get: {
        tags: ['Orders'], summary: 'Get one of my orders', security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Order' }, '403': errorResponse('Not your order'), '404': errorResponse('Not found') },
      },
    },
    '/api/track/{orderId}': {
      get: {
        tags: ['Orders'],
        summary: 'Public order tracking (enumeration / IDOR demo target)',
        description:
          'Public, no auth. Returns status + destination city + placed date only — never any PII (no name, address, email, items or totals). Order IDs are short/guessable (PF-XXXXXX), so walking them is easy; that is the point — enumeration exposes nothing sensitive and shows the 404-velocity pattern for an edge rate-limit rule. Sets X-Track-Event (track-found|track-miss).',
        parameters: [{ name: 'orderId', in: 'path', required: true, schema: { type: 'string', example: 'PF-1A7F2K' } }],
        responses: {
          '200': {
            description: 'Order tracking status (X-Track-Event: track-found)',
            headers: trackEventHeader,
            ...json({
              type: 'object',
              properties: {
                order: {
                  type: 'object',
                  properties: {
                    id: { type: 'string' },
                    status: { type: 'string' },
                    destinationCity: { type: 'string' },
                    placedAt: { type: 'string' },
                  },
                },
              },
            }),
          },
          '400': errorResponse('Malformed order number'),
          '404': errorResponse('Unknown order number (X-Track-Event: track-miss)'),
        },
      },
    },
    '/api/payments/intent': {
      post: {
        tags: ['Payments'], summary: 'Create a mock payment intent for an order', security: [{ bearerAuth: [] }],
        requestBody: { required: true, ...json({ type: 'object', required: ['orderId'], properties: { orderId: { type: 'string', example: 'PF-1A7F2K' }, promoCode: { type: 'string', example: 'PITSTOP10', description: 'Optional promo code — its discount is subtracted from the amount charged. Applied before any gift card.' }, giftCardCode: { type: 'string', example: 'PF-GIFT-FULL-0250', description: 'Optional mock gift card — its balance is subtracted from the amount charged (capped at the order total).' } } }) },
        responses: { '201': { description: 'Payment intent — amountCents is the charge after any promo discount and gift-card credit (X-Payment-Event: payment-attempt)', headers: paymentEventHeader }, '400': errorResponse('Order not payable / invalid promo / invalid or empty gift card'), '404': errorResponse('Order not found') },
      },
    },
    '/api/payments/{paymentId}/confirm': {
      post: {
        tags: ['Payments'],
        summary: 'Confirm payment with mock card (card data discarded)',
        description: 'Test cards: 4242424242424242 succeeds; 4000000000000002 declines; 4000000000009995 insufficient funds.',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'paymentId', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          ...json({
            type: 'object',
            required: ['card'],
            properties: {
              card: {
                type: 'object',
                required: ['number', 'expMonth', 'expYear', 'cvc', 'name'],
                properties: {
                  number: { type: 'string', example: '4242424242424242' },
                  expMonth: { type: 'integer', example: 12 },
                  expYear: { type: 'integer', example: 2030 },
                  cvc: { type: 'string', example: '123' },
                  name: { type: 'string', example: 'Ava Chen' },
                },
              },
            },
          }),
        },
        responses: { '200': { description: 'Payment succeeded (X-Payment-Event: payment-success)', headers: paymentEventHeader }, '402': errorResponse('Payment declined (X-Payment-Event: payment-failure)'), '400': errorResponse('Invalid card (X-Payment-Event: payment-failure)') },
      },
    },
    '/api/gift-cards/check': {
      post: {
        tags: ['Gift cards'],
        summary: 'Check a gift-card balance (carding demo target)',
        description:
          'Returns the balance for a valid code, 404 for an unknown one, 409 for a known-but-voided one. Sets X-Giftcard-Event (giftcard-check-success|failure) for Fastly NGWAF GC-VAL templated rules. Test codes: PF-GIFT-FULL-0250 ($250) · PF-GIFT-GOLD-0100 ($100) · PF-GIFT-MINI-0025 ($25) · PF-GIFT-ZERO-0000 (out of credit) · PF-GIFT-VOID-0000 (denied).',
        requestBody: {
          required: true,
          ...json({ type: 'object', required: ['code'], properties: { code: { type: 'string', example: 'PF-GIFT-FULL-0250' } } }),
        },
        responses: {
          '200': {
            description: 'Valid gift card (X-Giftcard-Event: giftcard-check-success)',
            headers: giftcardEventHeader,
            ...json({
              type: 'object',
              properties: {
                valid: { type: 'boolean' },
                code: { type: 'string' },
                balanceCents: { type: 'integer' },
              },
            }),
          },
          '400': errorResponse('Malformed code'),
          '404': errorResponse('Unknown gift card (X-Giftcard-Event: giftcard-check-failure)'),
          '409': errorResponse('Voided gift card (X-Giftcard-Event: giftcard-check-failure)'),
        },
      },
    },
    '/api/gift-cards/purchase': {
      post: {
        tags: ['Gift cards'],
        summary: 'Buy a gift card — mints a new funded code (mock payment)',
        description:
          'Buys a gift card at a preset amount (2500/5000/10000/25000 cents) with a mock card (Luhn-checked; test cards decline; data discarded). On success mints a unique PF-GIFT-XXXX-XXXX code funded with the amount. Buying gift cards with stolen cards is a classic fraud pattern, so this sets X-Giftcard-Event (giftcard-purchase-success|failure).',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          ...json({
            type: 'object',
            required: ['amountCents', 'card'],
            properties: {
              amountCents: { type: 'integer', enum: [2500, 5000, 10000, 25000], example: 5000 },
              recipientEmail: { type: 'string', example: 'friend@example.com' },
              card: {
                type: 'object',
                required: ['number', 'expMonth', 'expYear', 'cvc', 'name'],
                properties: {
                  number: { type: 'string', example: '4242424242424242' },
                  expMonth: { type: 'integer', example: 12 },
                  expYear: { type: 'integer', example: 2030 },
                  cvc: { type: 'string', example: '123' },
                  name: { type: 'string', example: 'Ava Chen' },
                },
              },
            },
          }),
        },
        responses: {
          '201': {
            description: 'Gift card issued (X-Giftcard-Event: giftcard-purchase-success)',
            headers: giftcardEventHeader,
            ...json({ type: 'object', properties: { giftCard: { type: 'object', properties: { code: { type: 'string' }, balanceCents: { type: 'integer' } } } } }),
          },
          '400': errorResponse('Invalid amount or card (X-Giftcard-Event: giftcard-purchase-failure)'),
          '401': errorResponse('Auth required'),
          '402': errorResponse('Card declined (X-Giftcard-Event: giftcard-purchase-failure)'),
        },
      },
    },
    '/api/checkout/promo': {
      post: {
        tags: ['Promotions'],
        summary: 'Validate a promo code (code-brute-forcing demo target)',
        description:
          'Returns the discount terms for a valid, active code, 404 for an unknown one, 409 for a known-but-expired one. Sets X-Promo-Event (promo-success|promo-failure) for Fastly promo-abuse/velocity rules. A valid code can be applied at checkout via POST /api/payments/intent. Test codes: PITSTOP10 (10% off) · DRS15 (15% off) · BOXBOX ($20 off) · PODIUM25 (25% off orders over $200) · GRIDGONE (expired).',
        requestBody: {
          required: true,
          ...json({ type: 'object', required: ['code'], properties: { code: { type: 'string', example: 'PITSTOP10' } } }),
        },
        responses: {
          '200': {
            description: 'Valid promo code (X-Promo-Event: promo-success)',
            headers: promoEventHeader,
            ...json({
              type: 'object',
              properties: {
                valid: { type: 'boolean' },
                code: { type: 'string' },
                kind: { type: 'string', enum: ['percent', 'fixed'] },
                value: { type: 'integer', description: 'percent = points off; fixed = cents off' },
                minSubtotalCents: { type: 'integer' },
              },
            }),
          },
          '400': errorResponse('Malformed code'),
          '404': errorResponse('Unknown promo code (X-Promo-Event: promo-failure)'),
          '409': errorResponse('Expired promo code (X-Promo-Event: promo-failure)'),
        },
      },
    },
    '/api/posts': {
      get: {
        tags: ['Content'],
        summary: 'List "Paddock Notes" blog posts (public, cacheable)',
        description: 'In-character editorial content — pure public, cacheable (good CDN cache-hit story). Newest first.',
        responses: { '200': { description: 'Post summaries' } },
      },
    },
    '/api/posts/{slug}': {
      get: {
        tags: ['Content'],
        summary: 'Get one blog post (public, cacheable)',
        parameters: [{ name: 'slug', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Full post' }, '404': errorResponse('Post not found') },
      },
    },
    '/api/newsletter': {
      post: {
        tags: ['Marketing'],
        summary: 'Subscribe to the newsletter (bot demo target — rate limiting enforced at the edge)',
        requestBody: { required: true, ...json({ type: 'object', required: ['email'], properties: { email: { type: 'string' } } }) },
        responses: { '201': { description: 'Subscribed (X-Newsletter-Event: subscribe-success)', headers: newsletterEventHeader }, '400': errorResponse('Invalid email (X-Newsletter-Event: subscribe-failure)'), '409': errorResponse('Already subscribed (X-Newsletter-Event: subscribe-failure)') },
      },
    },
    '/api/contact': {
      post: {
        tags: ['Support'],
        summary: 'Send a contact message (WAF injection-sink demo target)',
        description:
          'Free-text name/subject/message — a realistic WAF XSS/SQLi injection sink and form-spam target. Sets X-Contact-Event (contact-success|contact-failure). Stored via a parameterised insert and never rendered as HTML, so the app is not actually vulnerable — the WAF catches the probe at the edge.',
        requestBody: {
          required: true,
          ...json({
            type: 'object',
            required: ['name', 'email', 'message'],
            properties: {
              name: { type: 'string', example: 'Ava Chen' },
              email: { type: 'string', example: 'ava@demo.dev' },
              subject: { type: 'string', example: 'Shipping question' },
              message: { type: 'string', example: 'Do you ship internationally?' },
            },
          }),
        },
        responses: {
          '201': { description: 'Message received (X-Contact-Event: contact-success)', headers: contactEventHeader },
          '400': errorResponse('Validation error (X-Contact-Event: contact-failure)'),
        },
      },
    },
    '/api/admin/stats': {
      get: { tags: ['Admin'], summary: 'Dashboard stats', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Stats' }, '403': errorResponse('Admin only') } },
    },
    '/api/admin/products': {
      get: { tags: ['Admin'], summary: 'List all products (incl. inactive)', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Products' } } },
      post: {
        tags: ['Admin'], summary: 'Create a product', security: [{ bearerAuth: [] }],
        requestBody: { required: true, ...json({ type: 'object', required: ['name', 'priceCents', 'categoryId', 'stock'], properties: { name: { type: 'string' }, description: { type: 'string' }, priceCents: { type: 'integer' }, compareAtCents: { type: 'integer', nullable: true }, categoryId: { type: 'integer' }, stock: { type: 'integer' }, badge: { type: 'string', nullable: true }, featured: { type: 'boolean' }, active: { type: 'boolean' } } }) },
        responses: { '201': { description: 'Created' }, '400': errorResponse('Validation error') },
      },
    },
    '/api/admin/products/{id}': {
      put: {
        tags: ['Admin'], summary: 'Update a product', security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
        responses: { '200': { description: 'Updated' }, '404': errorResponse('Not found') },
      },
      delete: {
        tags: ['Admin'], summary: 'Deactivate a product (soft delete)', security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
        responses: { '200': { description: 'Deactivated' }, '404': errorResponse('Not found') },
      },
    },
    '/api/admin/orders': {
      get: {
        tags: ['Admin'], summary: 'List orders', security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['pending_payment', 'paid', 'shipped', 'delivered', 'cancelled'] } },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 50 } },
        ],
        responses: { '200': { description: 'Orders' } },
      },
    },
    '/api/admin/orders/{id}': {
      get: {
        tags: ['Admin'], summary: 'Order detail', security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Order' }, '404': errorResponse('Not found') },
      },
      patch: {
        tags: ['Admin'], summary: 'Update order status', security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: { required: true, ...json({ type: 'object', required: ['status'], properties: { status: { type: 'string', enum: ['pending_payment', 'paid', 'shipped', 'delivered', 'cancelled'] } } }) },
        responses: { '200': { description: 'Updated' }, '409': errorResponse('Invalid transition') },
      },
    },
    '/api/admin/customers': {
      get: { tags: ['Admin'], summary: 'List customers with order totals', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Customers' } } },
    },
    '/api/admin/customers/{id}': {
      get: {
        tags: ['Admin'], summary: 'Customer detail with orders', security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
        responses: { '200': { description: 'Customer' }, '404': errorResponse('Not found') },
      },
    },
    '/api/admin/reseed': {
      post: {
        tags: ['Admin'],
        summary: 'Reset the demo data',
        description:
          'Wipes and rebuilds the entire demo dataset — the same routine `npm run seed` runs — so a demo can be ' +
          'reset without redeploying. **Destructive**: every order, cart, review, contact message and ' +
          'self-registered user is deleted, and the seeded catalogue, users, drops, gift cards and promo codes are ' +
          'recreated at their starting values. Catalogue stock returns to its maximum; the two limited drops return ' +
          'to their small deliberate quantities. The caller\'s admin token stays valid across the reset.',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': { description: 'Demo data rebuilt; returns the row counts per table' },
          '401': errorResponse('Missing or invalid token'),
          '403': errorResponse('Admin only'),
        },
      },
    },
  },
} as const;
