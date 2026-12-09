# The clinician's sign-in and the patient's session from their link live in
# Rails' session cookie (signed and encrypted, HttpOnly, SameSite=Lax).
Rails.application.config.session_store :cookie_store, key: "_telehealth", same_site: :lax, expire_after: 12.hours
