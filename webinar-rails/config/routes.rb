Rails.application.routes.draw do
  get "healthz" => "health#show"

  # The join form, or the webinar once joined.
  root "pages#home"
  get "presenter" => "pages#presenter"
  get "attendance" => "pages#attendance"

  # The JSON routes. The session cookie says who this is; the pages send the
  # CSRF token in a header.
  scope "api" do
    post "attendee" => "sessions#join"
    post "presenter/session" => "sessions#sign_in"
    delete "presenter/session" => "sessions#sign_out"
    post "token" => "stage#token"
    get "stage" => "stage#index"
    post "stage" => "stage#approve"
    post "vote" => "stage#vote"
  end

  # purpleUMe's webhook: checked by its signature, not by a CSRF token.
  post "webhooks/purpleume" => "purpleume_webhooks#create"
end
