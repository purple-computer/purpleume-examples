Rails.application.routes.draw do
  get "healthz" => "health#show"

  # The pages.
  root "pages#home"
  get "reader" => "pages#reader"
  get "reading/:id" => "pages#reading", defaults: { role: "client" }
  get "reader/reading/:id" => "pages#reading", defaults: { role: "reader" }

  # What the pages ask for, as JSON.
  namespace :api, defaults: { format: :json } do
    get "status" => "status#show"
    post "readings" => "readings#create"
    get "readings/:id" => "readings#show"
    post "readings/:id/token" => "readings#token"
    post "readings/:id/end" => "readings#finish"

    get "reader/session" => "reader#show"
    post "reader/session" => "reader#sign_in"
    delete "reader/session" => "reader#sign_out"
    post "reader/availability" => "reader#availability"
    get "reader/readings" => "reader#readings"

    # Checked by their signatures, without CSRF tokens.
    post "webhooks/purpleume" => "purpleume_webhooks#create"
    post "webhooks/stripe" => "stripe_webhooks#create"
    get "cron/sweep" => "sweeps#show"
  end
end
