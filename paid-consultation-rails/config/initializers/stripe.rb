# Stripe's secret key (sk_test_... or sk_live_...). It stays on the server.
Stripe.api_key = ENV["STRIPE_SECRET_KEY"]
# STRIPE_API_BASE sends the requests to a stand-in for Stripe. For tests only.
Stripe.api_base = ENV["STRIPE_API_BASE"] if ENV["STRIPE_API_BASE"].present?
