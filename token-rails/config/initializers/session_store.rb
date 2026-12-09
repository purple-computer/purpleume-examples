# The session cookie holds who signed in (see SessionsController): signed and
# encrypted by Rails, HttpOnly, SameSite=Lax, for 8 hours.
Rails.application.config.session_store :cookie_store, key: "_token_rails", same_site: :lax, expire_after: 8.hours
