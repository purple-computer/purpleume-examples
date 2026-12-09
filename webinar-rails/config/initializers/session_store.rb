# Who is who lives in Rails' session cookie (signed and encrypted, HttpOnly,
# SameSite=Lax): the presenter's sign-in, or the attendee's name.
Rails.application.config.session_store :cookie_store, key: "_webinar", same_site: :lax, expire_after: 12.hours
