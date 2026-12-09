Rails.application.routes.draw do
  get "healthz" => "health#show"

  # The demo's sign-in, and the phone.
  root "sessions#show"
  post "sign-in" => "sessions#create"
  post "sign-out" => "sessions#destroy"

  # What the phone page calls. Signed-in users only (SignedIn), CSRF token in a header.
  scope "api" do
    get "call" => "calls#show"
    post "call" => "calls#create"
    post "call/accept" => "calls#accept"
    post "call/end" => "calls#finish"
    post "token" => "tokens#create"
    post "report" => "reports#create"
  end

  # purpleUMe's webhook: checked by its signature, not by a CSRF token.
  post "webhooks/purpleume" => "purpleume_webhooks#create"
end
