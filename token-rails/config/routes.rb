Rails.application.routes.draw do
  root "pages#index"

  # A stand-in for your sign-in (Devise, or your identity provider).
  resource :session, only: %i[create destroy]

  # The token for one room. Room names may contain dots, so the segment takes
  # anything up to the next slash.
  post "rooms/:room_id/token" => "tokens#create", as: :room_token,
    constraints: { room_id: %r{[^/]+} }, format: false

  get "healthz" => "rails/health#show", as: :rails_health_check
end
