/** A well-formed API key secret from the SDKs' test vectors. It belongs to no project. */
export const API_SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';

export const PASSCODE = 'test-passcode-for-the-consultant';

/** A made-up Stripe webhook signing secret: the tests sign their own deliveries. */
export const STRIPE_WEBHOOK_SECRET = 'whsec_' + 'test'.repeat(8);
