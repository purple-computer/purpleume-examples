Rails.application.routes.draw do
  root "pages#chat"

  # 200 while the application is up; it does not touch Redis.
  get "healthz" => "rails/health#show", as: :rails_health_check

  # The endpoints the page calls. No sessions or CSRF tokens: the visitor is a
  # random id in an HttpOnly, SameSite=Lax cookie (see VisitorIdentity), and
  # the webhook is checked by its signature.
  scope "api", module: "api", defaults: { format: :json } do
    post "match" => "matches#create"
    post "leave" => "matches#destroy"
    post "token" => "tokens#create"
    post "report" => "reports#create"
    post "webhooks/purpleume" => "webhooks#create"
  end
end
