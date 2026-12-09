Rails.application.routes.draw do
  # The client's page: free slots, and booking one.
  root "pages#home"
  # The consultant's page: sign-in, publishing slots, the bookings.
  get "consultant" => "pages#consultant"
  # The consultation page for either side: the status, the countdown and the call.
  uuid = /\h{8}-\h{4}-\h{4}-\h{4}-\h{12}/
  get "booking/:id" => "pages#booking", constraints: { id: uuid }, defaults: { role: "client" }
  get "consultant/booking/:id" => "pages#booking", constraints: { id: uuid }, defaults: { role: "consultant" }

  # 200 while the application is up; it does not touch Redis.
  get "healthz" => "rails/health#show", as: :rails_health_check

  # Under /api, without Rails sessions or CSRF tokens: the consultant is a
  # cookie signed with CONSULTANT_PASSCODE, the client a random id in a cookie.
  # Both cookies are SameSite=Lax, so other sites cannot post to these routes.
  scope "api", module: "api", defaults: { format: :json } do
    # Stripe's webhook: checked by its signature over the raw body.
    post "webhooks/stripe" => "stripe_webhooks#create"

    # The consultant.
    get "consultant/session" => "consultant#session_state"
    post "consultant/session" => "consultant#sign_in"
    delete "consultant/session" => "consultant#sign_out"
    get "consultant/slots" => "consultant#slots"
    post "consultant/slots" => "consultant#add_slot"
    delete "consultant/slots/:id" => "consultant#delete_slot"

    # The client, and the booking for both sides.
    get "slots" => "bookings#slots"
    post "bookings" => "bookings#create"
    get "bookings/:id" => "bookings#show"
    post "bookings/:id/token" => "bookings#token"
  end
end
