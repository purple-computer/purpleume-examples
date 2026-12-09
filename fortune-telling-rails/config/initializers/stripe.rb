# STRIPE_API_BASE sends Stripe's API requests to a stand-in such as
# stripe-mock. For tests only: leave it empty otherwise.
base = Rails.configuration.x.stripe.api_base
Stripe.api_base = base if base.present?
Stripe.max_network_retries = 2
