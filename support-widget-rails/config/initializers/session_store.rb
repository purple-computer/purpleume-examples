# The agent's sign-in lives in Rails' session cookie (signed and encrypted).
# SameSite=Strict: it is never sent from another site's page, where the widget runs.
Rails.application.config.session_store :cookie_store, key: "_support_widget", same_site: :strict, expire_after: 12.hours
